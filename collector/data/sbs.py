"""SBS050-V11 battery packs, FC04 only. No commands or credentials."""
import json, socket, struct, sys, time

try:
    from .config import HOST, SBS_UNITS
except ImportError:
    from config import HOST, SBS_UNITS

FIELDS = ('voltage', 'current', 'temperature', 'soc', 'soh')


def decode(b):
    result = {}
    for key, v in zip(FIELDS, struct.unpack('>HhhHH', b)):
        if v in (65535, 32767, -32768):
            continue
        if key == 'soc' and v > 1000 or key == 'soh' and v > 100:
            continue
        result[key] = v if key == 'soh' else v / 10
    return result


def read_pack(s, f, u, tx):
    if u not in SBS_UNITS:
        raise ValueError('Unknown SBS unit')
    s.sendall(struct.pack('>HHHBBHH', tx, 0, 6, u, 4, 10740, 5))
    h = f.read(7)
    if len(h) != 7:
        raise ConnectionError('short SBS header')
    t, p, n, unit = struct.unpack('>HHHB', h)
    if (t, p, unit) != (tx, 0, u) or n not in (3, 13):
        raise ConnectionError('unexpected SBS header')
    b = f.read(n - 1)
    if n == 3 and len(b) == 2 and b[0] == 132:
        raise ValueError('Modbus exception ' + str(b[1]))
    if len(b) != 12 or b[:2] != b'\x04\x0a':
        raise ConnectionError('invalid SBS response')
    return decode(b[2:])


if __name__ == '__main__':
    if not HOST[0]:
        sys.exit('SUNGROW_HOST is not configured. Set SUNGROW_HOST or ~/.config/sungrow-desk/config.env.')
    if not SBS_UNITS:
        sys.exit('No SBS modules configured (SUNGROW_SBS_UNITS is empty).')
    bad = False
    with socket.create_connection(HOST, 4) as s, s.makefile('rb') as f:
        s.settimeout(5)
        for tx, u in enumerate(SBS_UNITS, 1):
            try:
                values = read_pack(s, f, u, tx)
                print(json.dumps(dict(unit=u, at=time.time(), values=values)))
                bad |= len(values) != 5
            except ValueError as ex:
                print(u, ex, file=sys.stderr)
                bad = True
            time.sleep(.20)
    sys.exit(int(bad))
