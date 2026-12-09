"""24-hour 5-minute ring-buffer recorder for Sungrow Desk."""
import json
import math
import os
from pathlib import Path
import time

HISTORY_PATH = Path(os.environ['SUNGROW_CACHE_DIR']) / 'history.json' if os.environ.get('SUNGROW_CACHE_DIR') else Path.home() / '.cache/sungrow-desk/history.json'
INTERVAL = 300
WINDOW = 86400
MAX_POINTS = 288


def _finite_num(value):
    return type(value) in (int, float) and math.isfinite(value)


def _opt_int(value):
    return int(round(value)) if _finite_num(value) else None


def _opt_round1(value):
    return round(float(value), 1) if _finite_num(value) else None


def _write_json(path: Path, payload: dict):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    tmp = path.with_suffix(f'.{os.getpid()}.tmp')
    tmp.write_text(json.dumps(payload, ensure_ascii=False))
    tmp.replace(path)


class HistoryRecorder:
    """Persist up to 24h of 5-minute telemetry samples in a JSON ring buffer."""

    def __init__(self, path: Path = HISTORY_PATH, interval: int = INTERVAL, window: int = WINDOW, max_points: int = MAX_POINTS):
        self.path = Path(path)
        self.interval = interval
        self.window = window
        self.max_points = max_points
        self.points = self._load(time.time())

    def _load(self, now: float) -> list[dict]:
        try:
            raw = json.loads(self.path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            return []
        items = raw.get('points') if isinstance(raw, dict) else None
        if not isinstance(items, list):
            return []
        cutoff = now - self.window
        valid = []
        for p in items:
            if not isinstance(p, dict):
                continue
            t = p.get('t')
            if _finite_num(t) and t >= cutoff:
                valid.append(p)
        valid.sort(key=lambda p: p['t'])
        return valid[-self.max_points:]

    def maybe_record(self, values: dict, now: float) -> bool:
        if not isinstance(values, dict):
            return False
        if not any(_finite_num(values.get(k)) for k in ('sg_total_dc_power', 'sg_load_power', 'sg_battery_level')):
            return False
        if self.points and (now - self.points[-1]['t']) < self.interval:
            return False
        sample = {
            't': int(now),
            'pv': _opt_int(values.get('sg_total_dc_power')),
            'load': _opt_int(values.get('sg_load_power')),
            'soc': _opt_round1(values.get('sg_battery_level')),
            'grid': _opt_int(values.get('sg_battery_export_power_raw')),
        }
        cutoff = now - self.window
        self.points = [p for p in self.points if p['t'] >= cutoff]
        self.points.append(sample)
        self.points = self.points[-self.max_points:]
        _write_json(self.path, {'updated': int(now), 'points': self.points})
        return True
