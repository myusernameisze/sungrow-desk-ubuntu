"""Runtime configuration loader for Sungrow Desk (CLI > env > config.env > defaults)."""
import os
import sys
from pathlib import Path

DEFAULT_CONFIG_PATH = Path.home() / '.config' / 'sungrow-desk' / 'config.env'

_CLI_FLAGS = {
    '--host': 'host',
    '--port': 'port',
    '--unit-id': 'unit_id',
    '--sbs-units': 'sbs_units',
}


def _load_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    try:
        lines = path.read_text(encoding='utf-8').splitlines()
    except OSError:
        return values
    for raw in lines:
        line = raw.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, val = line.split('=', 1)
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        if key:
            values[key] = val
    return values


def _parse_cli(argv: list[str]) -> tuple[dict[str, str], list[str]]:
    parsed: dict[str, str] = {}
    extra: list[str] = []
    i = 0
    while i < len(argv):
        arg = argv[i]
        if '=' in arg and arg.split('=', 1)[0] in _CLI_FLAGS:
            flag, val = arg.split('=', 1)
            parsed[_CLI_FLAGS[flag]] = val.strip()
            i += 1
        elif arg in _CLI_FLAGS and i + 1 < len(argv):
            parsed[_CLI_FLAGS[arg]] = argv[i + 1].strip()
            i += 2
        else:
            extra.append(arg)
            i += 1
    return parsed, extra


def _get(cli_key: str, env_name: str, cli_args: dict[str, str], file_env: dict[str, str], default: str = '') -> str:
    if cli_key in cli_args:
        return cli_args[cli_key]
    if env_name in os.environ:
        return os.environ[env_name].strip()
    if env_name in file_env:
        return file_env[env_name].strip()
    return default


def _parse_int(value: str, default: int, lo: int, hi: int) -> int:
    try:
        parsed = int(value)
    except ValueError:
        return default
    return parsed if lo <= parsed <= hi else default


def _parse_units(value: str) -> tuple[int, ...]:
    if not value:
        return ()
    units = []
    for part in value.split(','):
        part = part.strip()
        if not part:
            continue
        try:
            u = int(part)
        except ValueError:
            continue
        if 1 <= u <= 247 and u not in units:
            units.append(u)
    return tuple(units)


_cli_args, EXTRA_ARGS = _parse_cli(sys.argv[1:])
_cfg_path = Path(os.environ.get('SUNGROW_CONFIG') or DEFAULT_CONFIG_PATH)
_file_env = _load_env_file(_cfg_path)

_host = _get('host', 'SUNGROW_HOST', _cli_args, _file_env, '')
_port = _parse_int(_get('port', 'SUNGROW_PORT', _cli_args, _file_env, '502'), 502, 1, 65535)

HOST = (_host, _port)
HAS_EXPLICIT_UNIT_ID = (
    'unit_id' in _cli_args
    or 'SUNGROW_UNIT_ID' in os.environ
    or (_file_env.get('SUNGROW_UNIT_ID', '').strip() != '')
)
HAS_EXPLICIT_SBS_UNITS = (
    'sbs_units' in _cli_args
    or 'SUNGROW_SBS_UNITS' in os.environ
    or 'SUNGROW_SBS_UNITS' in _file_env
)

UNIT_ID = _parse_int(_get('unit_id', 'SUNGROW_UNIT_ID', _cli_args, _file_env, '1'), 1, 1, 247)
SBS_UNITS = _parse_units(_get('sbs_units', 'SUNGROW_SBS_UNITS', _cli_args, _file_env, '5,6,7,8'))

_entry_script = Path(sys.argv[0]).name if sys.argv and sys.argv[0] else ''
if (
    _host
    and (not HAS_EXPLICIT_UNIT_ID or not HAS_EXPLICIT_SBS_UNITS)
    and '--list' not in EXTRA_ARGS
    and _entry_script in ('collector.py', 'read_sensors.py', 'sbs.py')
):
    try:
        from .discover import discover_devices
    except ImportError:
        from discover import discover_devices
    _disc_unit, _disc_sbs = discover_devices(_host, _port)
    if not HAS_EXPLICIT_UNIT_ID and _disc_unit is not None:
        UNIT_ID = _disc_unit
    if not HAS_EXPLICIT_SBS_UNITS and _disc_sbs is not None:
        SBS_UNITS = _disc_sbs
