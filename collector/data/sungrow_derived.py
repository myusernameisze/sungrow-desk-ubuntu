"""Read-only snapshot templates from modbus_sungrow.yaml (2026-03-06).

Pass decoded, scaled source unique_ids, not HA entity_ids or register words.
No I/O, register decoding, saved catalog, or previous-sample state.
"""
from math import isfinite
from typing import NamedTuple


class Metadata(NamedTuple):
    name: str
    unit: str | None
    dependencies: tuple[str, ...]  # immediate unique_ids, in formula order


RUNNING_STATES = {
    0x0000: 'Running',
    0x0001: 'Stop',
    0x0002: 'Key stop',
    0x0004: 'Emergency Stop',
    0x0008: 'Standby',
    0x0020: 'Starting',
    0x0010: 'Initial standby',
    0x0014: 'Microgrid Operation',
    0x0040: 'Running',
    0x0041: 'Off-grid Charge',
    0x0080: 'Derating Running',
    0x0100: 'Fault',
    0x0200: 'Update Failed',
    0x0400: 'Running in maintain mode',
    0x0800: 'Running in compulsory (forced) mode',
    0x1000: 'Running (off-grid)',
    0x1111: 'Uninitialized',
    0x1200: 'Initial standby',
    0x1300: 'Key stop',
    0x1400: 'Standby',
    0x1500: 'Emergency Stop',
    0x1600: 'Starting',
    0x1700: 'AFCI self-test shutdown',
    0x1800: 'Intelligent Station Building Status',
    0x1900: 'Safe Mode',
    0x2000: 'Open loop',
    0x2500: 'Communicate fault',
    0x2501: 'Restarting',
    0x4000: 'Running in External EMS mode',
    0x4001: 'Emergency Charging Operation',
    0x8000: 'Stop',
    0x5500: 'Fault',
    0x8100: 'Derating Running',
    0x8200: 'Dispatch Running',
    0x9100: 'Warn Running',
}

DEVICE_TYPES = {
    0x0D06: 'SH3K6',
    0x0D07: 'SH4K6',
    0x0D09: 'SH5K-20',
    0x0D03: 'SH5K-V13',
    0x0D0A: 'SH3K6-30',
    0x0D0B: 'SH4K6-30',
    0x0D0C: 'SH5K-30',
    0x0D17: 'SH3.0RS',
    0x0D0D: 'SH3.6RS',
    0x0D18: 'SH4.0RS',
    0x0D0F: 'SH5.0RS',
    0x0D10: 'SH6.0RS',
    0x0D1A: 'SH8.0RS',
    0x0D1B: 'SH10RS',
    0x0E00: 'SH5.0RT',
    0x0E01: 'SH6.0RT',
    0x0E02: 'SH8.0RT',
    0x0E03: 'SH10RT',
    0x0E10: 'SH5.0RT-20',
    0x0E11: 'SH6.0RT-20',
    0x0E12: 'SH8.0RT-20',
    0x0E13: 'SH10RT-20',
    0x0E0C: 'SH5.0RT-V112',
    0x0E0D: 'SH6.0RT-V112',
    0x0E0E: 'SH8.0RT-V112',
    0x0E0F: 'SH10RT-V112',
    0x0E08: 'SH5.0RT-V122',
    0x0E09: 'SH6.0RT-V122',
    0x0E0A: 'SH8.0RT-V122',
    0x0E0B: 'SH10RT-V122',
    0x0E20: 'SH5T',
    0x0E21: 'SH6T',
    0x0E22: 'SH8T',
    0x0E23: 'SH10T',
    0x0E24: 'SH12T',
    0x0E25: 'SH15T',
    0x0E26: 'SH20T',
    0x0E28: 'SH25T',
    0x0D27: 'MG5RL',
    0x0D28: 'MG6RL',
}


def _product(voltage, current):
    return int(voltage * current)


def _bit(mask):
    return lambda status: bool(int(status) & mask)


def _enum(labels, unknown):
    return lambda code: labels.get(int(code), f"{unknown}: 0x{int(code):04X}")


def _consumed(pv, exported, imported, charge, discharge):
    return pv - exported + imported - charge + discharge


def _usable(capacity, level, low, high):
    return round(capacity * (high - low) / 100 * level / 100, 2)


# Ordered so dependent templates use this snapshot's computed values.
# Each entry contains its output id, public metadata, and pure evaluator.
_PLANS = (
    ('sg_pv_generating', Metadata('PV generating', None,
        ('uid_power_flow_status',)),
     _bit(0x1)),
    ('sg_battery_charging', Metadata('Battery charging', None,
        ('uid_power_flow_status',)),
     _bit(0x2)),
    ('sg_battery_discharging', Metadata('Battery discharging', None,
        ('uid_power_flow_status',)),
     _bit(0x4)),
    ('sg_positive_load_power', Metadata('Positive Load Power', None,
        ('uid_power_flow_status',)),
     _bit(0x8)),
    ('sg_exporting_power', Metadata('Exporting Power', None,
        ('uid_power_flow_status',)),
     _bit(0x10)),
    ('sg_importing_power', Metadata('Importing Power', None,
        ('uid_power_flow_status',)),
     _bit(0x20)),
    ('sg_negative_load_power', Metadata('Negative Load Power', None,
        ('uid_power_flow_status',)),
     _bit(0x80)),
    ('sg_mppt1_power', Metadata('MPPT1 power', 'W',
        ('sg_mppt1_voltage', 'sg_mppt1_current')),
     _product),
    ('sg_mppt2_power', Metadata('MPPT2 power', 'W',
        ('sg_mppt2_voltage', 'sg_mppt2_current')),
     _product),
    ('sg_phase_a_power', Metadata('Phase A power', 'W',
        ('sg_phase_a_voltage', 'sg_phase_a_current')),
     _product),
    ('sg_inverter_state', Metadata('Sungrow inverter state', None,
        ('uid_sg_running_state_raw',)),
     _enum(RUNNING_STATES, "Unknown running state code")),
    ('sg_device_type', Metadata('Sungrow device type', None,
        ('sg_dev_code',)),
     _enum(DEVICE_TYPES, "Unknown device code")),
    ('sg_battery_charging_power_signed', Metadata('Battery charging power signed', 'W',
        ('sg_battery_power',)),
     lambda p: -int(p)),
    ('sg_battery_charging_power', Metadata('Battery charging power', 'W',
        ('sg_battery_charging_power_signed',)),
     lambda p: max(int(p), 0)),
    ('sg_battery_discharging_power_signed', Metadata('Battery discharging power signed', 'W',
        ('sg_battery_power',)),
     int),
    ('sg_battery_discharging_power', Metadata('Battery discharging power', 'W',
        ('sg_battery_discharging_power_signed',)),
     lambda p: max(int(p), 0)),
    ('sg_import_power', Metadata('Import power', 'W',
        ('sg_battery_export_power_raw',)),
     lambda p: max(-int(p), 0)),
    ('sg_export_power', Metadata('Export power', 'W',
        ('sg_battery_export_power_raw',)),
     lambda p: p if int(p) > 0 else 0),
    ('sg_battery_level_nom', Metadata('Battery level (nominal)', '%',
        ('sg_battery_level', 'uid_sg_battery_min_soc', 'uid_sg_battery_max_soc')),
     lambda level, low, high: round(low + (high - low) * (level / 100), 1)),
    ('sg_battery_charge_nom', Metadata('Battery charge (nominal)', 'kWh',
        ('uid_battery_capacity_high_precision', 'sg_battery_level_nom')),
     lambda capacity, nominal: round(capacity * nominal / 100, 1)),
    ('sg_battery_charge', Metadata('Battery charge', 'kWh',
        ('uid_battery_capacity_high_precision', 'sg_battery_level', 'uid_sg_battery_min_soc', 'uid_sg_battery_max_soc')),
     _usable),
    ('sg_battery_charge_health_rated', Metadata('Battery charge (health-rated)', 'kWh',
        ('sg_battery_charge', 'sg_battery_state_of_health')),
     lambda charge, health: round(charge * health / 100, 2)),
    ('sg_daily_consumed_energy', Metadata('Daily consumed energy', 'kWh',
        ('sg_daily_pv_generation', 'sg_daily_exported_energy', 'sg_daily_imported_energy', 'sg_daily_battery_charge', 'sg_daily_battery_discharge')),
     _consumed),
    ('sg_total_consumed_energy', Metadata('Total consumed energy', 'kWh',
        ('sg_total_pv_generation', 'sg_total_exported_energy', 'sg_total_imported_energy', 'sg_total_battery_charge', 'sg_total_battery_discharge')),
     _consumed),
)

_DERIVED_IDS = frozenset(uid for uid, _, _ in _PLANS)


def catalog(validated_ids):
    """Return {derived_id: Metadata} reachable solely from validated raw IDs."""
    available = set(validated_ids) - _DERIVED_IDS
    result = {}
    for uid, meta, _ in _PLANS:
        if available.issuperset(meta.dependencies):
            result[uid] = meta
            available.add(uid)
    return result


def _number(value):
    if isinstance(value, bool) or not isinstance(value, (str, float, int)):
        raise ValueError("not a sensor number")
    number = float(value)
    if not isfinite(number):
        raise ValueError("non-finite sensor number")
    return number


def derived(values):
    """Return evaluable derived_id: (value, unit); unitless uses None.

    Missing/invalid inputs suppress only their dependent outputs. Binary
    states are bools; unknown numeric enum codes use the YAML fallback.
    Supplied derived IDs never substitute for the required source readings.
    """
    result = {}
    for uid, meta, evaluate in _PLANS:
        try:
            args = [result[d][0] if d in _DERIVED_IDS else _number(values[d])
                    for d in meta.dependencies]
            value = evaluate(*args)
            if isinstance(value, float) and not isfinite(value):
                continue
        except (KeyError, ValueError, OverflowError):
            continue
        result[uid] = (value, meta.unit)
    return result
