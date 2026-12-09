"""Read-only device discovery for Sungrow inverters and SBS battery packs."""
import base64
import json
import os
import socket
import ssl
import struct

_WS_TIMEOUT = 1.5
_MODBUS_TIMEOUT = 0.35
_CANDIDATE_UNITS = (1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 247)


def _recv_exact(sock: socket.socket, n: int, buf: bytearray) -> bytes | None:
    while len(buf) < n:
        chunk = sock.recv(max(4096, n - len(buf)))
        if not chunk:
            return None
        buf.extend(chunk)
    out = bytes(buf[:n])
    del buf[:n]
    return out


def _ws_send_text(sock: socket.socket, text: str) -> None:
    payload = text.encode('utf-8')
    n = len(payload)
    mask = os.urandom(4)
    if n < 126:
        header = struct.pack('>BB', 0x81, 0x80 | n)
    elif n <= 65535:
        header = struct.pack('>BBH', 0x81, 0x80 | 126, n)
    else:
        header = struct.pack('>BBQ', 0x81, 0x80 | 127, n)
    masked = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
    sock.sendall(header + mask + masked)


def _ws_send_pong(sock: socket.socket, payload: bytes) -> None:
    n = len(payload)
    mask = os.urandom(4)
    if n < 126:
        header = struct.pack('>BB', 0x8A, 0x80 | n)
    elif n <= 65535:
        header = struct.pack('>BBH', 0x8A, 0x80 | 126, n)
    else:
        header = struct.pack('>BBQ', 0x8A, 0x80 | 127, n)
    masked = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
    sock.sendall(header + mask + masked)


def _ws_recv_text(sock: socket.socket, buf: bytearray) -> str | None:
    chunks: list[bytes] = []
    while True:
        hdr = _recv_exact(sock, 2, buf)
        if hdr is None:
            return None
        b0, b1 = hdr[0], hdr[1]
        fin = (b0 & 0x80) != 0
        opcode = b0 & 0x0F
        masked = (b1 & 0x80) != 0
        length = b1 & 0x7F
        if length == 126:
            ext = _recv_exact(sock, 2, buf)
            if ext is None:
                return None
            length = struct.unpack('>H', ext)[0]
        elif length == 127:
            ext = _recv_exact(sock, 8, buf)
            if ext is None:
                return None
            length = struct.unpack('>Q', ext)[0]
        mask_key = _recv_exact(sock, 4, buf) if masked else None
        if masked and mask_key is None:
            return None
        data = _recv_exact(sock, length, buf)
        if data is None:
            return None
        if mask_key is not None:
            data = bytes(b ^ mask_key[i & 3] for i, b in enumerate(data))
        if opcode == 0x8:
            return None
        if opcode == 0x9:
            _ws_send_pong(sock, data)
            continue
        if opcode == 0xA:
            continue
        if opcode in (0x0, 0x1, 0x2):
            chunks.append(data)
            if fin:
                return b''.join(chunks).decode('utf-8', errors='replace')


def _parse_addr(raw) -> int | None:
    try:
        addr = int(raw)
    except (TypeError, ValueError):
        return None
    return addr if 1 <= addr <= 247 else None


def _parse_dev_type(raw) -> int | None:
    try:
        return int(raw)
    except (TypeError, ValueError):
        return None


def _discover_winet_ws(host: str) -> tuple[int | None, tuple[int, ...] | None]:
    ctx = ssl._create_unverified_context()
    raw_sock = None
    tls_sock = None
    try:
        raw_sock = socket.create_connection((host, 443), timeout=_WS_TIMEOUT)
        tls_sock = ctx.wrap_socket(raw_sock, server_hostname=host)
        tls_sock.settimeout(_WS_TIMEOUT)

        ws_key = base64.b64encode(os.urandom(16)).decode('ascii')
        req = (
            f'GET /ws/home/overview HTTP/1.1\r\n'
            f'Host: {host}:443\r\n'
            f'Upgrade: websocket\r\n'
            f'Connection: Upgrade\r\n'
            f'Sec-WebSocket-Key: {ws_key}\r\n'
            f'Sec-WebSocket-Version: 13\r\n'
            f'\r\n'
        ).encode('ascii')
        tls_sock.sendall(req)

        buf = bytearray()
        while b'\r\n\r\n' not in buf:
            chunk = tls_sock.recv(4096)
            if not chunk:
                return None, None
            buf.extend(chunk)
            if len(buf) > 16384:
                return None, None
        hdr_end = buf.index(b'\r\n\r\n') + 4
        http_hdr = bytes(buf[:hdr_end]).decode('latin-1')
        del buf[:hdr_end]
        status_line = http_hdr.split('\r\n', 1)[0]
        if '101' not in status_line:
            return None, None

        _ws_send_text(tls_sock, json.dumps({'lang': 'en_us', 'token': '', 'service': 'connect'}))
        conn_raw = _ws_recv_text(tls_sock, buf)
        if not conn_raw:
            return None, None
        conn_msg = json.loads(conn_raw)
        tok = (conn_msg.get('result_data') or {}).get('token')
        if not isinstance(tok, str) or not tok:
            return None, None

        _ws_send_text(
            tls_sock,
            json.dumps({
                'lang': 'en_us',
                'token': tok,
                'service': 'devicelist',
                'type': '0',
                'is_check_token': '0',
            }),
        )
        list_raw = _ws_recv_text(tls_sock, buf)
        if not list_raw:
            return None, None
        list_msg = json.loads(list_raw)
        result_data = list_msg.get('result_data')
        if not isinstance(result_data, dict):
            return None, None
        dev_list = result_data.get('list')
        if not isinstance(dev_list, list):
            return None, None

        inv_unit: int | None = None
        fallback_inv: int | None = None
        sbs_units: list[int] = []

        for item in dev_list:
            if not isinstance(item, dict):
                continue
            addr = _parse_addr(item.get('logc_addr'))
            if addr is None:
                continue
            dev_type = _parse_dev_type(item.get('dev_type'))
            model = str(item.get('dev_model') or '').upper()
            is_sbs = dev_type == 44 or 'SBS' in model
            if is_sbs:
                if addr not in sbs_units:
                    sbs_units.append(addr)
                continue
            if dev_type == 35 or 'SH' in model or 'SG' in model:
                if inv_unit is None:
                    inv_unit = addr
            elif fallback_inv is None:
                fallback_inv = addr

        return (inv_unit if inv_unit is not None else fallback_inv), tuple(sbs_units)
    except (OSError, ValueError, KeyError, TypeError, ssl.SSLError):
        return None, None
    finally:
        for s in (tls_sock, raw_sock):
            if s is not None:
                try:
                    s.close()
                except OSError:
                    pass


def _probe_modbus_unit(host: str, port: int) -> int | None:
    sock: socket.socket | None = None
    buf = bytearray()
    tx = 0
    try:
        for uid in _CANDIDATE_UNITS:
            if sock is None:
                try:
                    sock = socket.create_connection((host, port), timeout=_MODBUS_TIMEOUT)
                    sock.settimeout(_MODBUS_TIMEOUT)
                    buf.clear()
                except OSError:
                    return None
            tx = tx % 65535 + 1
            req = struct.pack('>HHHBBHH', tx, 0, 6, uid, 4, 4999, 1)
            try:
                sock.sendall(req)
                hdr = _recv_exact(sock, 7, buf)
                if hdr is None:
                    sock.close()
                    sock = None
                    continue
                t, p, n, v = struct.unpack('>HHHB', hdr)
                if n < 2 or n > 260:
                    sock.close()
                    sock = None
                    continue
                rest = _recv_exact(sock, n - 1, buf)
                if rest is None:
                    sock.close()
                    sock = None
                    continue
                b = hdr + rest
                if len(b) == 11 and t == tx and p == 0 and v == uid and b[7] == 4 and b[8] == 2:
                    return uid
            except socket.timeout:
                try:
                    sock.close()
                except OSError:
                    pass
                sock = None
            except OSError:
                try:
                    sock.close()
                except OSError:
                    pass
                sock = None
        return None
    finally:
        if sock is not None:
            try:
                sock.close()
            except OSError:
                pass


def discover_devices(host: str, port: int = 502) -> tuple[int | None, tuple[int, ...] | None]:
    """Discover inverter Modbus Unit ID and SBS battery Unit IDs (read-only)."""
    if not host:
        return None, None
    inv_unit, sbs_units = _discover_winet_ws(host)
    if inv_unit is not None:
        return inv_unit, sbs_units
    return _probe_modbus_unit(host, port), sbs_units
