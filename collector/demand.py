"""Short-lived declarations of on-screen sensors, shared by the three viewers."""
import json
import os
from pathlib import Path
import time

PANEL = frozenset(('sg_total_dc_power', 'sg_load_power', 'sg_battery_power'))
ROOT = Path(os.environ['SUNGROW_RUNTIME_DIR']) if os.environ.get('SUNGROW_RUNTIME_DIR') else Path(os.environ.get('XDG_RUNTIME_DIR') or Path.home()/'.cache') / 'sungrow-desk'
LEASE = 5.0

def declare(view, keys, root=ROOT):
    path = root / (view+'.json')
    if not keys:
        path.unlink(missing_ok=True)
        return
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    tmp = path.with_suffix(f'.{os.getpid()}.tmp')
    tmp.write_text(json.dumps([time.monotonic(), sorted(keys)]))
    tmp.replace(path)

def visible(root=ROOT):
    now = time.monotonic(); keys=set()
    for view in ('window','panel','extension'):
        try:
            when, items = json.loads((root/(view+'.json')).read_bytes())
            if 0 <= now-when < LEASE and isinstance(items,list):
                keys.update(k for k in items if isinstance(k,str))
        except (OSError,ValueError,TypeError): pass
    return keys
