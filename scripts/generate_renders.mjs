#!/usr/bin/env gjs -m
// Generate 2x Retina documentation renders for Sungrow Desk using actual repo modules.
// Run from repo root: gjs -m scripts/generate_renders.mjs

import Cairo from 'cairo';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';

import * as Charts from '../lib/charts.js';
import * as Model from '../lib/model.js';
import { GtkThemeManager } from '../lib/gtkTheme.js';

const SCALE = 2;
const POPOVER_W = 620;
const BOARD_WIDTH = 588;
const POPOVER_PAD_X = 16;
const POPOVER_PAD_Y = 14;
const POPOVER_SPACING = 10;

// ---------------------------------------------------------------------------
// Deterministic synthetic dataset (SH10RT + 3x SBS050-V11, Dec 9 2026 14:30)
// ---------------------------------------------------------------------------

function createPrng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function buildSyntheticData() {
    // Wed Dec 9 2026, 14:30:00 local time
    const nowSec = Math.floor(new Date(2026, 11, 9, 14, 30, 0).getTime() / 1000);
    const updatedSec = nowSec - 2;

    const values = {
        // Inverter identity & status (single-phase SH6.0RS + 3x parallel SBS050-V11)
        sg_device_type: 'SH6.0RS',
        sg_inverter_state: 'Running',
        sg_inverter_temperature: 38.4,
        sg_inverter_rated_output: 6000,
        sg_inverter_firmware_version: 'SAPPHIRE-H_03011.95.01',
        sg_communication_module_firmware_version: 'WINET-SV200.001.00.P027',

        // EMS read-only configuration
        sg_ems_mode_selection_raw: 0,
        uid_sg_battery_min_soc: 10,
        uid_sg_battery_max_soc: 100,
        sg_battery_reserved_soc_for_backup: 15,
        sg_battery_max_charge_power: 6000,
        sg_battery_max_discharge_power: 6000,
        sg_export_power_limit: 6000,

        // Live PV array (2640 + 2180 = 4820 W)
        sg_total_dc_power: 4820,
        sg_mppt1_power: 2640,
        sg_mppt1_voltage: 412.5,
        sg_mppt1_current: 6.4,
        sg_mppt2_power: 2180,
        sg_mppt2_voltage: 389.3,
        sg_mppt2_current: 5.6,

        // Live Home & Grid (4820 = 1336 load + 2384 bat_chg + 1100 export)
        sg_load_power: 1336,
        sg_battery_power: -2384,
        sg_battery_level: 78.0,
        uid_battery_capacity_high_precision: 15.36,
        sg_battery_state_of_health: 99,
        sg_battery_temperature: 27.4,
        sg_battery_voltage: 106.4,
        sg_battery_current: 22.4,

        sg_battery_export_power_raw: 1100,
        sg_export_power: 1100,
        sg_import_power: 0,
        sg_meter_active_power: 1100,
        sg_phase_a_voltage: 233.4,
        sg_grid_frequency: 50.01,
        sg_power_factor: 0.998,

        // 3x parallel SBS050-V11 modules (units 5, 6, 7; 7.5 + 7.5 + 7.4 = 22.4 A @ ~106.4 V)
        sbs_5_voltage: 106.4,
        sbs_5_current: 7.5,
        sbs_5_temperature: 27.1,
        sbs_5_soc: 77.8,
        sbs_5_soh: 99,

        sbs_6_voltage: 106.5,
        sbs_6_current: 7.5,
        sbs_6_temperature: 27.6,
        sbs_6_soc: 78.1,
        sbs_6_soh: 99,

        sbs_7_voltage: 106.3,
        sbs_7_current: 7.4,
        sbs_7_temperature: 26.8,
        sbs_7_soc: 78.0,
        sbs_7_soh: 99,

        // Daily energy (exact balance: 24.6 - 6.4 + 1.2 - 10.4 + 3.8 = 12.8 kWh)
        sg_daily_pv_generation: 24.6,
        sg_daily_direct_energy_consumption: 7.8,
        sg_daily_battery_charge_from_pv: 10.4,
        sg_daily_exported_energy_from_PV: 6.4,
        sg_daily_battery_charge: 10.4,
        sg_daily_battery_discharge: 3.8,
        sg_daily_exported_energy: 6.4,
        sg_daily_imported_energy: 1.2,
        sg_daily_consumed_energy: 12.8,

        // Lifetime energy
        sg_total_pv_generation: 12840.5,
        sg_total_direct_energy_consumption: 4620.0,
        sg_total_battery_charge_from_pv: 4180.0,
        sg_total_exported_energy_from_pv: 4040.5,
        sg_total_battery_charge: 4310.0,
        sg_total_battery_discharge: 3960.0,
        sg_total_exported_energy: 4040.5,
        sg_total_imported_energy: 1490.0,
        sg_total_consumed_energy: 10070.0,
    };

    const times = {};
    for (const k of Object.keys(values))
        times[k] = updatedSec;

    const snapshot = {
        updated: updatedSec,
        values,
        times,
    };

    // 24-hour 288-point history (5-min intervals ending at nowSec)
    const rng = createPrng(20261209);
    const points = [];
    const totalPts = 288;
    const batteryWh = 15360;
    let soc = 74.0; // 14:30 previous day

    for (let i = 0; i < totalPts; i++) {
        const t = nowSec - (totalPts - 1 - i) * 300;
        const d = new Date(t * 1000);
        const h = d.getHours() + d.getMinutes() / 60;

        // Solar curve: sunrise ~07:15, solar noon ~12:25, sunset ~17:35
        let pv = 0;
        if (h > 7.25 && h < 17.6) {
            const norm = (h - 7.25) / (17.6 - 7.25);
            const bell = Math.pow(Math.sin(norm * Math.PI), 1.45);
            let cloud = 1.0;
            // Realistic intermittent afternoon/midday clouds
            if (h > 10.7 && h < 11.45) {
                const dip = Math.sin(((h - 10.7) / 0.75) * Math.PI);
                cloud -= 0.42 * dip;
            }
            if (h > 12.6 && h < 13.15) {
                const dip = Math.sin(((h - 12.6) / 0.55) * Math.PI);
                cloud -= 0.28 * dip;
            }
            if (h > 15.1 && h < 15.8) {
                const dip = Math.sin(((h - 15.1) / 0.7) * Math.PI);
                cloud -= 0.22 * dip;
            }
            const jitter = 0.96 + rng() * 0.08;
            pv = Math.max(0, Math.round(5650 * bell * cloud * jitter));
        }

        // Household load: quiet night, morning kettle/breakfast peak, evening dinner/appliances peak
        const base = 360 + 50 * Math.sin((h / 24) * Math.PI * 2);
        const morning = 1650 * Math.exp(-Math.pow((h - 8.15) / 0.72, 2));
        const midday = 680 * Math.exp(-Math.pow((h - 13.0) / 1.1, 2));
        const evening = 2580 * Math.exp(-Math.pow((h - 19.7) / 1.35, 2));
        const spike = (rng() > 0.93 && h > 7 && h < 22) ? (400 + rng() * 650) : 0;
        const load = Math.round(base + morning + midday + evening + spike + (rng() - 0.5) * 90);

        // Smooth physical SoC integration
        const surplus = pv - load;
        let batFlowW = 0;
        if (surplus > 0) {
            // Taper charge smoothly above 86%
            const maxChg = soc > 86 ? Math.max(450, (95 - soc) * 320) : 4800;
            batFlowW = Math.min(surplus * 0.78, maxChg);
        } else {
            batFlowW = Math.max(surplus, -4500);
        }
        soc = Math.max(15.0, Math.min(95.0, soc + (batFlowW * (300 / 3600) / batteryWh) * 100));

        points.push({
            t,
            pv,
            load,
            soc: Number(soc.toFixed(1)),
        });
    }

    // Align final point cleanly with live snapshot & force smooth curve end at 78.0%
    const endIdx = points.length - 1;
    const targetEndSoc = 78.0;
    const rawEndSoc = points[endIdx].soc;
    const socDelta = targetEndSoc - rawEndSoc;
    // Apply gentle drift correction across the morning charging ramp (from index 200 to end)
    for (let i = 200; i <= endIdx; i++) {
        const w = (i - 200) / (endIdx - 200);
        points[i].soc = Number(Math.max(15.0, Math.min(96.0, points[i].soc + socDelta * w)).toFixed(1));
    }
    points[endIdx] = {
        t: nowSec,
        pv: values.sg_total_dc_power,
        load: values.sg_load_power,
        soc: values.sg_battery_level,
    };

    const history = { points };

    const configEnv = [
        'SUNGROW_HOST=192.0.2.10',
        'SUNGROW_PORT=502',
        'SUNGROW_UNIT_ID=',
        'SUNGROW_SBS_UNITS=5,6,7',
        'SUNGROW_FAST_POLLING=1',
        'SUNGROW_NOTIFY_FAULT=1',
        'SUNGROW_NOTIFY_OFFGRID=1',
        'SUNGROW_NOTIFY_LOW_BATTERY=1',
    ].join('\n');

    return { nowSec, snapshot, history, configEnv };
}

// ---------------------------------------------------------------------------
// Cairo + Pango rendering primitives
// ---------------------------------------------------------------------------

function setColor(cr, css, alphaOverride = null) {
    const [r, g, b, a] = Charts.parseCssColor(css, alphaOverride);
    cr.setSourceRGBA(r, g, b, a);
}

function roundedRectPath(cr, x, y, w, h, radius) {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, (3 * Math.PI) / 2);
    cr.closePath();
}

function fillStrokeRoundedRect(cr, x, y, w, h, radius, fillCss, borderCss = null, lineWidth = 1) {
    cr.save();
    if (fillCss) {
        roundedRectPath(cr, x, y, w, h, radius);
        setColor(cr, fillCss);
        cr.fill();
    }
    if (borderCss && lineWidth > 0) {
        const inset = lineWidth / 2;
        roundedRectPath(cr, x + inset, y + inset, w - lineWidth, h - lineWidth, Math.max(0, radius - inset));
        setColor(cr, borderCss);
        cr.setLineWidth(lineWidth);
        cr.stroke();
    }
    cr.restore();
}

function drawDropShadow(cr, x, y, w, h, radius, isDark = true) {
    const passes = isDark
        ? [
            { dx: 0, dy: 14, spread: 14, alpha: 0.24 },
            { dx: 0, dy: 8, spread: 8, alpha: 0.26 },
            { dx: 0, dy: 4, spread: 4, alpha: 0.24 },
            { dx: 0, dy: 1, spread: 1, alpha: 0.20 },
        ]
        : [
            { dx: 0, dy: 14, spread: 14, alpha: 0.16 },
            { dx: 0, dy: 8, spread: 8, alpha: 0.18 },
            { dx: 0, dy: 3, spread: 3, alpha: 0.14 },
        ];
    for (const p of passes) {
        cr.save();
        roundedRectPath(
            cr,
            x - p.spread / 2 + p.dx,
            y - p.spread / 2 + p.dy,
            w + p.spread,
            h + p.spread,
            radius + p.spread / 2
        );
        cr.setSourceRGBA(0, 0, 0, p.alpha);
        cr.fill();
        cr.restore();
    }
}

function makeFontDesc(family, sizePx, weight = 400) {
    const desc = new Pango.FontDescription();
    desc.set_family(family);
    desc.set_absolute_size(sizePx * Pango.SCALE);
    if (weight >= 700)
        desc.set_weight(Pango.Weight.BOLD);
    else if (weight >= 600)
        desc.set_weight(Pango.Weight.SEMIBOLD);
    else if (weight >= 500)
        desc.set_weight(Pango.Weight.MEDIUM);
    else
        desc.set_weight(Pango.Weight.NORMAL);
    return desc;
}

function createTextLayout(cr, text, opts = {}) {
    const {
        fontFamily = 'Ubuntu Sans',
        sizePx = 12,
        weight = 400,
        tnum = false,
        maxWidth = -1,
        ellipsize = Pango.EllipsizeMode.NONE,
        align = Pango.Alignment.LEFT,
    } = opts;

    const layout = PangoCairo.create_layout(cr);
    layout.set_font_description(makeFontDesc(fontFamily, sizePx, weight));
    if (tnum) {
        const attrs = new Pango.AttrList();
        attrs.insert(Pango.attr_font_features_new('tnum'));
        layout.set_attributes(attrs);
    }
    if (maxWidth > 0) {
        layout.set_width(Math.round(maxWidth * Pango.SCALE));
        layout.set_ellipsize(ellipsize);
    }
    layout.set_alignment(align);
    layout.set_text(String(text), -1);
    const [, log] = layout.get_extents();
    const width = log.width / Pango.SCALE;
    const height = log.height / Pango.SCALE;

    if (maxWidth > 0 && ellipsize === Pango.EllipsizeMode.NONE && width > maxWidth + 0.5) {
        throw new Error(`Text overflow (${width.toFixed(1)}px > ${maxWidth}px): "${text}"`);
    }

    return { layout, width, height };
}

function measureText(cr, text, opts = {}) {
    const { width, height } = createTextLayout(cr, text, opts);
    return { width, height };
}

function drawText(cr, text, x, y, colorCss, opts = {}) {
    const { hAlign = 'left', vAlign = 'top', ...layoutOpts } = opts;
    const { layout, width, height } = createTextLayout(cr, text, layoutOpts);

    let dx = x;
    if (hAlign === 'center')
        dx = x - width / 2;
    else if (hAlign === 'right')
        dx = x - width;

    let dy = y;
    if (vAlign === 'middle')
        dy = y - height / 2;
    else if (vAlign === 'bottom')
        dy = y - height;

    cr.save();
    setColor(cr, colorCss);
    cr.moveTo(dx, dy);
    PangoCairo.show_layout(cr, layout);
    cr.restore();
    return { width, height };
}

function drawStudioBackdrop(cr, w, h) {
    const pat = new Cairo.LinearGradient(0, 0, w, h);
    pat.addColorStopRGB(0, 0x16 / 255, 0x13 / 255, 0x1d / 255);
    pat.addColorStopRGB(0.55, 0x1a / 255, 0x15 / 255, 0x23 / 255);
    pat.addColorStopRGB(1, 0x1f / 255, 0x19 / 255, 0x28 / 255);
    cr.save();
    cr.setSource(pat);
    cr.rectangle(0, 0, w, h);
    cr.fill();

    // Subtle warm Ubuntu aubergine radial highlight
    const rad = new Cairo.RadialGradient(w * 0.25, h * 0.2, 20, w * 0.25, h * 0.2, Math.max(w, h) * 0.75);
    rad.addColorStopRGBA(0, 0xe9 / 255, 0x54 / 255, 0x20 / 255, 0.06);
    rad.addColorStopRGBA(0.5, 0x77 / 255, 0x29 / 255, 0x53 / 255, 0.05);
    rad.addColorStopRGBA(1, 0, 0, 0, 0);
    cr.setSource(rad);
    cr.rectangle(0, 0, w, h);
    cr.fill();
    cr.restore();
}

function tintFill(themeMgr, pal, color) {
    const [r, g, b, a] = themeMgr.rgba(color, pal.isDark ? 0.11 : 0.08);
    return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${Number(a.toFixed(3))})`;
}

function tintBorder(themeMgr, pal, color) {
    const [r, g, b, a] = themeMgr.rgba(color, pal.isDark ? 0.45 : 0.40);
    return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${Number(a.toFixed(3))})`;
}

function rgbaCss(themeMgr, color, alpha) {
    const [r, g, b, a] = themeMgr.rgba(color, alpha);
    return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${Number(a.toFixed(3))})`;
}

function drawToggleSwitch(cr, x, y, on, pal) {
    const w = 38;
    const h = 20;
    const trackBg = on ? pal.accent : pal.elevatedBg;
    const trackBorder = on ? pal.accent : pal.border;
    fillStrokeRoundedRect(cr, x, y, w, h, 10, trackBg, trackBorder, 1);
    const knobX = on ? x + w - 3 - 14 : x + 3;
    const knobY = y + 3;
    fillStrokeRoundedRect(cr, knobX, knobY, 14, 14, 7, on ? pal.accentFg : pal.fg, null, 0);
}

function drawPillButton(cr, x, y, label, active, pal) {
    const fontOpts = {
        fontFamily: pal.fontFamily,
        sizePx: 12,
        weight: active ? 700 : 500,
    };
    const m = measureText(cr, label, fontOpts);
    const w = Math.ceil(m.width) + 20; // padding 4px 10px
    const h = Math.ceil(m.height) + 8;
    const bg = active ? pal.accent : pal.elevatedBg;
    const border = active ? pal.accent : pal.border;
    const fg = active ? pal.accentFg : pal.fg;
    fillStrokeRoundedRect(cr, x, y, w, h, 8, bg, border, 1);
    drawText(cr, label, x + w / 2, y + h / 2, fg, { ...fontOpts, hAlign: 'center', vAlign: 'middle' });
    return { w, h };
}

function drawDiagramCard(cr, x, y, w, h, fillCss, borderCss, lines) {
    fillStrokeRoundedRect(cr, x, y, w, h, 12, fillCss, borderCss, 1);

    const measured = lines.map(l => ({
        ...l,
        m: measureText(cr, l.text, {
            fontFamily: l.fontFamily,
            sizePx: l.sizePx,
            weight: l.weight,
            tnum: Boolean(l.tnum),
            maxWidth: l.maxWidth || -1,
            ellipsize: l.ellipsize || Pango.EllipsizeMode.NONE,
        }),
    }));

    const spacing = 1;
    const totalH = measured.reduce((acc, item) => acc + item.m.height, 0) + Math.max(0, measured.length - 1) * spacing;
    let curY = y + (h - totalH) / 2;

    for (const item of measured) {
        drawText(cr, item.text, x + w / 2, curY, item.color, {
            fontFamily: item.fontFamily,
            sizePx: item.sizePx,
            weight: item.weight,
            tnum: Boolean(item.tnum),
            maxWidth: item.maxWidth || -1,
            ellipsize: item.ellipsize || Pango.EllipsizeMode.NONE,
            hAlign: 'center',
            vAlign: 'top',
        });
        curY += item.m.height + spacing;
    }
}

function drawStripRow(cr, x, y, width, items, pal) {
    const gap = 8;
    const cardW = (width - gap * (items.length - 1)) / items.length;
    const padY = 8;
    const spacing = 2;

    const titleOpts = { fontFamily: pal.fontFamily, sizePx: 11, weight: 400 };
    const valOpts = { fontFamily: pal.fontFamily, sizePx: 13, weight: 700, tnum: true };
    const titleH = measureText(cr, 'Ag', titleOpts).height;
    const valH = measureText(cr, '0', valOpts).height;
    const cardH = Math.ceil(padY * 2 + titleH + spacing + valH);

    for (let i = 0; i < items.length; i++) {
        const cx = x + i * (cardW + gap);
        fillStrokeRoundedRect(cr, cx, y, cardW, cardH, 12, pal.cardBg, pal.border, 1);
        const topY = y + (cardH - (titleH + spacing + valH)) / 2;
        drawText(cr, items[i].label, cx + cardW / 2, topY, pal.muted, {
            ...titleOpts,
            hAlign: 'center',
            vAlign: 'top',
            maxWidth: cardW - 16,
        });
        drawText(cr, items[i].value, cx + cardW / 2, topY + titleH + spacing, pal.text, {
            ...valOpts,
            hAlign: 'center',
            vAlign: 'top',
            maxWidth: cardW - 16,
        });
    }
    return cardH;
}

// ---------------------------------------------------------------------------
// Tab content painters (each returns exact height of its inner content)
// ---------------------------------------------------------------------------

function measureTabHeight(cr, tabId, themeMgr, data) {
    const pal = themeMgr.getPalette();
    const { nowSec, snapshot, history, configEnv } = data;

    if (tabId === 'flows') {
        const sbs = Model.detectModules(snapshot);
        const layout = Charts.FLOW_LAYOUT(BOARD_WIDTH, sbs.length);
        const titleH = measureText(cr, 'Ag', { fontFamily: pal.fontFamily, sizePx: 11 }).height;
        const valH = measureText(cr, '0', { fontFamily: pal.fontFamily, sizePx: 13, weight: 700 }).height;
        const stripH = Math.ceil(16 + titleH + 2 + valH);
        return layout.height + 10 + stripH;
    }

    if (tabId === 'history') {
        const pillH = Math.ceil(measureText(cr, 'PV', { fontFamily: pal.fontFamily, sizePx: 12, weight: 700 }).height) + 8;
        const titleH = measureText(cr, 'Ag', { fontFamily: pal.fontFamily, sizePx: 11 }).height;
        const valH = measureText(cr, '0', { fontFamily: pal.fontFamily, sizePx: 13, weight: 700 }).height;
        const stripH = Math.ceil(16 + titleH + 2 + valH);
        return pillH + 10 + 256 + 10 + stripH;
    }

    if (tabId === 'energy') {
        const pillH = Math.ceil(measureText(cr, 'Today', { fontFamily: pal.fontFamily, sizePx: 12, weight: 700 }).height) + 8;
        const layout = Charts.ENERGY_LAYOUT(BOARD_WIDTH);
        const splitTitleH = measureText(cr, 'PV ALLOCATION', { fontFamily: pal.fontFamily, sizePx: 11, weight: 700 }).height;
        const splitLegH = measureText(cr, 'Home 32%', { fontFamily: pal.fontFamily, sizePx: 11 }).height;
        const splitCardH = Math.ceil(16 + splitTitleH + 5 + 10 + 5 + splitLegH);
        const titleH = measureText(cr, 'Ag', { fontFamily: pal.fontFamily, sizePx: 11 }).height;
        const valH = measureText(cr, '0', { fontFamily: pal.fontFamily, sizePx: 13, weight: 700 }).height;
        const stripH = Math.ceil(16 + titleH + 2 + valH);
        return pillH + 10 + layout.height + 10 + splitCardH + 10 + stripH;
    }

    if (tabId === 'batt') {
        const sbs = Model.detectModules(snapshot);
        const rows = Math.ceil(sbs.length / 2);
        const hdrH = measureText(cr, 'Battery 1', { fontFamily: pal.fontFamily, sizePx: 13, weight: 700 }).height;
        const kvH = measureText(cr, 'Voltage', { fontFamily: pal.fontFamily, sizePx: 12 }).height;
        const cardH = Math.ceil(16 + hdrH + 6 + 8 + 6 + 4 * kvH + 3 * 6);
        return rows * cardH + Math.max(0, rows - 1) * 8;
    }

    if (tabId === 'prod' || tabId === 'bank' || tabId === 'grid') {
        const h1 = measureText(cr, 'PV ARRAY', { fontFamily: pal.fontFamily, sizePx: 11, weight: 700 }).height;
        const p1 = measureText(cr, '4.8 kW', { fontFamily: pal.fontFamily, sizePx: 22, weight: 700 }).height;
        const c1 = measureText(cr, 'Total', { fontFamily: pal.fontFamily, sizePx: 12 }).height;
        const heroH = Math.ceil(20 + h1 + 2 + p1 + 2 + c1);
        const dtH = measureText(cr, 'MPPT 1', { fontFamily: pal.fontFamily, sizePx: 13, weight: 700 }).height;
        const kvH = measureText(cr, 'Power', { fontFamily: pal.fontFamily, sizePx: 12 }).height;
        const detailH = Math.ceil(20 + dtH + 5 + 3 * kvH + 2 * 5);
        return heroH + 8 + detailH;
    }

    if (tabId === 'settings') {
        const h1 = measureText(cr, 'Connection', { fontFamily: pal.fontFamily, sizePx: 13, weight: 700 }).height;
        const entryTextH = measureText(cr, '192.0.2.10', { fontFamily: pal.fontFamily, sizePx: 12 }).height;
        const row1H = Math.max(Math.ceil(entryTextH) + 10, 26);
        const fastH = Math.max(20, measureText(cr, 'Fast', { fontFamily: pal.fontFamily, sizePx: 12 }).height);
        const connCardH = Math.ceil(16 + h1 + 6 + row1H + 6 + fastH);

        const nRowH = Math.max(20, measureText(cr, 'Inverter', { fontFamily: pal.fontFamily, sizePx: 12 }).height);
        const notifCardH = Math.ceil(16 + h1 + 5 + 3 * nRowH + 2 * 5);

        const roRowH = measureText(cr, 'Model', { fontFamily: pal.fontFamily, sizePx: 11 }).height;
        const roCardH = Math.ceil(16 + h1 + 4 + 5 * roRowH + 4 * 4);
        return connCardH + 8 + notifCardH + 8 + roCardH;
    }

    return 0;
}

function drawFlowsTabContent(cr, x, y, themeMgr, data) {
    const pal = themeMgr.getPalette();
    const { nowSec, snapshot } = data;
    const sbs = Model.detectModules(snapshot);
    const layout = Charts.FLOW_LAYOUT(BOARD_WIDTH, sbs.length);

    const pv = Model.freshVal(snapshot, 'sg_total_dc_power', nowSec);
    const mppt1 = Model.anyVal(snapshot, 'sg_mppt1_power', nowSec);
    const mppt2 = Model.anyVal(snapshot, 'sg_mppt2_power', nowSec);
    const batVal = Model.freshVal(snapshot, 'sg_battery_power', nowSec) || 0;
    const socVal = Model.freshVal(snapshot, 'sg_battery_level', nowSec);
    const load = Model.freshVal(snapshot, 'sg_load_power', nowSec);
    const gridVal = Model.freshVal(snapshot, 'sg_battery_export_power_raw', nowSec) || 0;
    const modelStr = Model.anyVal(snapshot, 'sg_device_type', nowSec);
    const invTemp = Model.anyVal(snapshot, 'sg_inverter_temperature', nowSec);

    cr.save();
    cr.translate(x, y);
    Charts.drawFlowsDiagram(cr, BOARD_WIDTH, layout.height, pal, {
        sbsCount: sbs.length,
        pvVal: pv || 0,
        mppt1Val: mppt1 || 0,
        mppt2Val: mppt2 || 0,
        batVal,
        loadVal: load || 0,
        gridVal,
    });

    const batCol = batVal > 10 ? pal.batDischarge : pal.batCharge;
    const gridCol = gridVal > 10 ? pal.gridExport : pal.gridImport;

    const drawNode = (rect, col, valSize, title, value, sub = null) => {
        const lines = [
            { text: title, fontFamily: pal.fontFamily, sizePx: 11, weight: 700, color: col },
            { text: value, fontFamily: pal.fontFamily, sizePx: valSize, weight: 700, tnum: true, color: pal.text },
        ];
        if (sub !== null) {
            lines.push({ text: sub, fontFamily: pal.fontFamily, sizePx: 11, weight: 400, color: pal.muted });
        }
        drawDiagramCard(cr, rect.x, rect.y, rect.w, rect.h, tintFill(themeMgr, pal, col), tintBorder(themeMgr, pal, col), lines);
    };

    drawNode(layout.mppt1Rect, pal.solar, 12, 'MPPT 1', Model.fmtWatts(mppt1));
    drawNode(layout.solarRect, pal.solar, 15, 'SOLAR PV', Model.fmtWatts(pv));
    drawNode(layout.mppt2Rect, pal.solar, 12, 'MPPT 2', Model.fmtWatts(mppt2));
    drawNode(
        layout.batRect,
        batCol,
        15,
        `BATTERY · ${socVal !== null ? `${Model.fmtNum(socVal, 0)}%` : '—'}`,
        batVal === 0 ? '0 W' : Model.fmtWatts(Math.abs(batVal)),
        batVal > 10 ? 'Discharging' : (batVal < -10 ? 'Charging' : 'Idle')
    );

    drawDiagramCard(
        cr,
        layout.hubRect.x,
        layout.hubRect.y,
        layout.hubRect.w,
        layout.hubRect.h,
        pal.bg,
        tintBorder(themeMgr, pal, pal.accent),
        [
            {
                text: modelStr || 'Sungrow',
                fontFamily: pal.fontFamily,
                sizePx: 11,
                weight: 700,
                color: pal.accent,
                maxWidth: layout.hubRect.w - 8,
                ellipsize: Pango.EllipsizeMode.END,
            },
            {
                text: Model.fmtValue('sg_inverter_temperature', invTemp),
                fontFamily: pal.fontFamily,
                sizePx: 11,
                weight: 400,
                color: pal.muted,
            },
        ]
    );

    drawNode(
        layout.gridRect,
        gridCol,
        15,
        'GRID',
        gridVal === 0 ? '0 W' : Model.fmtWatts(Math.abs(gridVal)),
        gridVal > 10 ? 'Exporting' : (gridVal < -10 ? 'Importing' : 'Balanced')
    );
    drawNode(layout.homeRect, pal.house, 15, 'HOME', Model.fmtWatts(load));

    for (let i = 0; i < sbs.length; i++) {
        const u = sbs[i];
        const r = layout.sbsRects[i];
        const modSoc = Model.anyVal(snapshot, `sbs_${u}_soc`, nowSec);
        const modVolt = Model.anyVal(snapshot, `sbs_${u}_voltage`, nowSec);
        const modCurr = Model.anyVal(snapshot, `sbs_${u}_current`, nowSec);
        const modTemp = Model.anyVal(snapshot, `sbs_${u}_temperature`, nowSec);
        const pwrTxt = (Model.isFiniteNum(modVolt) && Model.isFiniteNum(modCurr))
            ? Model.fmtWatts(modVolt * modCurr)
            : '—';
        const tempTxt = modTemp !== null ? `${Model.fmtNum(modTemp, 1)}°` : '—';

        drawDiagramCard(cr, r.x, r.y, r.w, r.h, tintFill(themeMgr, pal, pal.batCharge), pal.border, [
            { text: `Bat ${i + 1}`, fontFamily: pal.fontFamily, sizePx: 11, weight: 700, color: pal.batCharge },
            { text: modSoc !== null ? `${Model.fmtNum(modSoc, 1)}%` : '—', fontFamily: pal.fontFamily, sizePx: 12, weight: 700, tnum: true, color: pal.text },
            { text: `${pwrTxt} · ${tempTxt}`, fontFamily: pal.fontFamily, sizePx: 11, weight: 400, color: pal.muted, maxWidth: r.w - 10 },
        ]);
    }
    cr.restore();

    const stripY = y + layout.height + 10;
    const dailyPv = Model.anyVal(snapshot, 'sg_daily_pv_generation', nowSec);
    const gridVolt = Model.anyVal(snapshot, 'sg_phase_a_voltage', nowSec);
    const gridFreq = Model.anyVal(snapshot, 'sg_grid_frequency', nowSec);

    drawStripRow(cr, x, stripY, BOARD_WIDTH, [
        { label: "Today's PV", value: Model.fmtEnergy(dailyPv) },
        { label: 'Grid voltage', value: Model.fmtValue('sg_phase_a_voltage', gridVolt) },
        { label: 'Grid frequency', value: Model.fmtValue('sg_grid_frequency', gridFreq) },
    ], pal);
}

function drawHistoryTabContent(cr, x, y, themeMgr, data) {
    const pal = themeMgr.getPalette();
    const { nowSec, history } = data;

    // Header row: LAST 24 HOURS + 3 active pills (PV, Home, Bat %)
    const pills = ['PV', 'Home', 'Bat %'];
    const pillSpecs = pills.map(lbl => {
        const m = measureText(cr, lbl, { fontFamily: pal.fontFamily, sizePx: 12, weight: 700 });
        return { lbl, w: Math.ceil(m.width) + 20, h: Math.ceil(m.height) + 8 };
    });
    const pillsW = pillSpecs.reduce((a, p) => a + p.w, 0) + (pillSpecs.length - 1) * 4;
    const rowH = pillSpecs[0].h;

    drawText(cr, 'LAST 24 HOURS', x, y + rowH / 2, pal.accent, {
        fontFamily: pal.fontFamily,
        sizePx: 11,
        weight: 700,
        vAlign: 'middle',
    });

    let px = x + BOARD_WIDTH - pillsW;
    for (const p of pillSpecs) {
        drawPillButton(cr, px, y, p.lbl, true, pal);
        px += p.w + 4;
    }

    const chartY = y + rowH + 10;
    const hs = Model.historyStats(history, nowSec);
    cr.save();
    cr.translate(x, chartY);
    Charts.drawHistoryChart(cr, BOARD_WIDTH, 256, pal, {
        points: hs.points,
        startT: hs.startT,
        nowSec,
        maxPower: hs.maxPower,
        fmtWatts: Model.fmtWatts,
        showPv: true,
        showLoad: true,
        showSoc: true,
    });
    cr.restore();

    const stripY = chartY + 256 + 10;
    drawStripRow(cr, x, stripY, BOARD_WIDTH, [
        { label: 'Peak PV', value: hs.peakPv },
        { label: 'Peak Home', value: hs.peakLoad },
        { label: 'SoC range', value: hs.socRange },
        { label: 'Samples', value: hs.samplesText },
    ], pal);
}

function drawEnergyTabContent(cr, x, y, themeMgr, data) {
    const pal = themeMgr.getPalette();
    const { nowSec, snapshot } = data;
    const period = 'daily';
    const ev = Model.energyView(snapshot, nowSec, period);

    // Header row: CUMULATIVE ENERGY + Today (active) / Lifetime (inactive)
    const pSpecs = [
        { lbl: 'Today', active: true },
        { lbl: 'Lifetime', active: false },
    ].map(spec => {
        const m = measureText(cr, spec.lbl, { fontFamily: pal.fontFamily, sizePx: 12, weight: spec.active ? 700 : 500 });
        return { ...spec, w: Math.ceil(m.width) + 20, h: Math.ceil(m.height) + 8 };
    });
    const pillsW = pSpecs[0].w + 4 + pSpecs[1].w;
    const rowH = Math.max(pSpecs[0].h, pSpecs[1].h);

    drawText(cr, 'CUMULATIVE ENERGY', x, y + rowH / 2, pal.accent, {
        fontFamily: pal.fontFamily,
        sizePx: 11,
        weight: 700,
        vAlign: 'middle',
    });

    let px = x + BOARD_WIDTH - pillsW;
    for (const p of pSpecs) {
        drawPillButton(cr, px, y, p.lbl, p.active, pal);
        px += p.w + 4;
    }

    const diagY = y + rowH + 10;
    const layout = Charts.ENERGY_LAYOUT(BOARD_WIDTH);

    cr.save();
    cr.translate(x, diagY);
    Charts.drawEnergyDiagram(cr, BOARD_WIDTH, layout.height, pal, {
        pvVal: Model.isFiniteNum(ev.pv) ? ev.pv : 0,
        consumedVal: Model.isFiniteNum(ev.consumed) ? ev.consumed : 0,
        batChgVal: Model.isFiniteNum(ev.batCharge) ? ev.batCharge : 0,
        batDisVal: Model.isFiniteNum(ev.batDischarge) ? ev.batDischarge : 0,
        gridExpVal: Model.isFiniteNum(ev.gridExport) ? ev.gridExport : 0,
        gridImpVal: Model.isFiniteNum(ev.gridImport) ? ev.gridImport : 0,
    });

    // Solar PV
    drawDiagramCard(
        cr,
        layout.solarRect.x,
        layout.solarRect.y,
        layout.solarRect.w,
        layout.solarRect.h,
        tintFill(themeMgr, pal, pal.solar),
        tintBorder(themeMgr, pal, pal.solar),
        [
            { text: 'SOLAR PV', fontFamily: pal.fontFamily, sizePx: 11, weight: 700, color: pal.solar },
            { text: Model.fmtEnergy(ev.pv), fontFamily: pal.fontFamily, sizePx: 15, weight: 700, tnum: true, color: pal.text },
            { text: `Direct: ${Model.fmtEnergy(ev.direct)}`, fontFamily: pal.fontFamily, sizePx: 11, weight: 400, color: pal.muted },
        ]
    );

    // Hub
    drawDiagramCard(
        cr,
        layout.hubRect.x,
        layout.hubRect.y,
        layout.hubRect.w,
        layout.hubRect.h,
        pal.bg,
        tintBorder(themeMgr, pal, pal.accent),
        [
            {
                text: Model.anyVal(snapshot, 'sg_device_type', nowSec) || 'Sungrow',
                fontFamily: pal.fontFamily,
                sizePx: 11,
                weight: 700,
                color: pal.accent,
                maxWidth: layout.hubRect.w - 8,
                ellipsize: Pango.EllipsizeMode.END,
            },
            { text: ev.selfSufficiencySub, fontFamily: pal.fontFamily, sizePx: 11, weight: 400, color: pal.muted },
        ]
    );

    // Home
    drawDiagramCard(
        cr,
        layout.homeRect.x,
        layout.homeRect.y,
        layout.homeRect.w,
        layout.homeRect.h,
        tintFill(themeMgr, pal, pal.house),
        tintBorder(themeMgr, pal, pal.house),
        [
            { text: 'HOME', fontFamily: pal.fontFamily, sizePx: 11, weight: 700, color: pal.house },
            { text: Model.fmtEnergy(ev.consumed), fontFamily: pal.fontFamily, sizePx: 15, weight: 700, tnum: true, color: pal.text },
            { text: `Direct PV: ${Model.fmtEnergy(ev.direct)}`, fontFamily: pal.fontFamily, sizePx: 11, weight: 400, color: pal.muted },
        ]
    );

    // Dual cards (Battery & Grid)
    const drawDualCard = (rect, title, borderCol, leftDir, leftVal, leftCol, rightDir, rightVal, rightCol, subText) => {
        fillStrokeRoundedRect(cr, rect.x, rect.y, rect.w, rect.h, 12, tintFill(themeMgr, pal, borderCol), tintBorder(themeMgr, pal, borderCol), 1);
        const titleOpts = { fontFamily: pal.fontFamily, sizePx: 11, weight: 700 };
        const dirOpts = { fontFamily: pal.fontFamily, sizePx: 11, weight: 700 };
        const valOpts = { fontFamily: pal.fontFamily, sizePx: 12, weight: 700, tnum: true };
        const subOpts = { fontFamily: pal.fontFamily, sizePx: 11, weight: 400 };

        const tH = measureText(cr, title, titleOpts).height;
        const dH = measureText(cr, leftDir, dirOpts).height;
        const vH = measureText(cr, leftVal, valOpts).height;
        const sH = measureText(cr, subText, subOpts).height;
        const midH = dH + vH;
        const totalH = tH + 4 + midH + 4 + sH;
        let cy = rect.y + (rect.h - totalH) / 2;

        drawText(cr, title, rect.x + rect.w / 2, cy, borderCol, { ...titleOpts, hAlign: 'center' });
        cy += tH + 4;

        const halfW = (rect.w - 16) / 2;
        const leftCx = rect.x + 8 + halfW / 2;
        const rightCx = rect.x + 8 + halfW + halfW / 2;
        drawText(cr, leftDir, leftCx, cy, leftCol, { ...dirOpts, hAlign: 'center' });
        drawText(cr, leftVal, leftCx, cy + dH, pal.text, { ...valOpts, hAlign: 'center', maxWidth: halfW });
        drawText(cr, rightDir, rightCx, cy, rightCol, { ...dirOpts, hAlign: 'center' });
        drawText(cr, rightVal, rightCx, cy + dH, pal.text, { ...valOpts, hAlign: 'center', maxWidth: halfW });
        cy += midH + 4;

        drawText(cr, subText, rect.x + rect.w / 2, cy, pal.muted, { ...subOpts, hAlign: 'center', maxWidth: rect.w - 16 });
    };

    drawDualCard(
        layout.batRect,
        'BATTERY',
        pal.batCharge,
        '↓ IN',
        Model.fmtEnergy(ev.batCharge),
        pal.batCharge,
        '↑ OUT',
        Model.fmtEnergy(ev.batDischarge),
        pal.batDischarge,
        `From PV: ${Model.fmtEnergy(ev.batChargePv)}`
    );

    const gridExp = Model.isFiniteNum(ev.gridExport) ? ev.gridExport : 0;
    const gridImp = Model.isFiniteNum(ev.gridImport) ? ev.gridImport : 0;
    const gridBorderCol = gridExp >= gridImp ? pal.gridExport : pal.gridImport;
    drawDualCard(
        layout.gridRect,
        'GRID',
        gridBorderCol,
        '↑ OUT',
        Model.fmtEnergy(ev.gridExport),
        pal.gridExport,
        '↓ IN',
        Model.fmtEnergy(ev.gridImport),
        pal.gridImport,
        `From PV: ${Model.fmtEnergy(ev.gridExportPv)}`
    );
    cr.restore();

    // 2-column split bars
    const splitY = diagY + layout.height + 10;
    const colW = (BOARD_WIDTH - 8) / 2;
    const splitTitleOpts = { fontFamily: pal.fontFamily, sizePx: 11, weight: 700 };
    const splitLegOpts = { fontFamily: pal.fontFamily, sizePx: 11, weight: 400 };
    const splitTitleH = measureText(cr, 'PV ALLOCATION', splitTitleOpts).height;
    const splitLegH = measureText(cr, 'Home 32%', splitLegOpts).height;
    const splitCardH = Math.ceil(16 + splitTitleH + 5 + 10 + 5 + splitLegH);

    const drawSplitCard = (cx, title, segs, legItems) => {
        fillStrokeRoundedRect(cr, cx, splitY, colW, splitCardH, 12, pal.cardBg, pal.border, 1);
        let sy = splitY + 8;
        drawText(cr, title, cx + 10, sy, pal.accent, splitTitleOpts);
        sy += splitTitleH + 5;

        cr.save();
        cr.translate(cx + 10, sy);
        Charts.drawSplitBar(cr, colW - 20, 10, pal, segs);
        cr.restore();
        sy += 10 + 5;

        let lx = cx + 10;
        for (const item of legItems) {
            fillStrokeRoundedRect(cr, lx, sy + (splitLegH - 7) / 2, 7, 7, 3.5, item.color, null, 0);
            lx += 7 + 4;
            const res = drawText(cr, item.text, lx, sy, pal.muted, splitLegOpts);
            lx += res.width + 10;
        }
    };

    drawSplitCard(
        x,
        'PV ALLOCATION',
        [
            { ratio: ev.pvSplit.a, color: pal.house },
            { ratio: ev.pvSplit.b, color: pal.batCharge },
            { ratio: ev.pvSplit.c, color: pal.gridExport },
        ],
        [
            { text: ev.pvSplit.aText, color: pal.house },
            { text: ev.pvSplit.bText, color: pal.batCharge },
            { text: ev.pvSplit.cText, color: pal.gridExport },
        ]
    );

    drawSplitCard(
        x + colW + 8,
        'HOME SUPPLY MIX',
        [
            { ratio: ev.homeSplit.a, color: pal.solar },
            { ratio: ev.homeSplit.b, color: pal.batDischarge },
            { ratio: ev.homeSplit.c, color: pal.gridImport },
        ],
        [
            { text: ev.homeSplit.aText, color: pal.solar },
            { text: ev.homeSplit.bText, color: pal.batDischarge },
            { text: ev.homeSplit.cText, color: pal.gridImport },
        ]
    );

    const stripY = splitY + splitCardH + 10;
    drawStripRow(cr, x, stripY, BOARD_WIDTH, [
        { label: 'Self-sufficiency', value: ev.selfSufficiencyPct },
        { label: 'Self-consumption', value: ev.selfConsumptionPct },
        { label: 'Net grid balance', value: ev.netGridText },
    ], pal);
}

function drawBattTabContent(cr, x, y, themeMgr, data) {
    const pal = themeMgr.getPalette();
    const { nowSec, snapshot } = data;
    const sbs = Model.detectModules(snapshot);

    const colW = (BOARD_WIDTH - 8) / 2;
    const hdrOpts = { fontFamily: pal.fontFamily, sizePx: 13, weight: 700 };
    const socOpts = { fontFamily: pal.fontFamily, sizePx: 13, weight: 700, tnum: true };
    const lblOpts = { fontFamily: pal.fontFamily, sizePx: 12, weight: 400 };
    const valOpts = { fontFamily: pal.fontFamily, sizePx: 12, weight: 400, tnum: true };

    const hdrH = measureText(cr, 'Battery 1', hdrOpts).height;
    const kvH = measureText(cr, 'Voltage', lblOpts).height;
    const cardH = Math.ceil(16 + hdrH + 6 + 8 + 6 + 4 * kvH + 3 * 6);

    for (let idx = 0; idx < sbs.length; idx++) {
        const u = sbs[idx];
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const cx = x + col * (colW + 8);
        const cy = y + row * (cardH + 8);

        fillStrokeRoundedRect(cr, cx, cy, colW, cardH, 12, pal.cardBg, pal.border, 1);

        const pfx = `sbs_${u}_`;
        const soc = Model.anyVal(snapshot, `${pfx}soc`, nowSec);
        const volt = Model.anyVal(snapshot, `${pfx}voltage`, nowSec);
        const curr = Model.anyVal(snapshot, `${pfx}current`, nowSec);
        const temp = Model.anyVal(snapshot, `${pfx}temperature`, nowSec);
        const soh = Model.anyVal(snapshot, `${pfx}soh`, nowSec);

        let curY = cy + 8;
        drawText(cr, `Battery ${idx + 1}`, cx + 10, curY, pal.accent, hdrOpts);
        drawText(cr, soc !== null ? `${Model.fmtNum(soc, 1)}%` : '—', cx + colW - 10, curY, pal.text, {
            ...socOpts,
            hAlign: 'right',
        });
        curY += hdrH + 6;

        cr.save();
        cr.translate(cx + 10, curY);
        Charts.drawProgressBar(cr, colW - 20, 8, rgbaCss(themeMgr, pal.muted, 0.35), pal.batCharge, soc !== null ? soc / 100 : 0);
        cr.restore();
        curY += 8 + 6;

        const kvItems = [
            ['Voltage', volt !== null ? `${Model.fmtNum(volt, 1)} V` : '—'],
            ['Current', curr !== null ? `${Model.fmtNum(curr, 1)} A` : '—'],
            ['Temperature', temp !== null ? `${Model.fmtNum(temp, 1)} °C` : '—'],
            ['Health (SoH)', soh !== null ? `${Model.fmtNum(soh, 0)}%` : '—'],
        ];
        for (const [k, v] of kvItems) {
            drawText(cr, k, cx + 10, curY, pal.muted, lblOpts);
            drawText(cr, v, cx + colW - 10, curY, pal.text, { ...valOpts, hAlign: 'right' });
            curY += kvH + 6;
        }
    }
}

function drawOverviewTabContent(cr, x, y, tabId, themeMgr, data) {
    const pal = themeMgr.getPalette();
    const { nowSec, snapshot } = data;
    const spec = Model.OVERVIEW_SPECS[tabId];

    const hOpts = { fontFamily: pal.fontFamily, sizePx: 11, weight: 700 };
    const pOpts = { fontFamily: pal.fontFamily, sizePx: 22, weight: 700, tnum: true };
    const cOpts = { fontFamily: pal.fontFamily, sizePx: 12, weight: 400 };
    const hH = measureText(cr, spec.heading, hOpts).height;
    const pH = measureText(cr, '0', pOpts).height;
    const cH = measureText(cr, spec.caption, cOpts).height;
    const heroH = Math.ceil(20 + hH + 2 + pH + 2 + cH);

    fillStrokeRoundedRect(
        cr,
        x,
        y,
        BOARD_WIDTH,
        heroH,
        12,
        tintFill(themeMgr, pal, pal.accent),
        tintBorder(themeMgr, pal, pal.accent),
        1
    );
    let hy = y + 10;
    drawText(cr, spec.heading, x + 12, hy, pal.accent, hOpts);
    hy += hH + 2;
    drawText(cr, Model.fmtValue(spec.primary, Model.anyVal(snapshot, spec.primary, nowSec)), x + 12, hy, pal.text, pOpts);
    hy += pH + 2;
    drawText(cr, spec.caption, x + 12, hy, pal.muted, cOpts);

    const cardsY = y + heroH + 8;
    const colW = (BOARD_WIDTH - 8) / 2;
    const dtOpts = { fontFamily: pal.fontFamily, sizePx: 13, weight: 700 };
    const lblOpts = { fontFamily: pal.fontFamily, sizePx: 12, weight: 400 };
    const valOpts = { fontFamily: pal.fontFamily, sizePx: 12, weight: 700, tnum: true };
    const dtH = measureText(cr, 'Ag', dtOpts).height;
    const kvH = measureText(cr, 'Ag', lblOpts).height;
    const detailH = Math.ceil(20 + dtH + 5 + 3 * kvH + 2 * 5);

    for (let i = 0; i < spec.cards.length; i++) {
        const dc = spec.cards[i];
        const cx = x + i * (colW + 8);
        fillStrokeRoundedRect(cr, cx, cardsY, colW, detailH, 12, pal.cardBg, pal.border, 1);

        let cy = cardsY + 10;
        drawText(cr, dc.title, cx + 12, cy, pal.fg, dtOpts);
        cy += dtH + 5;

        for (const f of dc.fields) {
            drawText(cr, f.label, cx + 12, cy, pal.muted, lblOpts);
            drawText(
                cr,
                Model.fmtValue(f.key, Model.anyVal(snapshot, f.key, nowSec)),
                cx + colW - 12,
                cy,
                pal.text,
                { ...valOpts, hAlign: 'right' }
            );
            cy += kvH + 5;
        }
    }
}

function drawSettingsTabContent(cr, x, y, themeMgr, data) {
    const pal = themeMgr.getPalette();
    const { nowSec, snapshot, configEnv } = data;
    const cfg = Model.parseConfigEnv(configEnv);

    // Card 1: Connection & polling
    const headOpts = { fontFamily: pal.fontFamily, sizePx: 13, weight: 700 };
    const lblOpts = { fontFamily: pal.fontFamily, sizePx: 12, weight: 400 };
    const headH = measureText(cr, 'Connection & polling', headOpts).height;
    const entryTextH = measureText(cr, '192.0.2.10', lblOpts).height;
    const entryH = Math.max(Math.ceil(entryTextH) + 10, 26);
    const fastH = Math.max(20, measureText(cr, 'Fast polling while open (500 ms)', lblOpts).height);
    const connCardH = Math.ceil(16 + headH + 6 + entryH + 6 + fastH);

    fillStrokeRoundedRect(cr, x, y, BOARD_WIDTH, connCardH, 12, pal.cardBg, pal.border, 1);
    let cy = y + 8;
    drawText(cr, 'Connection & polling', x + 10, cy, pal.fg, headOpts);
    cy += headH + 6;

    // Row: IP [entry] Port [64] ID [52] [Save 72]
    const innerW = BOARD_WIDTH - 20;
    const ipLblW = measureText(cr, 'IP', lblOpts).width;
    const portLblW = measureText(cr, 'Port', lblOpts).width;
    const idLblW = measureText(cr, 'ID', lblOpts).width;
    const portEntryW = 64;
    const unitEntryW = 52;
    const saveBtnW = 72;
    const gaps = 6 * 6;
    const ipEntryW = innerW - (ipLblW + portLblW + idLblW + portEntryW + unitEntryW + saveBtnW + gaps);

    let rx = x + 10;
    drawText(cr, 'IP', rx, cy + entryH / 2, pal.muted, { ...lblOpts, vAlign: 'middle' });
    rx += ipLblW + 6;
    fillStrokeRoundedRect(cr, rx, cy, ipEntryW, entryH, 8, pal.inputBg, pal.border, 1);
    drawText(cr, cfg.host || '192.168.1.100', rx + 8, cy + entryH / 2, cfg.host ? pal.text : pal.muted, {
        ...lblOpts,
        vAlign: 'middle',
        maxWidth: ipEntryW - 16,
    });
    rx += ipEntryW + 6;

    drawText(cr, 'Port', rx, cy + entryH / 2, pal.muted, { ...lblOpts, vAlign: 'middle' });
    rx += portLblW + 6;
    fillStrokeRoundedRect(cr, rx, cy, portEntryW, entryH, 8, pal.inputBg, pal.border, 1);
    drawText(cr, cfg.port || '502', rx + 8, cy + entryH / 2, pal.text, { ...lblOpts, vAlign: 'middle' });
    rx += portEntryW + 6;

    drawText(cr, 'ID', rx, cy + entryH / 2, pal.muted, { ...lblOpts, vAlign: 'middle' });
    rx += idLblW + 6;
    fillStrokeRoundedRect(cr, rx, cy, unitEntryW, entryH, 8, pal.inputBg, pal.border, 1);
    drawText(cr, cfg.hasUnitId ? cfg.unitId : 'Auto', rx + 8, cy + entryH / 2, cfg.hasUnitId ? pal.text : pal.muted, {
        ...lblOpts,
        vAlign: 'middle',
    });
    rx += unitEntryW + 6;

    fillStrokeRoundedRect(cr, rx, cy, saveBtnW, entryH, 8, pal.elevatedBg, pal.border, 1);
    drawText(cr, 'Save', rx + saveBtnW / 2, cy + entryH / 2, pal.fg, {
        fontFamily: pal.fontFamily,
        sizePx: 12,
        weight: 600,
        hAlign: 'center',
        vAlign: 'middle',
    });

    cy += entryH + 6;
    drawText(cr, 'Fast polling while open (500 ms)', x + 10, cy + fastH / 2, pal.fg, { ...lblOpts, vAlign: 'middle' });
    drawToggleSwitch(cr, x + BOARD_WIDTH - 10 - 38, cy + (fastH - 20) / 2, cfg.fastPolling, pal);

    // Card 2: Notifications
    const notifY = y + connCardH + 8;
    const notifSpecs = [
        { key: 'notifyFault', label: 'Inverter fault or derating', desc: 'Fault, stop, or derating' },
        { key: 'notifyOffGrid', label: 'Off-grid / blackout transition', desc: 'Grid loss and restore' },
        { key: 'notifyLowBattery', label: 'Low battery alert', desc: 'At reserve threshold' },
    ];
    const nRowH = Math.max(20, measureText(cr, 'Inverter', lblOpts).height);
    const notifCardH = Math.ceil(16 + headH + 5 + 3 * nRowH + 2 * 5);

    fillStrokeRoundedRect(cr, x, notifY, BOARD_WIDTH, notifCardH, 12, pal.cardBg, pal.border, 1);
    let ny = notifY + 8;
    drawText(cr, 'Notifications', x + 10, ny, pal.fg, headOpts);
    ny += headH + 5;

    const descOpts = { fontFamily: pal.fontFamily, sizePx: 11, weight: 400 };
    for (const ns of notifSpecs) {
        const res = drawText(cr, ns.label, x + 10, ny + nRowH / 2, pal.fg, { ...lblOpts, vAlign: 'middle' });
        drawText(cr, `· ${ns.desc}`, x + 10 + res.width + 6, ny + nRowH / 2, pal.muted, {
            ...descOpts,
            vAlign: 'middle',
        });
        drawToggleSwitch(cr, x + BOARD_WIDTH - 10 - 38, ny + (nRowH - 20) / 2, cfg[ns.key], pal);
        ny += nRowH + 5;
    }

    // Bottom 2-column read-only cards
    const roY = notifY + notifCardH + 8;
    const colW = (BOARD_WIDTH - 8) / 2;
    const roLblOpts = { fontFamily: pal.fontFamily, sizePx: 11, weight: 400 };
    const roValOpts = { fontFamily: pal.fontFamily, sizePx: 11, weight: 700 };
    const roRowH = measureText(cr, 'Model', roLblOpts).height;
    const roCardH = Math.ceil(16 + headH + 4 + 5 * roRowH + 4 * 4);

    const drawRoCard = (cx, title, rows) => {
        fillStrokeRoundedRect(cr, cx, roY, colW, roCardH, 12, pal.cardBg, pal.border, 1);
        let ry = roY + 8;
        drawText(cr, title, cx + 10, ry, pal.fg, headOpts);
        ry += headH + 4;
        for (const [lbl, val] of rows) {
            const lblRes = drawText(cr, lbl, cx + 10, ry, pal.muted, roLblOpts);
            const availValW = colW - 20 - lblRes.width - 8;
            drawText(cr, val, cx + colW - 10, ry, pal.text, {
                ...roValOpts,
                hAlign: 'right',
                maxWidth: availValW,
                ellipsize: Pango.EllipsizeMode.MIDDLE,
            });
            ry += roRowH + 4;
        }
    };

    drawRoCard(x, 'Inverter', [
        ['Model', Model.fmtValue('sg_device_type', Model.anyVal(snapshot, 'sg_device_type', nowSec))],
        ['State', Model.fmtValue('sg_inverter_state', Model.anyVal(snapshot, 'sg_inverter_state', nowSec))],
        [
            'Temp / Rated',
            `${Model.fmtValue('sg_inverter_temperature', Model.anyVal(snapshot, 'sg_inverter_temperature', nowSec))} · ${Model.fmtValue('sg_inverter_rated_output', Model.anyVal(snapshot, 'sg_inverter_rated_output', nowSec))}`,
        ],
        ['Inverter FW', Model.fmtValue('sg_inverter_firmware_version', Model.anyVal(snapshot, 'sg_inverter_firmware_version', nowSec))],
        ['Comm FW', Model.fmtValue('sg_communication_module_firmware_version', Model.anyVal(snapshot, 'sg_communication_module_firmware_version', nowSec))],
    ]);

    drawRoCard(x + colW + 8, 'EMS · Read-only', [
        ['Mode', Model.fmtValue('sg_ems_mode_selection_raw', Model.anyVal(snapshot, 'sg_ems_mode_selection_raw', nowSec))],
        [
            'SoC window',
            `${Model.fmtValue('uid_sg_battery_min_soc', Model.anyVal(snapshot, 'uid_sg_battery_min_soc', nowSec))} – ${Model.fmtValue('uid_sg_battery_max_soc', Model.anyVal(snapshot, 'uid_sg_battery_max_soc', nowSec))}`,
        ],
        ['Backup reserve', Model.fmtValue('sg_battery_reserved_soc_for_backup', Model.anyVal(snapshot, 'sg_battery_reserved_soc_for_backup', nowSec))],
        [
            'Max chg / dis',
            `${Model.fmtValue('sg_battery_max_charge_power', Model.anyVal(snapshot, 'sg_battery_max_charge_power', nowSec))} / ${Model.fmtValue('sg_battery_max_discharge_power', Model.anyVal(snapshot, 'sg_battery_max_discharge_power', nowSec))}`,
        ],
        ['Export limit', Model.fmtValue('sg_export_power_limit', Model.anyVal(snapshot, 'sg_export_power_limit', nowSec))],
    ]);
}

// ---------------------------------------------------------------------------
// Full Popover Chrome + Tab Dispatcher
// ---------------------------------------------------------------------------

function measurePopoverHeight(cr, tabId, themeMgr, data) {
    const pal = themeMgr.getPalette();
    const titleH = measureText(cr, 'Sungrow Desk', { fontFamily: pal.fontFamily, sizePx: 15, weight: 700 }).height;
    const subH = measureText(cr, 'v1.1 · Updated · 2s ago', { fontFamily: pal.fontFamily, sizePx: 12 }).height;
    const headerH = Math.ceil(titleH + 2 + subH);
    const tabBtnH = Math.ceil(measureText(cr, 'Flows', { fontFamily: pal.fontFamily, sizePx: 12, weight: 700 }).height) + 10;
    const contentH = measureTabHeight(cr, tabId, themeMgr, data);

    return POPOVER_PAD_Y * 2 + headerH + POPOVER_SPACING + tabBtnH + POPOVER_SPACING + 1 + POPOVER_SPACING + contentH;
}

function drawPopover(cr, x, y, tabId, themeMgr, data, opts = {}) {
    const pal = themeMgr.getPalette();
    const { nowSec, snapshot } = data;
    const totalH = measurePopoverHeight(cr, tabId, themeMgr, data);

    drawDropShadow(cr, x, y, POPOVER_W, totalH, 12, pal.isDark);

    // Optional GNOME Shell top pointer triangle
    if (opts.pointerX !== undefined && opts.pointerX !== null) {
        const px = opts.pointerX;
        const tipY = y - 8;
        cr.save();
        cr.moveTo(px - 10, y + 1);
        cr.lineTo(px, tipY);
        cr.lineTo(px + 10, y + 1);
        cr.closePath();
        setColor(cr, pal.bg);
        cr.fillPreserve();
        setColor(cr, pal.border);
        cr.setLineWidth(1);
        cr.stroke();
        cr.restore();
    }

    fillStrokeRoundedRect(cr, x, y, POPOVER_W, totalH, 12, pal.bg, pal.border, 1);

    // Cover pointer base border seamlessly
    if (opts.pointerX !== undefined && opts.pointerX !== null) {
        cr.save();
        setColor(cr, pal.bg);
        cr.rectangle(opts.pointerX - 9, y, 18, 3);
        cr.fill();
        cr.restore();
    }

    const innerX = x + POPOVER_PAD_X;
    let curY = y + POPOVER_PAD_Y;

    // Header
    const titleOpts = { fontFamily: pal.fontFamily, sizePx: 15, weight: 700 };
    const subOpts = { fontFamily: pal.fontFamily, sizePx: 12, weight: 400 };
    const titleRes = drawText(cr, 'Sungrow Desk', innerX, curY, pal.accent, titleOpts);

    const statusInfo = Model.overallStatus(snapshot, nowSec);
    const statusText = Model.formatUpdatedStatus(statusInfo, snapshot, nowSec);
    const verText = `v${Model.VERSION} · `;
    const subY = curY + titleRes.height + 2;
    const verRes = drawText(cr, verText, innerX, subY, pal.muted, subOpts);
    drawText(cr, statusText, innerX + verRes.width, subY, statusInfo.ok ? pal.muted : pal.urgent, subOpts);

    const headerH = Math.ceil(titleRes.height + 2 + verRes.height);

    // Refresh button (↻)
    const refOpts = { fontFamily: pal.fontFamily, sizePx: 14, weight: 600 };
    const refM = measureText(cr, '↻', refOpts);
    const refW = Math.ceil(refM.width) + 20;
    const refH = Math.ceil(refM.height) + 8;
    const refX = innerX + BOARD_WIDTH - refW;
    const refY = curY + (headerH - refH) / 2;
    fillStrokeRoundedRect(cr, refX, refY, refW, refH, 8, pal.elevatedBg, pal.border, 1);
    drawText(cr, '↻', refX + refW / 2, refY + refH / 2, pal.fg, { ...refOpts, hAlign: 'center', vAlign: 'middle' });

    curY += headerH + POPOVER_SPACING;

    // 8-tab bar
    const tabs = Model.visibleTabs(snapshot);
    let tx = innerX;
    let tabBarH = 0;
    for (const t of tabs) {
        const active = t.id === tabId;
        const btnOpts = { fontFamily: pal.fontFamily, sizePx: 12, weight: active ? 700 : 500 };
        const bm = measureText(cr, t.label, btnOpts);
        const bw = Math.ceil(bm.width) + 20;
        const bh = Math.ceil(bm.height) + 10;
        tabBarH = Math.max(tabBarH, bh);
        if (active) {
            fillStrokeRoundedRect(cr, tx, curY, bw, bh, 8, pal.accent, null, 0);
        }
        drawText(cr, t.label, tx + bw / 2, curY + bh / 2, active ? pal.accentFg : pal.fg, {
            ...btnOpts,
            hAlign: 'center',
            vAlign: 'middle',
        });
        tx += bw + 3;
    }

    curY += tabBarH + POPOVER_SPACING;

    // Divider
    cr.save();
    setColor(cr, pal.divider);
    cr.rectangle(innerX, curY, BOARD_WIDTH, 1);
    cr.fill();
    cr.restore();
    curY += 1 + POPOVER_SPACING;

    // Active tab body
    switch (tabId) {
    case 'flows':
        drawFlowsTabContent(cr, innerX, curY, themeMgr, data);
        break;
    case 'history':
        drawHistoryTabContent(cr, innerX, curY, themeMgr, data);
        break;
    case 'energy':
        drawEnergyTabContent(cr, innerX, curY, themeMgr, data);
        break;
    case 'batt':
        drawBattTabContent(cr, innerX, curY, themeMgr, data);
        break;
    case 'prod':
    case 'bank':
    case 'grid':
        drawOverviewTabContent(cr, innerX, curY, tabId, themeMgr, data);
        break;
    case 'settings':
        drawSettingsTabContent(cr, innerX, curY, themeMgr, data);
        break;
    }

    return totalH;
}

// ---------------------------------------------------------------------------
// GNOME Top Bar & Libadwaita Preferences Window Renderers
// ---------------------------------------------------------------------------

function drawGnomeTopBar(cr, width, data, clockX = null) {
    const barH = 32;
    const { snapshot, nowSec } = data;
    const barText = Model.formatBar(snapshot, nowSec);

    // Top bar background
    cr.save();
    setColor(cr, '#131313');
    cr.rectangle(0, 0, width, barH);
    cr.fill();
    setColor(cr, 'rgba(255, 255, 255, 0.08)');
    cr.rectangle(0, barH - 1, width, 1);
    cr.fill();
    cr.restore();

    // Left: Ubuntu Activities / workspace pill
    fillStrokeRoundedRect(cr, 14, 13, 22, 6, 3, '#f7f7f7', null, 0);
    fillStrokeRoundedRect(cr, 42, 13, 6, 6, 3, 'rgba(247, 247, 247, 0.40)', null, 0);

    // Date & time
    drawText(cr, 'Wed Dec 9   14:30', clockX !== null ? clockX : width / 2, barH / 2, '#f7f7f7', {
        fontFamily: 'Ubuntu Sans',
        sizePx: 13,
        weight: 500,
        hAlign: 'center',
        vAlign: 'middle',
    });

    // Right: System tray icons (network, speaker, power)
    const trayX = width - 76;
    const trayY = barH / 2;
    cr.save();
    setColor(cr, '#f7f7f7', 0.90);
    cr.setLineWidth(1.4);
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.setLineJoin(Cairo.LineJoin.ROUND);

    // Wi-Fi arcs
    const wx = trayX + 8;
    const wy = trayY + 4;
    cr.arc(wx, wy, 1.3, 0, Math.PI * 2);
    cr.fill();
    cr.newPath();
    cr.arc(wx, wy, 4.5, -Math.PI * 0.78, -Math.PI * 0.22);
    cr.stroke();
    cr.newPath();
    cr.arc(wx, wy, 8.2, -Math.PI * 0.78, -Math.PI * 0.22);
    cr.stroke();

    // Volume speaker + wave
    const sx = trayX + 27;
    cr.moveTo(sx, trayY - 2);
    cr.lineTo(sx + 3, trayY - 2);
    cr.lineTo(sx + 6.5, trayY - 5);
    cr.lineTo(sx + 6.5, trayY + 5);
    cr.lineTo(sx + 3, trayY + 2);
    cr.lineTo(sx, trayY + 2);
    cr.closePath();
    cr.fill();
    cr.newPath();
    cr.arc(sx + 7.5, trayY, 3.2, -Math.PI * 0.35, Math.PI * 0.35);
    cr.stroke();

    // Power icon
    const pwx = trayX + 52;
    cr.newPath();
    cr.arc(pwx, trayY + 0.5, 5.2, -Math.PI * 0.28, Math.PI * 1.28);
    cr.stroke();
    cr.moveTo(pwx, trayY - 5.5);
    cr.lineTo(pwx, trayY + 0.5);
    cr.stroke();
    cr.restore();

    // Active Sungrow Desk indicator pill
    const barOpts = { fontFamily: 'Ubuntu Sans', sizePx: 13, weight: 500, tnum: true };
    const textW = measureText(cr, barText, barOpts).width;
    const pillW = Math.ceil(textW) + 24;
    const pillH = 24;
    const pillX = trayX - 10 - pillW;
    const pillY = (barH - pillH) / 2;

    fillStrokeRoundedRect(cr, pillX, pillY, pillW, pillH, 12, 'rgba(255, 255, 255, 0.14)', 'rgba(255, 255, 255, 0.10)', 1);
    drawText(cr, barText, pillX + pillW / 2, barH / 2, '#ffffff', {
        ...barOpts,
        hAlign: 'center',
        vAlign: 'middle',
    });

    return { barH, pillCenterX: pillX + pillW / 2 };
}

function drawLibadwaitaPrefsWindow(cr, x, y, width, data) {
    const cfg = Model.parseConfigEnv(data.configEnv);
    const adw = {
        winBg: '#242424',
        headerBg: '#303030',
        rowBg: '#363636',
        border: 'rgba(255, 255, 255, 0.10)',
        divider: 'rgba(255, 255, 255, 0.08)',
        fg: '#ffffff',
        muted: '#9a9996',
        accent: '#e95420',
        btnBg: 'rgba(255, 255, 255, 0.10)',
        fontFamily: 'Ubuntu Sans',
    };

    const headerH = 44;
    const padX = 26;
    const padY = 16;
    const listW = width - padX * 2;
    const rowTitleOpts = { fontFamily: adw.fontFamily, sizePx: 13, weight: 400 };
    const rowSubOpts = { fontFamily: adw.fontFamily, sizePx: 11, weight: 400 };
    const groupTitleOpts = { fontFamily: adw.fontFamily, sizePx: 14, weight: 700 };
    const groupDescOpts = { fontFamily: adw.fontFamily, sizePx: 11, weight: 400 };

    const g1TitleH = measureText(cr, 'Connection & polling', groupTitleOpts).height;
    const g1DescH = measureText(cr, 'Local read-only', groupDescOpts).height;
    const g2TitleH = measureText(cr, 'Notifications', groupTitleOpts).height;

    const connRows = [
        { type: 'entry', title: 'Inverter IP / Host', value: cfg.host },
        { type: 'spin', title: 'Modbus TCP Port', value: cfg.port || '502' },
        { type: 'spin', title: 'Inverter Unit ID', subtitle: 'Modbus slave ID (0 = auto-detect)', value: cfg.hasUnitId ? cfg.unitId : '0' },
        { type: 'entry', title: 'SBS050 Battery Unit IDs', value: cfg.sbsUnits },
        { type: 'action', title: 'Save connection settings', btnLabel: 'Save' },
        { type: 'switch', title: 'Fast polling while open (500 ms)', subtitle: 'Poll visible tab registers every 500 ms while the panel is open', active: cfg.fastPolling },
    ];

    const notifRows = [
        { type: 'switch', title: 'Inverter fault or derating', subtitle: 'Fault, stop, or derating', active: cfg.notifyFault },
        { type: 'switch', title: 'Off-grid / blackout transition', subtitle: 'Grid loss and restore', active: cfg.notifyOffGrid },
        { type: 'switch', title: 'Low battery alert', subtitle: 'At reserve threshold', active: cfg.notifyLowBattery },
    ];

    const rowHeight = r => (r.subtitle || r.type === 'entry' ? 48 : 42);
    const list1H = connRows.reduce((s, r) => s + rowHeight(r), 0);
    const list2H = notifRows.reduce((s, r) => s + rowHeight(r), 0);

    const totalH =
        headerH +
        padY +
        g1TitleH + 2 + g1DescH + 8 + list1H +
        16 +
        g2TitleH + 8 + list2H +
        padY;

    drawDropShadow(cr, x, y, width, totalH, 14, true);

    // Outer window clip
    cr.save();
    roundedRectPath(cr, x, y, width, totalH, 14);
    cr.clip();

    // Window bg
    setColor(cr, adw.winBg);
    cr.rectangle(x, y, width, totalH);
    cr.fill();

    // Headerbar
    setColor(cr, adw.headerBg);
    cr.rectangle(x, y, width, headerH);
    cr.fill();
    setColor(cr, adw.divider);
    cr.rectangle(x, y + headerH - 1, width, 1);
    cr.fill();

    drawText(cr, 'Sungrow Desk', x + width / 2, y + headerH / 2, adw.fg, {
        fontFamily: adw.fontFamily,
        sizePx: 14,
        weight: 700,
        hAlign: 'center',
        vAlign: 'middle',
    });

    // Window close button
    const closeCx = x + width - 22;
    const closeCy = y + headerH / 2;
    fillStrokeRoundedRect(cr, closeCx - 12, closeCy - 12, 24, 24, 12, 'rgba(255, 255, 255, 0.08)', null, 0);
    cr.save();
    setColor(cr, adw.fg, 0.85);
    cr.setLineWidth(1.5);
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.moveTo(closeCx - 4, closeCy - 4);
    cr.lineTo(closeCx + 4, closeCy + 4);
    cr.moveTo(closeCx + 4, closeCy - 4);
    cr.lineTo(closeCx - 4, closeCy + 4);
    cr.stroke();
    cr.restore();

    let curY = y + headerH + padY;
    const lx = x + padX;

    // Group 1 header
    drawText(cr, 'Connection & polling', lx, curY, adw.fg, groupTitleOpts);
    curY += g1TitleH + 2;
    drawText(cr, 'Local read-only Modbus TCP connection to Sungrow WiNet-S / LAN port', lx, curY, adw.muted, groupDescOpts);
    curY += g1DescH + 8;

    const drawBoxedList = (startY, rows, listH) => {
        fillStrokeRoundedRect(cr, lx, startY, listW, listH, 12, adw.rowBg, adw.border, 1);
        let ry = startY;
        for (let i = 0; i < rows.length; i++) {
            const r = rows[i];
            const rh = rowHeight(r);
            if (i > 0) {
                cr.save();
                setColor(cr, adw.divider);
                cr.rectangle(lx + 1, ry, listW - 2, 1);
                cr.fill();
                cr.restore();
            }

            if (r.type === 'entry') {
                const subM = measureText(cr, r.title, rowSubOpts);
                const valM = measureText(cr, r.value, rowTitleOpts);
                const th = subM.height + 2 + valM.height;
                const ty = ry + (rh - th) / 2;
                drawText(cr, r.title, lx + 14, ty, adw.muted, rowSubOpts);
                drawText(cr, r.value, lx + 14, ty + subM.height + 2, adw.fg, { ...rowTitleOpts, tnum: true });
            } else {
                if (r.subtitle) {
                    const tM = measureText(cr, r.title, rowTitleOpts);
                    const sM = measureText(cr, r.subtitle, rowSubOpts);
                    const th = tM.height + 1 + sM.height;
                    const ty = ry + (rh - th) / 2;
                    drawText(cr, r.title, lx + 14, ty, adw.fg, rowTitleOpts);
                    drawText(cr, r.subtitle, lx + 14, ty + tM.height + 1, adw.muted, {
                        ...rowSubOpts,
                        maxWidth: listW - 110,
                    });
                } else {
                    drawText(cr, r.title, lx + 14, ry + rh / 2, adw.fg, { ...rowTitleOpts, vAlign: 'middle' });
                }

                if (r.type === 'spin') {
                    // Numeric value + '-' and '+' stepper buttons
                    const btnW = 28;
                    const btnH = 26;
                    const plusX = lx + listW - 12 - btnW;
                    const minusX = plusX - 1 - btnW;
                    const by = ry + (rh - btnH) / 2;

                    fillStrokeRoundedRect(cr, minusX, by, btnW * 2 + 1, btnH, 6, adw.btnBg, adw.border, 1);
                    cr.save();
                    setColor(cr, adw.divider);
                    cr.rectangle(minusX + btnW, by + 4, 1, btnH - 8);
                    cr.fill();
                    cr.restore();

                    drawText(cr, '−', minusX + btnW / 2, by + btnH / 2, adw.fg, {
                        fontFamily: adw.fontFamily,
                        sizePx: 14,
                        weight: 600,
                        hAlign: 'center',
                        vAlign: 'middle',
                    });
                    drawText(cr, '+', plusX + btnW / 2, by + btnH / 2, adw.fg, {
                        fontFamily: adw.fontFamily,
                        sizePx: 14,
                        weight: 600,
                        hAlign: 'center',
                        vAlign: 'middle',
                    });
                    drawText(cr, r.value, minusX - 12, ry + rh / 2, adw.fg, {
                        ...rowTitleOpts,
                        tnum: true,
                        hAlign: 'right',
                        vAlign: 'middle',
                    });
                } else if (r.type === 'action') {
                    const bw = 66;
                    const bh = 28;
                    const bx = lx + listW - 12 - bw;
                    const by = ry + (rh - bh) / 2;
                    fillStrokeRoundedRect(cr, bx, by, bw, bh, 7, adw.accent, null, 0);
                    drawText(cr, r.btnLabel, bx + bw / 2, by + bh / 2, '#ffffff', {
                        fontFamily: adw.fontFamily,
                        sizePx: 12,
                        weight: 700,
                        hAlign: 'center',
                        vAlign: 'middle',
                    });
                } else if (r.type === 'switch') {
                    const swW = 42;
                    const swH = 24;
                    const sx = lx + listW - 12 - swW;
                    const sy = ry + (rh - swH) / 2;
                    fillStrokeRoundedRect(cr, sx, sy, swW, swH, 12, r.active ? adw.accent : 'rgba(255,255,255,0.18)', null, 0);
                    const knobX = r.active ? sx + swW - 3 - 18 : sx + 3;
                    fillStrokeRoundedRect(cr, knobX, sy + 3, 18, 18, 9, '#ffffff', null, 0);
                }
            }
            ry += rh;
        }
    };

    drawBoxedList(curY, connRows, list1H);
    curY += list1H + 16;

    drawText(cr, 'Notifications', lx, curY, adw.fg, groupTitleOpts);
    curY += g2TitleH + 8;
    drawBoxedList(curY, notifRows, list2H);

    cr.restore();

    // Crisp outer window border
    fillStrokeRoundedRect(cr, x, y, width, totalH, 14, null, 'rgba(255, 255, 255, 0.14)', 1);

    return totalH;
}

// ---------------------------------------------------------------------------
// Surface Creation & Export
// ---------------------------------------------------------------------------

function createRetinaSurface(logicalW, logicalH) {
    const surf = new Cairo.ImageSurface(Cairo.Format.ARGB32, logicalW * SCALE, logicalH * SCALE);
    const cr = new Cairo.Context(surf);
    cr.scale(SCALE, SCALE);
    cr.setAntialias(Cairo.Antialias.BEST);
    return { surf, cr };
}

function savePng(surf, outPath) {
    const dir = GLib.path_get_dirname(outPath);
    GLib.mkdir_with_parents(dir, 0o755);
    surf.flush();
    surf.writeToPNG(outPath);
    const file = Gio.File.new_for_path(outPath);
    const info = file.query_info('standard::size', Gio.FileQueryInfoFlags.NONE, null);
    const bytes = info.get_size();
    print(`Wrote ${outPath} (${surf.getWidth()}x${surf.getHeight()}, ${(bytes / 1024).toFixed(1)} KiB)`);
}

function drawCaption(cr, x, y, text) {
    drawText(cr, text, x, y, 'rgba(247, 247, 247, 0.68)', {
        fontFamily: 'Ubuntu Sans',
        sizePx: 12,
        weight: 600,
    });
}

// ---------------------------------------------------------------------------
// Main Render Pipeline
// ---------------------------------------------------------------------------

function main() {
    const outDir = '/home/izee/Projects/SungrowDesk/docs/images';
    const data = buildSyntheticData();

    const darkTheme = new GtkThemeManager({
        disableLiveWatch: true,
        watchFile: false,
        userCssText: '',
        themeCssText: '',
        overrides: {
            'gtk-theme': 'Yaru-dark',
            'color-scheme': 'prefer-dark',
            'accent-color': 'orange',
            'font-name': 'Ubuntu Sans 11',
            'monospace-font-name': 'Ubuntu Sans Mono 11',
        },
    });

    const lightTheme = new GtkThemeManager({
        disableLiveWatch: true,
        watchFile: false,
        userCssText: '',
        themeCssText: '',
        overrides: {
            'gtk-theme': 'Yaru',
            'color-scheme': 'prefer-light',
            'accent-color': 'orange',
            'font-name': 'Ubuntu Sans 11',
            'monospace-font-name': 'Ubuntu Sans Mono 11',
        },
    });

    // 1. docs/images/hero-flows-topbar.png (740x630 logical -> 1480x1260 @2x)
    {
        const W = 740;
        const H = 630;
        const { surf, cr } = createRetinaSurface(W, H);
        drawStudioBackdrop(cr, W, H);
        const { barH, pillCenterX } = drawGnomeTopBar(cr, W, data, 170);
        const popX = (W - POPOVER_W) / 2; // 60px balanced margins
        const popY = barH + 14;
        drawPopover(cr, popX, popY, 'flows', darkTheme, data, { pointerX: pillCenterX });
        savePng(surf, `${outDir}/hero-flows-topbar.png`);
        cr.$dispose();
    }

    // 2. docs/images/history-and-energy.png (~1300x610 logical -> 2600x1220 @2x)
    {
        const W = 1300;
        const gap = 24;
        const marginX = (W - POPOVER_W * 2 - gap) / 2; // 18px
        const probe = createRetinaSurface(10, 10);
        const histH = measurePopoverHeight(probe.cr, 'history', darkTheme, data);
        const enerH = measurePopoverHeight(probe.cr, 'energy', darkTheme, data);
        probe.cr.$dispose();

        const H = Math.max(610, 18 + 24 + Math.max(histH, enerH) + 22);
        const { surf, cr } = createRetinaSurface(W, H);
        drawStudioBackdrop(cr, W, H);

        const capY = 18;
        const popY = 44;
        drawCaption(cr, marginX + 4, capY, '24-Hour History (5-minute rolling buffer)');
        drawPopover(cr, marginX, popY, 'history', darkTheme, data);

        const rightX = marginX + POPOVER_W + gap;
        drawCaption(cr, rightX + 4, capY, 'Cumulative Energy & Mix');
        drawPopover(cr, rightX, popY, 'energy', darkTheme, data);

        savePng(surf, `${outDir}/history-and-energy.png`);
        cr.$dispose();
    }

    // 3. docs/images/telemetry-tabs.png (~1300x760 logical -> 2600x1520 @2x)
    {
        const W = 1300;
        const gapX = 24;
        const gapY = 26;
        const marginX = (W - POPOVER_W * 2 - gapX) / 2; // 18px
        const probe = createRetinaSurface(10, 10);
        const battH = measurePopoverHeight(probe.cr, 'batt', darkTheme, data);
        const prodH = measurePopoverHeight(probe.cr, 'prod', darkTheme, data);
        const bankH = measurePopoverHeight(probe.cr, 'bank', darkTheme, data);
        const gridH = measurePopoverHeight(probe.cr, 'grid', darkTheme, data);
        probe.cr.$dispose();

        const row1H = Math.max(battH, prodH);
        const row2H = Math.max(bankH, gridH);
        const H = Math.max(760, 18 + 24 + row1H + gapY + 24 + row2H + 22);
        const { surf, cr } = createRetinaSurface(W, H);
        drawStudioBackdrop(cr, W, H);

        const leftX = marginX;
        const rightX = marginX + POPOVER_W + gapX;

        const r1CapY = 16;
        const r1PopY = r1CapY + 22;
        drawCaption(cr, leftX + 4, r1CapY, 'Batt · SBS050-V11 Battery Modules');
        drawPopover(cr, leftX, r1PopY, 'batt', darkTheme, data);

        drawCaption(cr, rightX + 4, r1CapY, 'Prod · PV Array & MPPT Strings');
        drawPopover(cr, rightX, r1PopY, 'prod', darkTheme, data);

        const r2CapY = r1PopY + row1H + gapY;
        const r2PopY = r2CapY + 22;
        drawCaption(cr, leftX + 4, r2CapY, 'Bank · Storage Overview');
        drawPopover(cr, leftX, r2PopY, 'bank', darkTheme, data);

        drawCaption(cr, rightX + 4, r2CapY, 'Grid · Instantaneous Load & Grid Quality');
        drawPopover(cr, rightX, r2PopY, 'grid', darkTheme, data);

        savePng(surf, `${outDir}/telemetry-tabs.png`);
        cr.$dispose();
    }

    // 4. docs/images/settings-and-themes.png (~1300x640 logical -> 2600x1280 @2x)
    {
        const W = 1300;
        const prefsW = 580;
        const gap = 28;
        const marginX = (W - POPOVER_W - gap - prefsW) / 2; // 36px
        const H = 640;

        const { surf, cr } = createRetinaSurface(W, H);
        drawStudioBackdrop(cr, W, H);

        const capY = 16;
        const topY = 42;
        drawCaption(cr, marginX + 4, capY, 'Quick Settings · Yaru Light Theme');
        drawPopover(cr, marginX, topY, 'settings', lightTheme, data);

        const rightX = marginX + POPOVER_W + gap;
        drawCaption(cr, rightX + 4, capY, 'GNOME Preferences · Libadwaita Dark');
        drawLibadwaitaPrefsWindow(cr, rightX, topY, prefsW, data);

        savePng(surf, `${outDir}/settings-and-themes.png`);
        cr.$dispose();
    }

    darkTheme.destroy();
    lightTheme.destroy();
}

main();
