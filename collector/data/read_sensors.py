import json, pathlib, socket, struct, sys, time

try:
    from .config import EXTRA_ARGS, HOST, UNIT_ID
except ImportError:
    from config import EXTRA_ARGS, HOST, UNIT_ID


def decode(b, r):
    typ = r['type']
    if typ == 'string':
        text = b.strip(b'\x00 \xff').decode('ascii').strip()
        if not text or not text.isprintable():
            raise ValueError('empty/invalid text')
        return text
    if r['swap']:
        b = b[2:] + b[:2]
    unsigned = int.from_bytes(b, 'big')
    bits = len(b) * 8
    if unsigned == ((1 << (bits - (typ.startswith('int')))) - 1):
        raise ValueError('unavailable sentinel')
    raw = int.from_bytes(b, 'big', signed=typ.startswith('int'))
    return round(raw * r['scale'], 6)


def read_words(s, f, u, fc, a, k, tx):
    if u not in (UNIT_ID, 200) or fc not in (3, 4) or not 1 <= k <= 125:
        raise ValueError('read-only scope')
    s.sendall(struct.pack('>HHHBBHH', tx, 0, 6, u, fc, a, k))
    h = f.read(7)
    if len(h) != 7:
        raise ConnectionError('short header')
    t, p, n, v = struct.unpack('>HHHB', h)
    if (t, p, v) != (tx, 0, u) or n not in (3, 3 + 2 * k):
        raise ConnectionError('invalid header')
    b = f.read(n - 1)
    if len(b) == 2 and b[0] == fc + 128:
        raise ValueError('Modbus exception ' + str(b[1]))
    if len(b) != 2 + k * 2 or b[:2] != bytes([fc, k * 2]):
        raise ConnectionError('invalid payload')
    return b[2:]


def read(s, f, r, tx):
    return decode(read_words(s, f, r['unit'], r['fc'], r['address'], r['count'], tx), r)


if __name__ == '__main__':
    reg_path = pathlib.Path(__file__).resolve().parent / 'registers.json'
    registers = [{**r, 'unit': UNIT_ID} for r in json.loads(reg_path.read_text())]
    catalog = {r['id']: r for r in registers}
    keys = EXTRA_ARGS
    if keys == ['--list']:
        for r in registers:
            print(r['id'], r['name'], r['uom'], sep='\t')
        sys.exit(0)
    if not keys or any(k not in catalog for k in keys):
        sys.exit('Use --list or provide listed sensor IDs')
    if not HOST[0]:
        print('SUNGROW_HOST is not configured. Pass --host, set SUNGROW_HOST, or configure ~/.config/sungrow-desk/config.env.', file=sys.stderr)
        sys.exit(2)
    failed = False
    with socket.create_connection(HOST, 5) as s, s.makefile('rb') as f:
        s.settimeout(10)
        for tx, key in enumerate(dict.fromkeys(keys), 1):
            r = catalog[key]
            time.sleep(.10)
            try:
                print(json.dumps({'id': key, 'value': read(s, f, r, tx), 'unit': r['uom']}, ensure_ascii=False))
            except ValueError as ex:
                print(json.dumps({'id': key, 'error': str(ex)}))
                failed = True
    sys.exit(int(failed))
