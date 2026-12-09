"""One persistent, serialized Modbus reader. No writes to the equipment."""
import ctypes
import fcntl
import json
import os
import pathlib
import signal
import socket
import sys
import time
from data.config import EXTRA_ARGS, HOST, SBS_UNITS, UNIT_ID
from data.read_sensors import decode, read_words
from data.sbs import read_pack
from data.sungrow_derived import catalog, derived
from demand import visible
from flow_model import CACHE
from history import HistoryRecorder

BASE = pathlib.Path(__file__).resolve().parent
ROWS = [{**r, 'unit': UNIT_ID} for r in json.loads((BASE / 'data/registers.json').read_text())]
INDEX = {r['id']: r for r in ROWS}
META = catalog(set(INDEX) - {'uid_sg_battery_max_soc'})
PACKS = {f'sbs_{u}' for u in SBS_UNITS}
ALL = set(INDEX) | PACKS
FAST = .5
SLOW = 10.
LOCK_PATH = pathlib.Path(os.environ['SUNGROW_RUNTIME_DIR']) / 'collector.lock' if os.environ.get('SUNGROW_RUNTIME_DIR') else pathlib.Path(os.environ.get('XDG_RUNTIME_DIR') or (pathlib.Path.home() / '.cache')) / 'sungrow-desk' / 'collector.lock'


def _bind_parent_lifetime():
    """Ensure the collector exits if the parent shell process dies unexpectedly."""
    try:
        libc = ctypes.CDLL('libc.so.6')
        libc.prctl(1, signal.SIGTERM, 0, 0, 0)
        if os.getppid() == 1:
            sys.exit(0)
    except OSError:
        pass


def _acquire_lock():
    LOCK_PATH.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(LOCK_PATH, os.O_CREAT | os.O_RDWR, 0o600)
    for _ in range(25):
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return fd
        except OSError:
            time.sleep(.1)
    os.close(fd)
    return None


def _write_cache(payload):
    CACHE.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    tmp = CACHE.with_suffix('.' + str(os.getpid()) + '.tmp')
    tmp.write_text(json.dumps(payload, ensure_ascii=False))
    tmp.replace(CACHE)


def snapshot(last, now):
    vals = {k: v for k, (v, t) in last.items()}
    times = {k: t for k, (v, t) in last.items()}
    for k, (v, unit) in derived(vals.copy()).items():
        if k in META:
            vals[k] = v
            times[k] = min(times[d] for d in META[k].dependencies)
    return dict(updated=now, values=vals, times=times)


def raw_inputs(keys):
    out = set()
    for k in keys:
        if k in ALL:
            out.add(k)
        elif k in META:
            out.update(raw_inputs(META[k].dependencies))
        elif k.startswith('sbs_'):
            pack = '_'.join(k.split('_')[:2])
            if pack in PACKS:
                out.add(pack)
    return out


def jobs(keys):
    """Batch adjacent requested, documented registers only. Never span gaps."""
    batches = []
    for r in sorted((INDEX[k] for k in keys if k in INDEX), key=lambda r: (r['unit'], r['fc'], r['address'])):
        if batches:
            prev = INDEX[batches[-1][-1]]
            first = INDEX[batches[-1][0]]
            if (prev['unit'], prev['fc'], prev['address'] + prev['count']) == (r['unit'], r['fc'], r['address']) and r['address'] + r['count'] - first['address'] <= 125:
                batches[-1].append(r['id'])
                continue
        batches.append([r['id']])
    return batches + [[k] for k in sorted(keys & PACKS)]


class Reader:
    def __init__(self, last):
        self.last = last
        self.sock = self.stream = None
        self.tx = 0
        self.retry = 0.
        self.split = set()

    def close(self):
        if self.stream:
            self.stream.close()
        if self.sock:
            self.sock.close()
        self.sock = self.stream = None

    def __call__(self, keys):
        if time.monotonic() < self.retry:
            return
        if len(keys) > 1 and tuple(keys) in self.split:
            for k in keys:
                self((k,))
            return
        try:
            if self.sock is None:
                self.sock = socket.create_connection(HOST, 1.0)
                self.stream = self.sock.makefile('rb')
            self.tx = self.tx % 65535 + 1
            if keys[0] in PACKS:
                unit = int(keys[0].split('_', 1)[1])
                vs = read_pack(self.sock, self.stream, unit, self.tx)
                now = time.time()
                self.last.update({keys[0] + '_' + k: (v, now) for k, v in vs.items()})
            else:
                rows = [INDEX[k] for k in keys]
                r = rows[0]
                n = sum(row['count'] for row in rows)
                b = read_words(self.sock, self.stream, r['unit'], r['fc'], r['address'], n, self.tx)
                now = time.time()
                for row in rows:
                    offset = 2 * (row['address'] - r['address'])
                    try:
                        self.last[row['id']] = (decode(b[offset:offset + 2 * row['count']], row), now)
                    except ValueError:
                        pass  # Sentinel of one sensor doesn't invalidate its neighbours.
        except ValueError:
            if len(keys) > 1:
                self.split.add(tuple(keys))  # Device rejected block; isolate at next poll.
        except OSError as e:
            self.close()
            self.retry = time.monotonic() + 1.
            print(f'Modbus: {e}', file=sys.stderr, flush=True)
        finally:
            time.sleep(.012)  # Leave space between serialized requests on the WiNet-S.


def save(last):
    _write_cache(snapshot(last, time.time()))


class Scheduler:
    def __init__(self, keys, read, publish, batch=jobs):
        self.keys = keys
        self.read = read
        self.publish = publish
        self.batch = batch
        self.last = {}
        self.front = set()
        self.fast_due = 0

    def step(self, now, front):
        front = front & self.keys
        # Promote immediately; hold the 500 ms start-to-start period independent of I/O time.
        promoted = front - self.front
        self.front = front
        if front and (now >= self.fast_due or promoted):
            for batch in self.batch(front):
                self.read(batch)
            self.last.update(dict.fromkeys(front, now))
            self.publish()
            self.fast_due = now + FAST
        # Just one background transaction at a time so a ten-second sweep cannot stall the foreground.
        due = {k for k in self.keys - front if now >= self.last.get(k, -float('inf')) + SLOW}
        if due:
            group = self.batch(due)[0]
            self.read(group)
            self.last.update(dict.fromkeys(group, now))
            self.publish()
            return 0
        next_due = min((t + SLOW for k, t in self.last.items() if k not in front), default=now + SLOW)
        return min(next_due, self.fast_due if front else next_due)


def main():
    os.umask(0o077)
    _bind_parent_lifetime()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    signal.signal(signal.SIGINT, lambda *_: sys.exit(0))

    if not HOST[0]:
        if '--once' not in EXTRA_ARGS:
            _write_cache({'updated': 0, 'error': 'unconfigured', 'values': {}, 'times': {}})
        print('SUNGROW_HOST is not configured.', file=sys.stderr)
        sys.exit(2)

    lock_fd = _acquire_lock()
    if lock_fd is None:
        return

    last = {}
    reader = Reader(last)
    recorder = HistoryRecorder()
    started = time.monotonic()
    history_keys = {'sg_total_dc_power', 'sg_load_power', 'sg_battery_level', 'sg_battery_export_power_raw'}

    def publish():
        now_wall = time.time()
        snap = snapshot(last, now_wall)
        _write_cache(snap)
        if history_keys.issubset(last) or (time.monotonic() - started) >= 5.0:
            recorder.maybe_record(snap['values'], now_wall)

    try:
        if '--once' in EXTRA_ARGS:
            for batch in jobs(ALL):
                reader(batch)
            publish()
            return
        schedule = Scheduler(ALL, reader, publish)
        demand = set()
        check = 0
        while True:
            now = time.monotonic()
            if now >= check:
                demand = raw_inputs(visible())
                check = now + .2
            deadline = schedule.step(now, demand)
            time.sleep(max(0, min(deadline, check) - time.monotonic()))
    finally:
        reader.close()
        os.close(lock_fd)


if __name__ == '__main__':
    main()
