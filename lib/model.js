// Pure JS presentation & notification model for Sungrow Desk (GNOME Shell GJS ESM)
// 1:1 parity with Model.js and Service.qml evaluateNotifications

export const VERSION = '1.1';

export const LEGS = {
    sg_total_dc_power: 1,
    sg_battery_power: 1,
    sg_load_power: -1,
    sg_battery_export_power_raw: -1,
};

export const EMS_MODES = {
    0: 'Self-consumption',
    2: 'Forced mode',
    3: 'External EMS',
    4: 'VPP',
};

export const TABS = [
    { id: 'flows', label: 'Flows', title: 'Power flows' },
    { id: 'history', label: 'History', title: 'History' },
    { id: 'batt', label: 'Batt', title: 'Individual batteries' },
    { id: 'prod', label: 'Prod', title: 'Production' },
    { id: 'bank', label: 'Bank', title: 'Battery bank' },
    { id: 'grid', label: 'Grid', title: 'Grid & Home' },
    { id: 'energy', label: 'Energy', title: 'Energy' },
    { id: 'settings', label: 'Settings', title: 'Settings' },
];

export const UNITS = {
    sg_total_dc_power: 'W',
    sg_mppt1_power: 'W',
    sg_mppt1_voltage: 'V',
    sg_mppt1_current: 'A',
    sg_mppt2_power: 'W',
    sg_mppt2_voltage: 'V',
    sg_mppt2_current: 'A',
    sg_battery_level: '%',
    uid_battery_capacity_high_precision: 'kWh',
    sg_battery_state_of_health: '%',
    sg_battery_temperature: '°C',
    sg_battery_power: 'W',
    sg_battery_voltage: 'V',
    sg_battery_current: 'A',
    sg_load_power: 'W',
    sg_import_power: 'W',
    sg_export_power: 'W',
    sg_meter_active_power: 'W',
    sg_battery_export_power_raw: 'W',
    sg_phase_a_voltage: 'V',
    sg_grid_frequency: 'Hz',
    sg_power_factor: '',
    sg_inverter_temperature: '°C',
    sg_inverter_rated_output: 'W',
    uid_sg_battery_min_soc: '%',
    uid_sg_battery_max_soc: '%',
    sg_battery_reserved_soc_for_backup: '%',
    sg_battery_max_charge_power: 'W',
    sg_battery_max_discharge_power: 'W',
    sg_export_power_limit: 'W',
};

export const OVERVIEW_SPECS = {
    prod: {
        heading: 'PV ARRAY',
        primary: 'sg_total_dc_power',
        caption: 'Total DC power',
        cards: [
            {
                title: 'MPPT 1',
                fields: [
                    { label: 'Power', key: 'sg_mppt1_power' },
                    { label: 'Voltage', key: 'sg_mppt1_voltage' },
                    { label: 'Current', key: 'sg_mppt1_current' },
                ],
            },
            {
                title: 'MPPT 2',
                fields: [
                    { label: 'Power', key: 'sg_mppt2_power' },
                    { label: 'Voltage', key: 'sg_mppt2_voltage' },
                    { label: 'Current', key: 'sg_mppt2_current' },
                ],
            },
        ],
    },
    bank: {
        heading: 'STORAGE',
        primary: 'sg_battery_level',
        caption: 'State of charge reported by inverter',
        cards: [
            {
                title: 'Bank status',
                fields: [
                    { label: 'Capacity', key: 'uid_battery_capacity_high_precision' },
                    { label: 'Health', key: 'sg_battery_state_of_health' },
                    { label: 'Temperature', key: 'sg_battery_temperature' },
                ],
            },
            {
                title: 'Electrical exchange',
                fields: [
                    { label: 'Net power', key: 'sg_battery_power' },
                    { label: 'Voltage', key: 'sg_battery_voltage' },
                    { label: 'Current', key: 'sg_battery_current' },
                ],
            },
        ],
    },
    grid: {
        heading: 'INSTANTANEOUS LOAD',
        primary: 'sg_load_power',
        caption: 'Home load power',
        cards: [
            {
                title: 'Grid exchange',
                fields: [
                    { label: 'Import', key: 'sg_import_power' },
                    { label: 'Export', key: 'sg_export_power' },
                    { label: 'Meter', key: 'sg_meter_active_power' },
                ],
            },
            {
                title: 'Grid quality',
                fields: [
                    { label: 'Voltage', key: 'sg_phase_a_voltage' },
                    { label: 'Frequency', key: 'sg_grid_frequency' },
                    { label: 'Power factor', key: 'sg_power_factor' },
                ],
            },
        ],
    },
};

export function isFiniteNum(v) {
    return typeof v === 'number' && isFinite(v);
}

export function isFresh(t, nowSec, maxAge) {
    return isFiniteNum(t) && t > 0 && t <= nowSec + 5 && (nowSec - t) <= maxAge;
}

export function sample(snapshot, key, nowSec) {
    if (!snapshot || !snapshot.values || !snapshot.times) {
        return { value: null, time: 0, state: 'missing' };
    }
    const v = snapshot.values[key];
    const t = snapshot.times[key];
    const isLeg = Object.prototype.hasOwnProperty.call(LEGS, key);
    const valid = isFiniteNum(v) || (!isLeg && (typeof v === 'boolean' || (typeof v === 'string' && v.trim().length > 0)));
    if (!valid || (key === 'sg_total_dc_power' && v < 0)) {
        return { value: null, time: t || 0, state: 'missing' };
    }
    if (!isFiniteNum(t) || t <= 0 || t > nowSec + 5) {
        return { value: v, time: t || 0, state: 'undated' };
    }
    const maxAge = isLeg ? 60 : 720;
    return {
        value: v,
        time: t,
        state: (nowSec - t) > maxAge ? 'stale' : 'fresh',
    };
}

export function freshVal(snapshot, key, nowSec) {
    const s = sample(snapshot, key, nowSec);
    if (!snapshot || !isFresh(snapshot.updated, nowSec, 60)) {
        return null;
    }
    return s.state === 'fresh' ? s.value : null;
}

export function anyVal(snapshot, key, nowSec) {
    const s = sample(snapshot, key, nowSec);
    return (s.state === 'fresh' || s.state === 'stale') ? s.value : null;
}

export function fmtNum(v, decimals) {
    if (!isFiniteNum(v))
        return '—';
    return decimals === 0 ? String(Math.round(v)) : v.toFixed(decimals);
}

export function fmtWatts(v) {
    if (!isFiniteNum(v))
        return '—';
    if (Math.abs(v) < 1000)
        return `${Math.round(v)} W`;
    return `${fmtNum(v / 1000, 1)} kW`;
}

export function fmtValue(key, v) {
    if (v === null || v === undefined)
        return '—';
    if (key === 'sg_ems_mode_selection_raw' && isFiniteNum(v)) {
        return EMS_MODES[Math.round(v)] || `Code ${Math.round(v)}`;
    }
    if (typeof v === 'boolean')
        return v ? 'Yes' : 'No';
    if (typeof v === 'string')
        return v.trim() || '—';
    if (!isFiniteNum(v))
        return '—';
    const unit = UNITS[key] !== undefined ? UNITS[key] : '';
    if (unit === 'W')
        return fmtWatts(v);
    if (unit === '%')
        return `${fmtNum(v, Math.abs(v - Math.round(v)) < 0.05 ? 0 : 1)}%`;
    if (unit === 'Hz')
        return `${fmtNum(v, 2)} Hz`;
    if (unit === 'V' || unit === 'A' || unit === '°C')
        return `${fmtNum(v, 1)} ${unit}`;
    if (unit === 'kWh')
        return `${fmtNum(v, 2)} kWh`;
    if (key === 'sg_power_factor')
        return fmtNum(v, 3);
    return fmtNum(v, Math.abs(v - Math.round(v)) < 0.001 ? 0 : 1) + (unit ? ` ${unit}` : '');
}

export function fmtEnergy(v) {
    if (!isFiniteNum(v))
        return '—';
    if (v >= 1000)
        return `${fmtNum(v / 1000, 2)} MWh`;
    return `${fmtNum(v, 1)} kWh`;
}

export function formatBar(snapshot, nowSec) {
    const pv = freshVal(snapshot, 'sg_total_dc_power', nowSec);
    const load = freshVal(snapshot, 'sg_load_power', nowSec);
    const bat = freshVal(snapshot, 'sg_battery_power', nowSec);
    const soc = freshVal(snapshot, 'sg_battery_level', nowSec);
    const pct = (soc !== null && soc >= 0 && soc <= 100)
        ? `${fmtNum(soc, Math.abs(soc - Math.round(soc)) < 0.05 ? 0 : 1)}%`
        : '—';
    let batStr = '—';
    if (bat !== null) {
        const dir = bat < -5 ? '↓' : (bat > 5 ? '↑' : '');
        batStr = dir + fmtWatts(Math.abs(bat));
    }
    return `PV ${fmtWatts(pv)} · Home ${fmtWatts(load)} · Bat ${pct} ${batStr}`;
}

export function formatBarVertical(snapshot, nowSec) {
    const soc = freshVal(snapshot, 'sg_battery_level', nowSec);
    if (soc !== null && soc >= 0 && soc <= 100) {
        return `${fmtNum(soc, 0)}%`;
    }
    const pv = freshVal(snapshot, 'sg_total_dc_power', nowSec);
    return pv !== null ? `${fmtNum(pv / 1000, 1)}k` : '—';
}

export function overallStatus(snapshot, nowSec) {
    if (snapshot && snapshot.error === 'unconfigured') {
        return { ok: false, text: 'Set inverter IP' };
    }
    if (!snapshot || !snapshot.updated) {
        return { ok: false, text: 'Waiting for first reading' };
    }
    const keys = snapshot.values ? Object.keys(snapshot.values) : [];
    if (keys.length === 0) {
        return { ok: false, text: 'Inverter unreachable' };
    }
    if (!isFresh(snapshot.updated, nowSec, 60)) {
        return { ok: false, text: 'Stale data' };
    }
    return { ok: true, text: 'Updated' };
}

export function makeMix(aVal, bVal, cVal, aLabel, bLabel, cLabel) {
    const a = isFiniteNum(aVal) && aVal > 0 ? aVal : 0;
    const b = isFiniteNum(bVal) && bVal > 0 ? bVal : 0;
    const c = isFiniteNum(cVal) && cVal > 0 ? cVal : 0;
    const sum = a + b + c;
    if (sum <= 0.01) {
        return {
            active: false,
            a: 0,
            b: 0,
            c: 0,
            aText: `${aLabel} —`,
            bText: `${bLabel} —`,
            cText: `${cLabel} —`,
        };
    }
    const rA = a / sum;
    const rB = b / sum;
    const rC = c / sum;
    return {
        active: true,
        a: rA,
        b: rB,
        c: rC,
        aText: `${aLabel} ${Math.round(rA * 100)}%`,
        bText: `${bLabel} ${Math.round(rB * 100)}%`,
        cText: `${cLabel} ${Math.round(rC * 100)}%`,
    };
}

export function energyView(snapshot, nowSec, period) {
    const total = period === 'total';
    const pfx = total ? 'sg_total_' : 'sg_daily_';
    const pv = anyVal(snapshot, `${pfx}pv_generation`, nowSec);
    const direct = anyVal(snapshot, `${pfx}direct_energy_consumption`, nowSec);
    const consumed = anyVal(snapshot, `${pfx}consumed_energy`, nowSec);
    const batCharge = anyVal(snapshot, `${pfx}battery_charge`, nowSec);
    const batChargePv = anyVal(snapshot, `${pfx}battery_charge_from_pv`, nowSec);
    const batDischarge = anyVal(snapshot, `${pfx}battery_discharge`, nowSec);
    const gridExport = anyVal(snapshot, `${pfx}exported_energy`, nowSec);
    const gridExportPv = anyVal(
        snapshot,
        total ? 'sg_total_exported_energy_from_pv' : 'sg_daily_exported_energy_from_PV',
        nowSec
    );
    const gridImport = anyVal(snapshot, `${pfx}imported_energy`, nowSec);

    let selfSuffPct = '—';
    let selfSuffSub = '—';
    if (isFiniteNum(consumed) && consumed > 0.01 && isFiniteNum(gridImport)) {
        const suff = Math.max(0, Math.min(100, (1 - Math.max(0, gridImport) / consumed) * 100));
        selfSuffPct = `${Math.round(suff)}%`;
        selfSuffSub = `${Math.round(suff)}% self`;
    }

    let selfConsPct = '—';
    if (isFiniteNum(pv) && pv > 0.01 && isFiniteNum(gridExport)) {
        const cons = Math.max(0, Math.min(100, (1 - Math.max(0, gridExport) / pv) * 100));
        selfConsPct = `${Math.round(cons)}%`;
    }

    let netGridText = '—';
    if (isFiniteNum(gridExport) && isFiniteNum(gridImport)) {
        const d = gridExport - gridImport;
        const sign = d > 0.05 ? '+' : (d < -0.05 ? '−' : '');
        netGridText = sign + fmtEnergy(Math.abs(d));
    }

    return {
        pv,
        direct,
        consumed,
        batCharge,
        batChargePv,
        batDischarge,
        gridExport,
        gridExportPv,
        gridImport,
        selfSufficiencyPct: selfSuffPct,
        selfSufficiencySub: selfSuffSub,
        selfConsumptionPct: selfConsPct,
        netGridText,
        pvSplit: makeMix(direct, batChargePv, gridExportPv, 'Home', 'Bat', 'Grid'),
        homeSplit: makeMix(direct, batDischarge, gridImport, 'PV', 'Bat', 'Grid'),
    };
}

export function formatUpdatedStatus(statusInfo, snapshot, nowSec) {
    const base = statusInfo && statusInfo.text ? statusInfo.text : 'Waiting';
    if (snapshot && isFiniteNum(snapshot.updated) && snapshot.updated > 0 && isFiniteNum(nowSec)) {
        const sec = Math.max(0, Math.floor(nowSec - snapshot.updated));
        return `${base} · ${sec}s ago`;
    }
    return base;
}

export function detectModules(snapshot) {
    if (!snapshot || !snapshot.values)
        return [];
    const seen = {};
    const units = [];
    const keys = Object.keys(snapshot.values);
    for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const m = /^sbs_(\d+)_(soc|voltage|current|temperature|soh)$/.exec(k);
        if (!m)
            continue;
        const v = snapshot.values[k];
        if (v === null || v === undefined)
            continue;
        const u = parseInt(m[1], 10);
        if (!seen[u]) {
            seen[u] = true;
            units.push(u);
        }
    }
    units.sort((a, b) => a - b);
    return units;
}

export function visibleTabs(snapshot) {
    const hasBatt = detectModules(snapshot).length > 0;
    const out = [];
    for (let i = 0; i < TABS.length; i++) {
        if (TABS[i].id !== 'batt' || hasBatt)
            out.push(TABS[i]);
    }
    return out;
}

function _parseBoolEnv(val, defVal) {
    if (val === undefined || val === null || val === '')
        return defVal;
    const s = String(val).trim().toLowerCase();
    return !(s === '0' || s === 'false');
}

export function parseConfigEnv(rawText) {
    const map = {};
    const lines = String(rawText || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || line.charAt(0) === '#')
            continue;
        const eq = line.indexOf('=');
        if (eq <= 0)
            continue;
        const key = line.slice(0, eq).trim();
        let val = line.slice(eq + 1).trim();
        if (
            val.length >= 2 &&
            ((val.charAt(0) === '"' && val.charAt(val.length - 1) === '"') ||
             (val.charAt(0) === "'" && val.charAt(val.length - 1) === "'"))
        ) {
            val = val.slice(1, -1);
        }
        map[key] = val;
    }
    const unitId = (map.SUNGROW_UNIT_ID || '').trim();
    return {
        host: map.SUNGROW_HOST || '',
        port: map.SUNGROW_PORT || '502',
        unitId,
        sbsUnits: map.SUNGROW_SBS_UNITS !== undefined ? map.SUNGROW_SBS_UNITS : '',
        hasUnitId: unitId.length > 0,
        hasSbsUnits: map.SUNGROW_SBS_UNITS !== undefined,
        fastPolling: _parseBoolEnv(map.SUNGROW_FAST_POLLING, true),
        notifyFault: _parseBoolEnv(map.SUNGROW_NOTIFY_FAULT, true),
        notifyOffGrid: _parseBoolEnv(map.SUNGROW_NOTIFY_OFFGRID, true),
        notifyLowBattery: _parseBoolEnv(map.SUNGROW_NOTIFY_LOW_BATTERY, true),
    };
}

export function historyStats(historyData, nowSec) {
    const raw = historyData && Array.isArray(historyData.points) ? historyData.points : [];
    let refEnd = isFiniteNum(nowSec) && nowSec > 0 ? nowSec : (Date.now() / 1000);
    if (raw.length > 0 && isFiniteNum(raw[raw.length - 1].t)) {
        refEnd = Math.max(refEnd, raw[raw.length - 1].t);
    }
    const startT = refEnd - 86400;
    const pts = [];
    let maxPv = null;
    let maxLoad = null;
    let minSoc = null;
    let maxSoc = null;
    let rawMaxP = 0;

    for (let i = 0; i < raw.length; i++) {
        const p = raw[i];
        if (!p || !isFiniteNum(p.t) || p.t < startT || p.t > refEnd + 60)
            continue;
        pts.push(p);
        if (isFiniteNum(p.pv) && p.pv >= 0) {
            if (maxPv === null || p.pv > maxPv)
                maxPv = p.pv;
            if (p.pv > rawMaxP)
                rawMaxP = p.pv;
        }
        if (isFiniteNum(p.load) && p.load >= 0) {
            if (maxLoad === null || p.load > maxLoad)
                maxLoad = p.load;
            if (p.load > rawMaxP)
                rawMaxP = p.load;
        }
        if (isFiniteNum(p.soc) && p.soc >= 0 && p.soc <= 100) {
            if (minSoc === null || p.soc < minSoc)
                minSoc = p.soc;
            if (maxSoc === null || p.soc > maxSoc)
                maxSoc = p.soc;
        }
    }

    const maxPower = Math.max(1000, Math.ceil((rawMaxP * 1.1) / 1000) * 1000);
    return {
        points: pts,
        startT,
        endT: refEnd,
        maxPower,
        peakPv: maxPv !== null ? fmtWatts(maxPv) : '—',
        peakLoad: maxLoad !== null ? fmtWatts(maxLoad) : '—',
        socRange: (minSoc !== null && maxSoc !== null) ? (`${fmtNum(minSoc, 0)}% – ${fmtNum(maxSoc, 0)}%`) : '—',
        samplesText: `${pts.length} / 288`,
    };
}

export function stripMarkup(s) {
    return String(s || '').replace(/[<>&"'\r\n]/g, '').slice(0, 80);
}

const FAULT_STATES = [
    'Fault',
    'Emergency Stop',
    'Communicate fault',
    'Update Failed',
    'AFCI self-test shutdown',
    'Derating Running',
    'Warn Running',
];

const OFF_GRID_STATES = [
    'Running (off-grid)',
    'Off-grid Charge',
    'Microgrid Operation',
    'Emergency Charging Operation',
];

export function createAlertState() {
    return {
        lastAlertedState: '',
        offGridState: -1,
        lowBatArmed: true,
    };
}

export function evaluateNotifications(alertState, snapshot, nowSec, parsedEnv) {
    const alerts = [];
    const env = parsedEnv || parseConfigEnv('');
    const tNow = isFiniteNum(nowSec) ? nowSec : (Date.now() / 1000);

    if (!alertState || !snapshot || !snapshot.values || !isFresh(snapshot.updated, tNow, 60)) {
        return alerts;
    }

    const vals = snapshot.values;
    const stateRaw = vals.sg_inverter_state;
    const state = typeof stateRaw === 'string' ? stateRaw.trim() : '';

    if (state) {
        const isFault = FAULT_STATES.indexOf(state) !== -1 || state.indexOf('Unknown running state') === 0;
        if (env.notifyFault) {
            if (isFault && state !== alertState.lastAlertedState) {
                alertState.lastAlertedState = state;
                const urg = (state.indexOf('Derating') !== -1 || state.indexOf('Warn') !== -1) ? 'normal' : 'critical';
                alerts.push({
                    urgency: urg,
                    title: 'Inverter Alert',
                    body: `State: ${stripMarkup(state)}`,
                });
            } else if (state === 'Running' || state === 'Standby' || state === 'Initial standby') {
                alertState.lastAlertedState = '';
            }
        } else {
            alertState.lastAlertedState = '';
        }

        const isOffGrid = OFF_GRID_STATES.indexOf(state) !== -1;
        if (env.notifyOffGrid) {
            if (alertState.offGridState === -1) {
                alertState.offGridState = isOffGrid ? 1 : 0;
                if (isOffGrid) {
                    alerts.push({
                        urgency: 'critical',
                        title: 'Off-Grid Operation',
                        body: `Running on battery backup (${stripMarkup(state)})`,
                    });
                }
            } else if (isOffGrid && alertState.offGridState === 0) {
                alertState.offGridState = 1;
                alerts.push({
                    urgency: 'critical',
                    title: 'Off-Grid Operation',
                    body: 'Grid power lost — running on backup',
                });
            } else if (!isOffGrid && alertState.offGridState === 1 && state === 'Running') {
                alertState.offGridState = 0;
                alerts.push({
                    urgency: 'normal',
                    title: 'Grid Restored',
                    body: 'Inverter returned to on-grid operation',
                });
            }
        } else {
            alertState.offGridState = isOffGrid ? 1 : 0;
        }
    }

    const soc = vals.sg_battery_level;
    if (isFiniteNum(soc)) {
        const res = vals.sg_battery_reserved_soc_for_backup;
        const minS = vals.uid_sg_battery_min_soc;
        const threshold = Math.max(
            10,
            (isFiniteNum(res) && res > 0) ? res : ((isFiniteNum(minS) && minS > 0) ? minS : 15)
        );
        if (env.notifyLowBattery) {
            if (alertState.lowBatArmed && soc <= threshold) {
                alertState.lowBatArmed = false;
                alerts.push({
                    urgency: 'normal',
                    title: `Low Battery (${Math.round(soc)}%)`,
                    body: `Reached reserve threshold (${Math.round(threshold)}%)`,
                });
            } else if (!alertState.lowBatArmed && soc >= threshold + 3) {
                alertState.lowBatArmed = true;
            }
        } else {
            alertState.lowBatArmed = soc >= threshold + 3;
        }
    }

    return alerts;
}
