// Pure Cairo rendering helpers for Sungrow Desk (GNOME Shell & headless GJS).
// Uses ONLY Cairo so it can run inside St.DrawingArea repaint handlers and `gjs -m`.

import Cairo from 'cairo';

const NAMED_COLORS = {
    transparent: [0, 0, 0, 0],
    black: [0, 0, 0, 1],
    white: [1, 1, 1, 1],
    red: [1, 0, 0, 1],
    green: [0, 128 / 255, 0, 1],
    blue: [0, 0, 1, 1],
    gray: [128 / 255, 128 / 255, 128 / 255, 1],
    grey: [128 / 255, 128 / 255, 128 / 255, 1],
    orange: [1, 165 / 255, 0, 1],
    yellow: [1, 1, 0, 1],
};

function _clamp01(v) {
    if (!Number.isFinite(v))
        return 0;
    return Math.max(0, Math.min(1, v));
}

function _isFiniteNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
}

function _parseRgbChannel(token) {
    const t = token.trim();
    if (t.endsWith('%')) {
        const pct = parseFloat(t.slice(0, -1));
        return Number.isFinite(pct) ? _clamp01(pct / 100) : NaN;
    }
    const num = parseFloat(t);
    return Number.isFinite(num) ? _clamp01(num / 255) : NaN;
}

function _parseAlphaChannel(token) {
    const t = token.trim();
    if (t.endsWith('%')) {
        const pct = parseFloat(t.slice(0, -1));
        return Number.isFinite(pct) ? _clamp01(pct / 100) : NaN;
    }
    const num = parseFloat(t);
    return Number.isFinite(num) ? _clamp01(num) : NaN;
}

/**
 * Parse a CSS color string (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(...)`,
 * `rgba(...)`, `'white'`, `'black'`, etc.) into `[r, g, b, a]` floats in `0..1`.
 */
export function parseCssColor(css, alphaOverride = null) {
    let rgba = null;

    if (Array.isArray(css) && css.length >= 3) {
        rgba = [
            _clamp01(css[0]),
            _clamp01(css[1]),
            _clamp01(css[2]),
            css.length >= 4 ? _clamp01(css[3]) : 1,
        ];
    } else if (typeof css === 'string') {
        const s = css.trim().toLowerCase();
        if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, s)) {
            rgba = [...NAMED_COLORS[s]];
        } else if (s.startsWith('#')) {
            const hex = s.slice(1);
            if (/^[0-9a-f]{3}$/.test(hex)) {
                rgba = [
                    (parseInt(hex[0], 16) * 17) / 255,
                    (parseInt(hex[1], 16) * 17) / 255,
                    (parseInt(hex[2], 16) * 17) / 255,
                    1,
                ];
            } else if (/^[0-9a-f]{4}$/.test(hex)) {
                rgba = [
                    (parseInt(hex[0], 16) * 17) / 255,
                    (parseInt(hex[1], 16) * 17) / 255,
                    (parseInt(hex[2], 16) * 17) / 255,
                    (parseInt(hex[3], 16) * 17) / 255,
                ];
            } else if (/^[0-9a-f]{6}$/.test(hex)) {
                rgba = [
                    parseInt(hex.slice(0, 2), 16) / 255,
                    parseInt(hex.slice(2, 4), 16) / 255,
                    parseInt(hex.slice(4, 6), 16) / 255,
                    1,
                ];
            } else if (/^[0-9a-f]{8}$/.test(hex)) {
                rgba = [
                    parseInt(hex.slice(0, 2), 16) / 255,
                    parseInt(hex.slice(2, 4), 16) / 255,
                    parseInt(hex.slice(4, 6), 16) / 255,
                    parseInt(hex.slice(6, 8), 16) / 255,
                ];
            }
        } else {
            const rgbMatch = /^rgba?\(\s*([^)]+)\s*\)$/.exec(s);
            if (rgbMatch) {
                const inner = rgbMatch[1].trim();
                let parts;
                let alphaToken = null;
                if (inner.includes(',')) {
                    parts = inner.split(',').map(p => p.trim());
                    if (parts.length === 4)
                        alphaToken = parts[3];
                    else if (parts.length !== 3)
                        parts = null;
                } else {
                    const slashIdx = inner.indexOf('/');
                    let rgbPart = inner;
                    if (slashIdx !== -1) {
                        rgbPart = inner.slice(0, slashIdx).trim();
                        alphaToken = inner.slice(slashIdx + 1).trim();
                    }
                    parts = rgbPart.split(/\s+/);
                    if (parts.length !== 3)
                        parts = null;
                }

                if (parts) {
                    const r = _parseRgbChannel(parts[0]);
                    const g = _parseRgbChannel(parts[1]);
                    const b = _parseRgbChannel(parts[2]);
                    const a = alphaToken !== null ? _parseAlphaChannel(alphaToken) : 1;
                    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b) && !Number.isNaN(a))
                        rgba = [r, g, b, a];
                }
            }
        }
    }

    if (!rgba)
        rgba = [0, 0, 0, 1];

    if (alphaOverride !== null && alphaOverride !== undefined && Number.isFinite(alphaOverride))
        return [rgba[0], rgba[1], rgba[2], _clamp01(alphaOverride)];

    return rgba;
}

function _setSourceCss(cr, css, alphaOverride = null) {
    const [r, g, b, a] = parseCssColor(css, alphaOverride);
    cr.setSourceRGBA(r, g, b, a);
}

function _roundedRectPath(cr, x, y, w, h, radius) {
    const r = Math.max(0, Math.min(radius, w / 2, h / 2));
    cr.newSubPath();
    cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    cr.arc(x + r, y + r, r, Math.PI, (3 * Math.PI) / 2);
    cr.closePath();
}

function _drawText(cr, text, x, y, align = 'left', baseline = 'alphabetic') {
    const str = String(text);
    const ext = cr.textExtents(str);
    const fext = cr.fontExtents();

    let tx = x;
    if (align === 'center')
        tx = x - (ext.width / 2 + ext.xBearing);
    else if (align === 'right')
        tx = x - (ext.width + ext.xBearing);

    let ty = y;
    if (baseline === 'middle')
        ty = y + (fext.ascent - fext.descent) / 2;
    else if (baseline === 'top')
        ty = y + fext.ascent;
    else if (baseline === 'bottom')
        ty = y - fext.descent;

    cr.moveTo(tx, ty);
    cr.showText(str);
}

function _defaultFmtWatts(w) {
    if (!_isFiniteNum(w))
        return '—';
    const abs = Math.abs(w);
    if (abs >= 1000)
        return `${(w / 1000).toFixed(2)} kW`;
    return `${Math.round(w)} W`;
}

function _drawFlowLeg(cr, x1, y1, x2, y2, active, col, forward, withArrow, idleCol) {
    cr.save();
    cr.setLineCap(Cairo.LineCap.ROUND);
    cr.setLineJoin(Cairo.LineJoin.ROUND);
    cr.setLineWidth(active ? 2.4 : 1.4);
    _setSourceCss(cr, active ? col : idleCol, active ? 0.92 : 0.32);

    cr.moveTo(x1, y1);
    cr.lineTo(x2, y2);
    cr.stroke();

    if (active && withArrow) {
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const ang = Math.atan2(y2 - y1, x2 - x1) + (forward ? 0 : Math.PI);
        const sz = 5.5;

        _setSourceCss(cr, col, 1.0);
        cr.moveTo(mx + sz * Math.cos(ang), my + sz * Math.sin(ang));
        cr.lineTo(mx - sz * Math.cos(ang - 0.55), my - sz * Math.sin(ang - 0.55));
        cr.lineTo(mx - sz * Math.cos(ang + 0.55), my - sz * Math.sin(ang + 0.55));
        cr.closePath();
        cr.fill();
    }
    cr.restore();
}

/**
 * Compute exact integer card bounding boxes for the Flows tab diagram.
 */
export function FLOW_LAYOUT(width, sbsCount = 0) {
    const w = Math.round(_isFiniteNum(width) && width > 0 ? width : 588);
    const count = Math.max(0, Math.floor(_isFiniteNum(sbsCount) ? sbsCount : 0));
    const centerX = count > 0 ? Math.round(w * 0.54) : Math.round(w * 0.50);

    const modW = 100;
    const modH = 66;
    const modColGap = 24;
    const modRowGap = 12;
    const modTop = 180;

    let height = 266;
    if (count === 1 || count === 2) {
        height = 276;
    } else if (count > 2) {
        const rows = Math.ceil(count / 2);
        const lastBottom = modTop + rows * modH + (rows - 1) * modRowGap;
        height = Math.max(352, lastBottom + 28);
    }

    const sbsRects = [];
    for (let i = 0; i < count; i++) {
        const col = i % 2;
        const row = Math.floor(i / 2);
        sbsRects.push({
            x: col * (modW + modColGap),
            y: modTop + row * (modH + modRowGap),
            w: modW,
            h: modH,
        });
    }

    return {
        width: w,
        height,
        centerX,
        solarRect: { x: centerX - 66, y: 0, w: 132, h: 52 },
        mppt1Rect: { x: centerX - 182, y: 4, w: 84, h: 44 },
        mppt2Rect: { x: centerX + 98, y: 4, w: 84, h: 44 },
        batRect: { x: 48, y: 96, w: 128, h: 64 },
        hubRect: { x: centerX - 36, y: 108, w: 72, h: 40 },
        gridRect: { x: w - 140, y: 96, w: 140, h: 64 },
        homeRect: { x: centerX - 66, y: 204, w: 132, h: 52 },
        sbsRects,
    };
}

/**
 * Draw the live Flows tab energy-flow connector lines and directional arrows.
 */
export function drawFlowsDiagram(cr, width, _height, palette = {}, state = {}) {
    const sbsCount = Math.max(0, Math.floor(_isFiniteNum(state.sbsCount) ? state.sbsCount : 0));
    const layout = FLOW_LAYOUT(width, sbsCount);

    const pvVal = _isFiniteNum(state.pvVal) ? state.pvVal : 0;
    const mppt1Val = _isFiniteNum(state.mppt1Val) ? state.mppt1Val : 0;
    const mppt2Val = _isFiniteNum(state.mppt2Val) ? state.mppt2Val : 0;
    const loadVal = _isFiniteNum(state.loadVal) ? state.loadVal : 0;
    const batVal = _isFiniteNum(state.batVal) ? state.batVal : 0;
    const gridVal = _isFiniteNum(state.gridVal) ? state.gridVal : 0;

    const solarCol = palette.solar || '#e0af68';
    const houseCol = palette.house || '#7aa2f7';
    const batChargeCol = palette.batCharge || '#9ece6a';
    const batDischargeCol = palette.batDischarge || '#ad8ee6';
    const gridExportCol = palette.gridExport || '#7dcfff';
    const gridImportCol = palette.gridImport || '#f7768e';
    const idleCol = palette.idleLine || palette.muted || '#888888';

    const {
        centerX,
        solarRect,
        mppt1Rect,
        mppt2Rect,
        batRect,
        hubRect,
        gridRect,
        homeRect,
        sbsRects,
    } = layout;

    const pvY = solarRect.y + solarRect.h / 2;
    const hubY = hubRect.y + hubRect.h / 2;

    // MPPT 1 -> SOLAR PV & MPPT 2 -> SOLAR PV
    _drawFlowLeg(cr, mppt1Rect.x + mppt1Rect.w, pvY, solarRect.x, pvY, mppt1Val > 10, solarCol, true, false, idleCol);
    _drawFlowLeg(cr, mppt2Rect.x, pvY, solarRect.x + solarRect.w, pvY, mppt2Val > 10, solarCol, true, false, idleCol);

    // SOLAR PV -> Hub
    _drawFlowLeg(cr, centerX, solarRect.y + solarRect.h, centerX, hubRect.y, pvVal > 10, solarCol, true, true, idleCol);

    // Hub -> HOME
    _drawFlowLeg(cr, centerX, hubRect.y + hubRect.h, centerX, homeRect.y, loadVal > 10, houseCol, true, true, idleCol);

    // BATTERY <-> Hub
    const batActive = Math.abs(batVal) > 10;
    const batCol = batVal > 10 ? batDischargeCol : batChargeCol;
    _drawFlowLeg(cr, batRect.x + batRect.w, hubY, hubRect.x, hubY, batActive, batCol, batVal > 10, true, idleCol);

    // SBS battery bus (vertical trunk from BATTERY bottom-center + branches to module edges)
    if (sbsRects.length > 0) {
        const batCenterX = batRect.x + batRect.w / 2;
        const trunkTop = batRect.y + batRect.h;
        const rows = Math.ceil(sbsRects.length / 2);
        const lastRowLeft = sbsRects[(rows - 1) * 2];
        const trunkBottom = lastRowLeft.y + lastRowLeft.h / 2;

        _drawFlowLeg(cr, batCenterX, trunkTop, batCenterX, trunkBottom, batActive, batCol, false, false, idleCol);

        for (let r = 0; r < rows; r++) {
            const leftMod = sbsRects[r * 2];
            const rowY = leftMod.y + leftMod.h / 2;
            _drawFlowLeg(cr, batCenterX, rowY, leftMod.x + leftMod.w, rowY, batActive, batCol, false, false, idleCol);

            if (r * 2 + 1 < sbsRects.length) {
                const rightMod = sbsRects[r * 2 + 1];
                _drawFlowLeg(cr, batCenterX, rowY, rightMod.x, rowY, batActive, batCol, false, false, idleCol);
            }
        }
    }

    // Hub <-> GRID
    const gridActive = Math.abs(gridVal) > 10;
    const gridCol = gridVal > 10 ? gridExportCol : gridImportCol;
    _drawFlowLeg(cr, hubRect.x + hubRect.w, hubY, gridRect.x, hubY, gridActive, gridCol, gridVal > 10, true, idleCol);
}

/**
 * Draw the 24-hour dual-axis history chart inside a 12px rounded Ubuntu card.
 */
export function drawHistoryChart(cr, width, height, palette = {}, state = {}) {
    const w = Math.max(0, width);
    const h = Math.max(0, height);
    if (w <= 0 || h <= 0)
        return;

    const cardBg = palette.cardBg || 'rgba(255, 255, 255, 0.05)';
    const borderCol = palette.border || 'rgba(255, 255, 255, 0.14)';
    const mutedCol = palette.muted || '#999999';
    const idleCol = palette.idleLine || mutedCol;
    const solarCol = palette.solar || '#e0af68';
    const houseCol = palette.house || '#7aa2f7';
    const batChargeCol = palette.batCharge || '#9ece6a';
    const fontFamily = palette.fontFamily || 'Ubuntu Sans';
    const fmtWatts = typeof state.fmtWatts === 'function' ? state.fmtWatts : _defaultFmtWatts;

    // 12px rounded card surface & border
    cr.save();
    _roundedRectPath(cr, 0.5, 0.5, Math.max(1, w - 1), Math.max(1, h - 1), 12);
    _setSourceCss(cr, cardBg);
    cr.fillPreserve();
    cr.setLineWidth(1);
    _setSourceCss(cr, borderCol);
    cr.stroke();
    cr.restore();

    const leftPad = 48;
    const rightPad = 38;
    const topPad = 14;
    const bottomPad = 24;
    const plotW = Math.max(10, w - leftPad - rightPad);
    const plotH = Math.max(10, h - topPad - bottomPad);

    const points = Array.isArray(state.points) ? state.points : [];
    const nowSec = _isFiniteNum(state.nowSec) && state.nowSec > 0 ? state.nowSec : (Date.now() / 1000);
    const startT = _isFiniteNum(state.startT) ? state.startT : (nowSec - 86400);
    const maxPower = _isFiniteNum(state.maxPower) && state.maxPower > 0 ? state.maxPower : 1000;

    cr.save();
    cr.selectFontFace(fontFamily, Cairo.FontSlant.NORMAL, Cairo.FontWeight.NORMAL);
    cr.setFontSize(11);

    // 5 horizontal gridlines (0%, 25%, 50%, 75%, 100%)
    for (let g = 0; g <= 4; g++) {
        const ratio = g / 4;
        const gy = topPad + plotH * (1 - ratio);

        cr.save();
        _setSourceCss(cr, idleCol, g === 0 ? 0.45 : 0.20);
        cr.setLineWidth(g === 0 ? 1.2 : 0.8);
        cr.moveTo(leftPad, gy);
        cr.lineTo(leftPad + plotW, gy);
        cr.stroke();
        cr.restore();

        if (g % 2 === 0) {
            cr.save();
            _setSourceCss(cr, mutedCol);
            const wattLbl = ratio === 0 ? '0 W' : fmtWatts(maxPower * ratio);
            _drawText(cr, wattLbl, leftPad - 6, gy, 'right', 'middle');

            _setSourceCss(cr, batChargeCol, 0.85);
            _drawText(cr, `${Math.round(ratio * 100)}%`, leftPad + plotW + 6, gy, 'left', 'middle');
            cr.restore();
        }
    }

    // 7 vertical 4-hour time ticks
    for (let tick = 0; tick <= 6; tick++) {
        const tr = tick / 6;
        const tx = leftPad + plotW * tr;

        cr.save();
        _setSourceCss(cr, idleCol, 0.16);
        cr.setLineWidth(0.8);
        cr.moveTo(tx, topPad);
        cr.lineTo(tx, topPad + plotH);
        cr.stroke();

        _setSourceCss(cr, mutedCol, 0.85);
        const tickT = startT + tr * 86400;
        let lbl = 'Now';
        if (tick < 6) {
            const d = new Date(tickT * 1000);
            lbl = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        }
        const align = tick === 0 ? 'left' : (tick === 6 ? 'right' : 'center');
        _drawText(cr, lbl, tx, topPad + plotH + 6, align, 'top');
        cr.restore();
    }

    if (points.length === 0) {
        cr.save();
        _setSourceCss(cr, mutedCol);
        _drawText(cr, 'Waiting for first 5-minute sample…', leftPad + plotW / 2, topPad + plotH / 2, 'center', 'middle');
        cr.restore();
        cr.restore();
        return;
    }

    const xFor = t => leftPad + Math.max(0, Math.min(1, (t - startT) / 86400)) * plotW;
    const yPower = p => topPad + plotH * (1 - Math.max(0, Math.min(1, p / maxPower)));
    const ySoc = s => topPad + plotH * (1 - Math.max(0, Math.min(1, s / 100)));

    const drawSeries = (field, yFn, col, fillArea) => {
        const segs = [];
        let cur = [];
        let prevT = null;

        for (let i = 0; i < points.length; i++) {
            const pt = points[i];
            const v = pt ? pt[field] : null;
            if (!pt || !_isFiniteNum(pt.t) || !_isFiniteNum(v) || v < 0) {
                if (cur.length > 0) {
                    segs.push(cur);
                    cur = [];
                }
                prevT = null;
                continue;
            }
            if (prevT !== null && (pt.t - prevT) > 1200) {
                if (cur.length > 0) {
                    segs.push(cur);
                    cur = [];
                }
            }
            cur.push({ x: xFor(pt.t), y: yFn(v) });
            prevT = pt.t;
        }
        if (cur.length > 0)
            segs.push(cur);

        for (let sIdx = 0; sIdx < segs.length; sIdx++) {
            const seg = segs[sIdx];
            if (seg.length === 1) {
                cr.save();
                _setSourceCss(cr, col);
                cr.arc(seg[0].x, seg[0].y, 3.5, 0, Math.PI * 2);
                cr.fill();
                cr.restore();
                continue;
            }

            if (fillArea) {
                cr.save();
                _setSourceCss(cr, col, 0.16);
                cr.moveTo(seg[0].x, topPad + plotH);
                for (let a = 0; a < seg.length; a++)
                    cr.lineTo(seg[a].x, seg[a].y);
                cr.lineTo(seg[seg.length - 1].x, topPad + plotH);
                cr.closePath();
                cr.fill();
                cr.restore();
            }

            cr.save();
            _setSourceCss(cr, col);
            cr.setLineWidth(1.9);
            cr.setLineJoin(Cairo.LineJoin.ROUND);
            cr.setLineCap(Cairo.LineCap.ROUND);
            cr.moveTo(seg[0].x, seg[0].y);
            for (let b = 1; b < seg.length; b++)
                cr.lineTo(seg[b].x, seg[b].y);
            cr.stroke();
            cr.restore();
        }
    };

    if (state.showPv !== false)
        drawSeries('pv', yPower, solarCol, true);
    if (state.showLoad !== false)
        drawSeries('load', yPower, houseCol, false);
    if (state.showSoc !== false)
        drawSeries('soc', ySoc, batChargeCol, false);

    if (points.length === 1) {
        cr.save();
        _setSourceCss(cr, mutedCol);
        _drawText(cr, 'Collecting 5-min samples (1 / 288)', leftPad + plotW / 2, topPad + plotH / 2, 'center', 'middle');
        cr.restore();
    }

    cr.restore();
}

/**
 * Compute exact integer card bounding boxes for the Energy tab diagram.
 */
export function ENERGY_LAYOUT(width) {
    const w = Math.round(_isFiniteNum(width) && width > 0 ? width : 588);
    const cx = Math.round(w * 0.5);

    return {
        width: w,
        height: 268,
        solarRect: { x: cx - 78, y: 0, w: 156, h: 58 },
        batRect: { x: 0, y: 93, w: 176, h: 82 },
        hubRect: { x: cx - 42, y: 113, w: 84, h: 42 },
        gridRect: { x: w - 176, y: 93, w: 176, h: 82 },
        homeRect: { x: cx - 78, y: 210, w: 156, h: 58 },
    };
}

/**
 * Draw the Energy tab dual-track cumulative flow diagram.
 */
export function drawEnergyDiagram(cr, width, _height, palette = {}, state = {}) {
    const layout = ENERGY_LAYOUT(width);
    const { solarRect, batRect, hubRect, gridRect, homeRect } = layout;

    const pvVal = _isFiniteNum(state.pvVal) ? state.pvVal : 0;
    const consumedVal = _isFiniteNum(state.consumedVal) ? state.consumedVal : 0;
    const batChgVal = _isFiniteNum(state.batChgVal) ? state.batChgVal : 0;
    const batDisVal = _isFiniteNum(state.batDisVal) ? state.batDisVal : 0;
    const gridExpVal = _isFiniteNum(state.gridExpVal) ? state.gridExpVal : 0;
    const gridImpVal = _isFiniteNum(state.gridImpVal) ? state.gridImpVal : 0;

    const solarCol = palette.solar || '#e0af68';
    const houseCol = palette.house || '#7aa2f7';
    const batChargeCol = palette.batCharge || '#9ece6a';
    const batDischargeCol = palette.batDischarge || '#ad8ee6';
    const gridExportCol = palette.gridExport || '#7dcfff';
    const gridImportCol = palette.gridImport || '#f7768e';
    const idleCol = palette.idleLine || palette.muted || '#888888';

    const cx = hubRect.x + hubRect.w / 2;
    const hubY = hubRect.y + hubRect.h / 2;
    const trackOffset = 7;

    // SOLAR PV -> Hub
    _drawFlowLeg(cr, cx, solarRect.y + solarRect.h, cx, hubRect.y, pvVal > 0.01, solarCol, true, true, idleCol);

    // Hub -> HOME
    _drawFlowLeg(cr, cx, hubRect.y + hubRect.h, cx, homeRect.y, consumedVal > 0.01, houseCol, true, true, idleCol);

    // Dual-track Hub <-> BATTERY (top: Hub -> Battery charge, bottom: Battery -> Hub discharge)
    const batRightX = batRect.x + batRect.w;
    _drawFlowLeg(cr, hubRect.x, hubY - trackOffset, batRightX, hubY - trackOffset, batChgVal > 0.01, batChargeCol, true, true, idleCol);
    _drawFlowLeg(cr, batRightX, hubY + trackOffset, hubRect.x, hubY + trackOffset, batDisVal > 0.01, batDischargeCol, true, true, idleCol);

    // Dual-track Hub <-> GRID (top: Hub -> Grid export, bottom: Grid -> Hub import)
    const hubRightX = hubRect.x + hubRect.w;
    _drawFlowLeg(cr, hubRightX, hubY - trackOffset, gridRect.x, hubY - trackOffset, gridExpVal > 0.01, gridExportCol, true, true, idleCol);
    _drawFlowLeg(cr, gridRect.x, hubY + trackOffset, hubRightX, hubY + trackOffset, gridImpVal > 0.01, gridImportCol, true, true, idleCol);
}

/**
 * Draw a rounded-pill proportional split bar (with 2px gaps between active segments).
 */
export function drawSplitBar(cr, width, height, palette = {}, segments = []) {
    const w = Math.max(0, width);
    const h = Math.max(0, height);
    if (w <= 0 || h <= 0)
        return;

    const radius = h / 2;
    const trackCol = palette.muted || '#888888';

    // Track pill background
    cr.save();
    _roundedRectPath(cr, 0, 0, w, h, radius);
    _setSourceCss(cr, trackCol, 0.25);
    cr.fill();
    cr.restore();

    const active = Array.isArray(segments)
        ? segments.filter(s => s && _isFiniteNum(s.ratio) && s.ratio > 0.005)
        : [];
    if (active.length === 0)
        return;

    const segGap = 2;
    const availW = Math.max(0, w - Math.max(0, active.length - 1) * segGap);
    if (availW <= 0)
        return;

    let curX = 0;
    let usedW = 0;
    for (let i = 0; i < active.length; i++) {
        const seg = active[i];
        const segW = i === active.length - 1
            ? Math.max(0, availW - usedW)
            : Math.min(availW - usedW, Math.round(availW * seg.ratio));
        usedW += segW;

        if (segW > 0) {
            cr.save();
            _roundedRectPath(cr, curX, 0, segW, h, radius);
            _setSourceCss(cr, seg.color || palette.accent || '#e95420');
            cr.fill();
            cr.restore();
        }
        curX += segW + segGap;
    }
}

/**
 * Draw a rounded-pill progress bar (e.g. battery module SoC bar).
 */
export function drawProgressBar(cr, width, height, trackColor, fillColor, ratio) {
    const w = Math.max(0, width);
    const h = Math.max(0, height);
    if (w <= 0 || h <= 0)
        return;

    const radius = h / 2;

    cr.save();
    _roundedRectPath(cr, 0, 0, w, h, radius);
    _setSourceCss(cr, trackColor || 'rgba(128, 128, 128, 0.35)');
    cr.fill();

    const clamped = _isFiniteNum(ratio) ? _clamp01(ratio) : 0;
    const fillW = w * clamped;
    if (fillW > 0) {
        _roundedRectPath(cr, 0, 0, w, h, radius);
        cr.clip();
        _roundedRectPath(cr, 0, 0, fillW, h, radius);
        _setSourceCss(cr, fillColor || '#9ece6a');
        cr.fill();
    }
    cr.restore();
}
