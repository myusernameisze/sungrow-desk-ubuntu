"""Read-only presentation model for the decoded Sungrow cache."""
from dataclasses import dataclass
from pathlib import Path
from datetime import datetime
import json
import math
import os

CATALOG = Path(__file__).resolve().parent / 'data' / 'registers.json'
CACHE = Path(os.environ['SUNGROW_CACHE_DIR']) / 'live.json' if os.environ.get('SUNGROW_CACHE_DIR') else Path.home() / '.cache/sungrow-desk/live.json'
# Positive direction = towards the shared node. No source/sink matching.
LEGS = {'sg_total_dc_power': 1, 'sg_battery_power': 1, 'sg_load_power': -1, 'sg_battery_export_power_raw': -1}

# Keys are exact catalog IDs (sg_ prefix omitted unless the ID starts with uid_).
SECTIONS = {
('Production', 'PV array'): '''total_dc_power|Total DC PV power
mppt1_voltage|MPPT 1 voltage
mppt1_current|MPPT 1 current
mppt1_power|MPPT 1 power
mppt2_voltage|MPPT 2 voltage
mppt2_current|MPPT 2 current
mppt2_power|MPPT 2 power
pv_generating|PV generation active''',
('Battery', 'Storage status'): '''battery_level|State of charge
battery_temperature|Battery temperature
battery_state_of_health|State of health
uid_battery_capacity_high_precision|High-precision capacity
battery_voltage|Battery voltage
battery_current|Battery current''',
('Battery', 'Charge & discharge'): '''battery_power|Net battery power
battery_charging|Charging active
battery_discharging|Discharging active
battery_charging_power|Charging power
battery_discharging_power|Discharging power
battery_charging_power_signed|Signed charging power
battery_discharging_power_signed|Signed discharging power
bms_max_charging_current|BMS max charging current
bms_max_discharging_current|BMS max discharging current''',
('Grid & Home', 'Grid exchange'): '''battery_export_power_raw|Net grid exchange (positive when exporting)
import_power|Imported power
export_power|Exported power
importing_power|Importing active
exporting_power|Exporting active
meter_active_power|Meter active power''',
('Grid & Home', 'Loads & AC side'): '''load_power|Load power
positive_load_power|Positive load active
negative_load_power|Negative load active
grid_frequency|Grid frequency
phase_a_voltage|Phase A voltage
phase_a_current|Phase A current
phase_a_power|Calculated Phase A power
total_active_power|Total active power
reactive_power|Reactive power
power_factor|Power factor''',
('Technical', 'Inverter & diagnostics'): '''device_type|Inverter model
inverter_state|Operating state
inverter_temperature|Inverter temperature
inverter_rated_output|Rated output power
dev_code|Device code
uid_sg_running_state_raw|Operating state code
uid_power_flow_status|Power flow status register
inverter_serial|Inverter serial number''',
('Technical', 'Firmware & communication'): '''version_1|Sungrow version
protocol_version|Protocol version
arm_software|ARM software version
dsp_software|DSP software version
inverter_firmware_version|Inverter firmware
communication_module_firmware_version|Communication module firmware''',
('Settings', 'Storage & reserve'): '''uid_sg_battery_min_soc|Minimum charge limit
uid_sg_battery_max_soc|Maximum charge limit
battery_reserved_soc_for_backup|Reserved SoC for backup
battery_max_charge_power|Max charge power
battery_max_discharge_power|Max discharge power
battery_forced_charge_discharge_cmd_raw|Forced charge/discharge command code
battery_forced_charge_discharge_power|Forced charge/discharge power''',
('Settings', 'Power control'): '''ems_mode_selection_raw|EMS mode (code)
load_adjustment_mode_selection_raw|Load adjustment mode (code)
load_adjustment_mode_enable_raw|Load adjustment enable (code)
export_power_limit|Grid export power limit
export_power_limit_mode_raw|Export limit mode (code)
apl_shutdown_on_zero_raw|APL shutdown on zero (code)'''}

for period, group in [('daily', 'Today'), ('total', 'Lifetime')]:
    names = {'pv_generation': 'PV generation', 'exported_energy': 'Exported energy',
             'imported_energy': 'Imported energy', 'consumed_energy': 'Consumed energy',
             'battery_charge': 'Battery charge energy', 'battery_discharge': 'Battery discharge energy',
             'battery_charge_from_pv': 'Battery charge from PV', 'direct_energy_consumption': 'Direct consumption',
             'pv_gen_battery_discharge': 'PV generation & battery discharge',
             ('exported_energy_from_PV' if period == 'daily' else 'exported_energy_from_pv'): 'Exported from PV'}
    SECTIONS['Energy', group] = '\n'.join(f'{period}_{k}|{v}' for k, v in names.items())


@dataclass(frozen=True)
class Sensor:
    title: str
    tab: str
    group: str
    unit: str
    raw: bool
    detail: str


def load_catalog():
    data = {r['id']: r for r in json.loads(CATALOG.read_text())}
    # Localized names are keyed by identifier, never register order.
    derived = json.loads(CATALOG.with_name('derived_metadata.json').read_text())
    result = {}
    for (tab, group), lines in SECTIONS.items():
        for line in lines.splitlines():
            key, title = line.split('|')
            uid = key if key.startswith('uid_') else 'sg_' + key
            if uid in data:
                r = data[uid]
                detail = ('Register · unit {unit} · FC{fc:02} · address {address} (0-based)\n'
                          '{type} · count: {count} · scale: {scale} · word swap: ').format(**r) + ('yes' if r['swap'] else 'no')
                unit = r['uom']
            else:
                d = derived[uid]
                detail = 'Derived metric · inputs:\n' + '\n'.join(d['dependencies'])
                unit = d['unit'] or ''
            result[uid] = Sensor(title, tab, group, unit, uid in data, detail)
    if set(result) != data.keys() | derived.keys():
        raise ValueError('Catalog does not match register map')
    return result


def number(v):
    return type(v) in (float, int) and -1e300 < v < 1e300 and math.isfinite(v)


def stamp(t):
    try:
        return datetime.fromtimestamp(t).strftime('%Y-%m-%d · %H:%M:%S') if number(t) and t > 0 else '—'
    except (ValueError, OverflowError, OSError):
        return '—'


def read_cache(path=CACHE):
    try:
        d = json.loads(path.read_bytes())
        if not isinstance(d, dict) or not all(isinstance(d.get(k), dict) for k in ('values', 'times')):
            raise ValueError()
        return d, ''
    except FileNotFoundError:
        return {}, 'Waiting for first reading'
    except (OSError, ValueError, RecursionError):
        return {}, 'Unreadable cache'


@dataclass(frozen=True)
class Sample:
    value: object
    time: object
    state: str


def sample(d, uid, now):
    v, t = d.get('values', {}).get(uid), d.get('times', {}).get(uid)
    valid = number(v) or (uid not in LEGS and (isinstance(v, bool) or isinstance(v, str) and v.strip()))
    if not valid or (uid == 'sg_total_dc_power' and v < 0):
        return Sample(None, t, 'missing')
    if not number(t) or not 0 < t <= now:
        return Sample(v, t, 'undated')
    return Sample(v, t, 'stale' if now - t > (60 if uid in LEGS else 720) else 'fresh')


def direction(uid, s):
    return LEGS[uid] * ((s.value > 0) - (s.value < 0)) if s.state == 'fresh' else 0
