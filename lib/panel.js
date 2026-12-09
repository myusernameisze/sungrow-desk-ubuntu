import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import * as Charts from './charts.js';
import * as Model from './model.js';

const BOARD_WIDTH = 588;
const HOST_RE = /^[A-Za-z0-9.:_-]{1,253}$/;
const TICK_OPEN_MS = 1000;
const TICK_CLOSED_MS = 2000;
const LEASE_HEARTBEAT_MS = 2200;
const SAVED_FLASH_MS = 1800;

export const SungrowIndicator = GObject.registerClass(
class SungrowIndicator extends PanelMenu.Button {
    _init(service, themeManager, openPrefsFn = null) {
        super._init(0.5, 'Sungrow Desk', false);

        this._service = service;
        this._themeManager = themeManager;
        this._openPrefsFn = typeof openPrefsFn === 'function' ? openPrefsFn : null;

        this._currentTab = 'flows';
        this._energyPeriod = 'daily';
        this._showPvSeries = true;
        this._showLoadSeries = true;
        this._showSocSeries = true;
        this._savedFlash = false;
        this._nowSec = Math.floor(Date.now() / 1000);
        this._destroyed = false;

        this._tickTimerId = 0;
        this._leaseTimerId = 0;
        this._savedFlashTimerId = 0;
        this._focusIdleId = 0;

        this._lastTabsKey = '';
        this._lastSbsFlowsKey = '';
        this._lastSbsBattKey = '';
        this._pendingConfig = {};

        // GNOME Shell 50/51 click gestures: left-click toggles menu, middle-click refreshes immediately.
        this._clickGesture?.set_required_button?.(Clutter.BUTTON_PRIMARY);
        this._middleClickGesture = null;
        if (Clutter.ClickGesture) {
            this._middleClickGesture = new Clutter.ClickGesture({
                required_button: Clutter.BUTTON_MIDDLE,
                recognize_on_press: true,
            });
            this._middleClickGesture.connect('recognize', () => this.refresh());
            this.add_action(this._middleClickGesture);
        }

        this._barLabel = new St.Label({
            style_class: 'sungrow-bar-label',
            y_align: Clutter.ActorAlign.CENTER,
            text: 'Sungrow Desk',
        });
        this._barLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
        this.add_child(this._barLabel);

        this._buildMenu();

        this._serviceSignalId = this._service.connectChanged((eventType) => {
            if (this._destroyed)
                return;
            if (eventType === 'config')
                this._pendingConfig = {};
            this._nowSec = Math.floor(Date.now() / 1000);
            this._updateBarLabel();
            if (eventType === 'config')
                this._reconcileLease();
            if (this.menu.isOpen) {
                if (eventType === 'config')
                    this._syncConnectionFields();
                this._updateOpenUi();
            }
        });

        this._themeSignalId = this._themeManager.connectChanged(() => {
            if (!this._destroyed)
                this._applyTheme();
        });

        this._menuOpenSignalId = this.menu.connect('open-state-changed', (_menu, isOpen) => {
            this._onMenuOpenStateChanged(isOpen);
        });

        this._menuKeySignalId = this.menu.actor.connect('key-press-event', (_actor, event) => {
            return this._onMenuKeyPress(event);
        });

        this._applyTheme();
        this._updateBarLabel();
        this._restartTickTimer(false);
    }

    refresh() {
        if (this._destroyed)
            return;
        this._nowSec = Math.floor(Date.now() / 1000);
        this._service.refreshNow(this._currentTab, this.menu.isOpen);
        this._updateBarLabel();
        if (this.menu.isOpen)
            this._updateOpenUi();
    }

    toggle() {
        if (!this._destroyed)
            this.menu.toggle();
    }

    getStatusInfo() {
        const snap = this._service.getSnapshot();
        return Model.overallStatus(snap, this._nowSec);
    }

    _palette() {
        return this._themeManager.getPalette();
    }

    _rgbaCss(color, alpha) {
        const [r, g, b, a] = this._themeManager.rgba(color, alpha);
        return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${Number(a.toFixed(3))})`;
    }

    _tintFill(palette, color) {
        return this._rgbaCss(color, palette.isDark ? 0.11 : 0.08);
    }

    _tintBorder(palette, color) {
        return this._rgbaCss(color, palette.isDark ? 0.45 : 0.40);
    }

    _buildMenu() {
        this.menu.box.set_style('padding: 0;');

        const section = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(section);

        this._popoverBox = new St.BoxLayout({
            style_class: 'sungrow-popover',
            orientation: Clutter.Orientation.VERTICAL,
            can_focus: true,
            style: 'spacing: 10px;',
        });
        section.box.add_child(this._popoverBox);

        // Header
        const headerRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            width: BOARD_WIDTH,
            x_expand: true,
            style: 'spacing: 8px;',
        });
        this._popoverBox.add_child(headerRow);

        const titleCol = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 2px;',
        });
        headerRow.add_child(titleCol);

        this._titleLabel = new St.Label({
            text: 'Sungrow Desk',
        });
        titleCol.add_child(this._titleLabel);

        const subtitleRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style: 'spacing: 0px;',
        });
        titleCol.add_child(subtitleRow);

        this._versionLabel = new St.Label({
            text: `v${Model.VERSION} · `,
        });
        this._statusLabel = new St.Label({
            text: 'Waiting',
        });
        subtitleRow.add_child(this._versionLabel);
        subtitleRow.add_child(this._statusLabel);

        this._refreshBtn = new St.Button({
            style_class: 'sungrow-icon-btn',
            label: '↻',
            accessible_name: 'Refresh (R)',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._refreshBtn.connect('clicked', () => this.refresh());
        headerRow.add_child(this._refreshBtn);

        // Single-row Tab Bar
        this._tabBar = new St.BoxLayout({
            style_class: 'sungrow-tab-bar',
            orientation: Clutter.Orientation.HORIZONTAL,
            width: BOARD_WIDTH,
            x_expand: true,
        });
        this._tabButtons = new Map();
        this._popoverBox.add_child(this._tabBar);

        this._divider = new St.Widget({
            style_class: 'sungrow-divider',
            width: BOARD_WIDTH,
            x_expand: true,
        });
        this._popoverBox.add_child(this._divider);

        // Scrollable tab container for 768p/900p screen safety
        this._tabStack = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            width: BOARD_WIDTH,
            x_expand: true,
        });
        this._scrollView = new St.ScrollView({
            style_class: 'sungrow-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            enable_mouse_scrolling: true,
            width: BOARD_WIDTH,
            child: this._tabStack,
        });
        this._popoverBox.add_child(this._scrollView);

        this._tabPages = {};
        this._tabPages.flows = this._buildFlowsTab();
        this._tabPages.history = this._buildHistoryTab();
        this._tabPages.batt = this._buildBattTab();
        this._tabPages.prod = this._buildOverviewTab('prod');
        this._tabPages.bank = this._buildOverviewTab('bank');
        this._tabPages.grid = this._buildOverviewTab('grid');
        this._tabPages.energy = this._buildEnergyTab();
        this._tabPages.settings = this._buildSettingsTab();

        for (const page of Object.values(this._tabPages)) {
            page.visible = false;
            this._tabStack.add_child(page);
        }

        this._rebuildTabBar(this._service.getSnapshot());
        this._showActiveTabPage();
    }

    _makeDiagramCard(rect, childrenSpec) {
        const card = new St.Bin({
            style_class: 'sungrow-diagram-card',
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
        });
        card.set_position(rect.x, rect.y);
        card.set_size(rect.w, rect.h);

        const col = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
            style: 'spacing: 1px;',
        });
        card.set_child(col);

        const refs = { card, col };
        for (const spec of childrenSpec) {
            const lbl = new St.Label({
                text: spec.text || '—',
                x_align: Clutter.ActorAlign.CENTER,
            });
            lbl.clutter_text.ellipsize = spec.ellipsize || Pango.EllipsizeMode.NONE;
            if (spec.maxWidth)
                lbl.set_width(spec.maxWidth);
            col.add_child(lbl);
            refs[spec.key] = lbl;
        }
        return refs;
    }

    _makeStripRow(items) {
        const row = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            width: BOARD_WIDTH,
            style: 'spacing: 8px;',
        });
        row.layout_manager.homogeneous = true;
        const refs = [];
        for (const item of items) {
            const card = new St.Bin({
                style_class: 'sungrow-card',
                x_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const col = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                style: 'spacing: 2px;',
            });
            const titleLbl = new St.Label({
                text: item.label,
                x_align: Clutter.ActorAlign.CENTER,
            });
            const valLbl = new St.Label({
                text: '—',
                x_align: Clutter.ActorAlign.CENTER,
            });
            col.add_child(titleLbl);
            col.add_child(valLbl);
            card.set_child(col);
            row.add_child(card);
            refs.push({ card, titleLbl, valLbl });
        }
        return { row, refs };
    }

    _buildFlowsTab() {
        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            width: BOARD_WIDTH,
            style: 'spacing: 10px;',
        });

        const layout = Charts.FLOW_LAYOUT(BOARD_WIDTH, 0);
        this._flowBoard = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            width: BOARD_WIDTH,
            height: layout.height,
        });
        box.add_child(this._flowBoard);

        this._flowCanvas = new St.DrawingArea({
            width: BOARD_WIDTH,
            height: layout.height,
        });
        this._flowCanvas.set_position(0, 0);
        this._flowCanvas.connect('repaint', (area) => {
            const cr = area.get_context();
            const [w, h] = area.get_surface_size();
            const snap = this._service.getSnapshot();
            const sbs = Model.detectModules(snap);
            Charts.drawFlowsDiagram(cr, w, h, this._palette(), {
                sbsCount: sbs.length,
                pvVal: Model.freshVal(snap, 'sg_total_dc_power', this._nowSec) || 0,
                mppt1Val: Model.anyVal(snap, 'sg_mppt1_power', this._nowSec) || 0,
                mppt2Val: Model.anyVal(snap, 'sg_mppt2_power', this._nowSec) || 0,
                batVal: Model.freshVal(snap, 'sg_battery_power', this._nowSec) || 0,
                loadVal: Model.freshVal(snap, 'sg_load_power', this._nowSec) || 0,
                gridVal: Model.freshVal(snap, 'sg_battery_export_power_raw', this._nowSec) || 0,
            });
            cr.$dispose();
        });
        this._flowBoard.add_child(this._flowCanvas);

        this._flowCards = {
            mppt1: this._makeDiagramCard(layout.mppt1Rect, [
                { key: 'title', text: 'MPPT 1' },
                { key: 'value', text: '—' },
            ]),
            solar: this._makeDiagramCard(layout.solarRect, [
                { key: 'title', text: 'SOLAR PV' },
                { key: 'value', text: '—' },
            ]),
            mppt2: this._makeDiagramCard(layout.mppt2Rect, [
                { key: 'title', text: 'MPPT 2' },
                { key: 'value', text: '—' },
            ]),
            bat: this._makeDiagramCard(layout.batRect, [
                { key: 'title', text: 'BATTERY · —' },
                { key: 'value', text: '0 W' },
                { key: 'sub', text: 'Idle' },
            ]),
            hub: this._makeDiagramCard(layout.hubRect, [
                { key: 'title', text: 'Sungrow', ellipsize: Pango.EllipsizeMode.END, maxWidth: layout.hubRect.w - 8 },
                { key: 'sub', text: '—' },
            ]),
            grid: this._makeDiagramCard(layout.gridRect, [
                { key: 'title', text: 'GRID' },
                { key: 'value', text: '0 W' },
                { key: 'sub', text: 'Balanced' },
            ]),
            home: this._makeDiagramCard(layout.homeRect, [
                { key: 'title', text: 'HOME' },
                { key: 'value', text: '—' },
            ]),
        };

        for (const item of Object.values(this._flowCards))
            this._flowBoard.add_child(item.card);

        this._flowSbsCards = [];

        const strip = this._makeStripRow([
            { label: "Today's PV" },
            { label: 'Grid voltage' },
            { label: 'Grid frequency' },
        ]);
        this._flowStrip = strip.refs;
        box.add_child(strip.row);

        return box;
    }

    _buildHistoryTab() {
        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            width: BOARD_WIDTH,
            style: 'spacing: 10px;',
        });

        const headerRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            width: BOARD_WIDTH,
            style: 'spacing: 8px;',
        });
        box.add_child(headerRow);

        this._historyHeading = new St.Label({
            text: 'LAST 24 HOURS',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        headerRow.add_child(this._historyHeading);

        const pillsBox = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style: 'spacing: 4px;',
        });
        headerRow.add_child(pillsBox);

        this._seriesPills = {};
        for (const spec of [
            { id: 'pv', label: 'PV', prop: '_showPvSeries' },
            { id: 'load', label: 'Home', prop: '_showLoadSeries' },
            { id: 'soc', label: 'Bat %', prop: '_showSocSeries' },
        ]) {
            const btn = new St.Button({
                style_class: 'sungrow-pill-btn',
                label: spec.label,
            });
            btn.connect('clicked', () => {
                this[spec.prop] = !this[spec.prop];
                this._applyTheme();
                this._historyCanvas.queue_repaint();
            });
            pillsBox.add_child(btn);
            this._seriesPills[spec.id] = btn;
        }

        this._historyCanvas = new St.DrawingArea({
            width: BOARD_WIDTH,
            height: 256,
        });
        this._historyCanvas.connect('repaint', (area) => {
            const cr = area.get_context();
            const [w, h] = area.get_surface_size();
            const hs = Model.historyStats(this._service.getHistory(), this._nowSec);
            Charts.drawHistoryChart(cr, w, h, this._palette(), {
                points: hs.points,
                startT: hs.startT,
                nowSec: this._nowSec,
                maxPower: hs.maxPower,
                fmtWatts: Model.fmtWatts,
                showPv: this._showPvSeries,
                showLoad: this._showLoadSeries,
                showSoc: this._showSocSeries,
            });
            cr.$dispose();
        });
        box.add_child(this._historyCanvas);

        const strip = this._makeStripRow([
            { label: 'Peak PV' },
            { label: 'Peak Home' },
            { label: 'SoC range' },
            { label: 'Samples' },
        ]);
        this._historyStrip = strip.refs;
        box.add_child(strip.row);

        return box;
    }

    _buildBattTab() {
        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            width: BOARD_WIDTH,
            style: 'spacing: 8px;',
        });
        this._battContainer = box;
        this._battCards = [];
        return box;
    }

    _buildOverviewTab(tabId) {
        const spec = Model.OVERVIEW_SPECS[tabId];
        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            width: BOARD_WIDTH,
            style: 'spacing: 8px;',
        });

        const heroCard = new St.BoxLayout({
            style_class: 'sungrow-card',
            orientation: Clutter.Orientation.VERTICAL,
            width: BOARD_WIDTH,
            style: 'spacing: 2px; padding: 10px 12px;',
        });
        const headingLbl = new St.Label({ text: spec.heading });
        const primaryLbl = new St.Label({ text: '—' });
        const captionLbl = new St.Label({ text: spec.caption });
        heroCard.add_child(headingLbl);
        heroCard.add_child(primaryLbl);
        heroCard.add_child(captionLbl);
        box.add_child(heroCard);

        const cardsRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            width: BOARD_WIDTH,
            style: 'spacing: 8px;',
        });
        cardsRow.layout_manager.homogeneous = true;
        box.add_child(cardsRow);

        const detailCards = [];
        for (const cSpec of spec.cards) {
            const card = new St.BoxLayout({
                style_class: 'sungrow-card',
                orientation: Clutter.Orientation.VERTICAL,
                x_expand: true,
                style: 'spacing: 5px; padding: 10px 12px;',
            });
            const cardTitle = new St.Label({ text: cSpec.title });
            card.add_child(cardTitle);

            const fieldRefs = [];
            for (const f of cSpec.fields) {
                const row = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    x_expand: true,
                });
                const lbl = new St.Label({
                    text: f.label,
                    x_expand: true,
                });
                lbl.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                const val = new St.Label({
                    text: '—',
                });
                val.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
                row.add_child(lbl);
                row.add_child(val);
                card.add_child(row);
                fieldRefs.push({ key: f.key, lbl, val });
            }
            cardsRow.add_child(card);
            detailCards.push({ card, title: cardTitle, fields: fieldRefs });
        }

        if (!this._overviewRefs)
            this._overviewRefs = {};
        this._overviewRefs[tabId] = {
            spec,
            heroCard,
            headingLbl,
            primaryLbl,
            captionLbl,
            detailCards,
        };

        return box;
    }

    _buildEnergyTab() {
        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            width: BOARD_WIDTH,
            style: 'spacing: 10px;',
        });

        const headerRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            width: BOARD_WIDTH,
            style: 'spacing: 8px;',
        });
        box.add_child(headerRow);

        this._energyHeading = new St.Label({
            text: 'CUMULATIVE ENERGY',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        headerRow.add_child(this._energyHeading);

        const periodRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            style: 'spacing: 4px;',
        });
        headerRow.add_child(periodRow);

        this._periodPills = {};
        for (const p of [
            { id: 'daily', label: 'Today' },
            { id: 'total', label: 'Lifetime' },
        ]) {
            const btn = new St.Button({
                style_class: 'sungrow-pill-btn',
                label: p.label,
            });
            btn.connect('clicked', () => {
                if (this._energyPeriod !== p.id) {
                    this._energyPeriod = p.id;
                    this._updateEnergyTab();
                    this._applyTheme();
                }
            });
            periodRow.add_child(btn);
            this._periodPills[p.id] = btn;
        }

        const layout = Charts.ENERGY_LAYOUT(BOARD_WIDTH);
        this._energyBoard = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            width: BOARD_WIDTH,
            height: layout.height,
        });
        box.add_child(this._energyBoard);

        this._energyCanvas = new St.DrawingArea({
            width: BOARD_WIDTH,
            height: layout.height,
        });
        this._energyCanvas.set_position(0, 0);
        this._energyCanvas.connect('repaint', (area) => {
            const cr = area.get_context();
            const [w, h] = area.get_surface_size();
            const ev = Model.energyView(this._service.getSnapshot(), this._nowSec, this._energyPeriod);
            Charts.drawEnergyDiagram(cr, w, h, this._palette(), {
                pvVal: Model.isFiniteNum(ev.pv) ? ev.pv : 0,
                consumedVal: Model.isFiniteNum(ev.consumed) ? ev.consumed : 0,
                batChgVal: Model.isFiniteNum(ev.batCharge) ? ev.batCharge : 0,
                batDisVal: Model.isFiniteNum(ev.batDischarge) ? ev.batDischarge : 0,
                gridExpVal: Model.isFiniteNum(ev.gridExport) ? ev.gridExport : 0,
                gridImpVal: Model.isFiniteNum(ev.gridImport) ? ev.gridImport : 0,
            });
            cr.$dispose();
        });
        this._energyBoard.add_child(this._energyCanvas);

        const makeDualEnergyCard = (rect, title, leftLabel, rightLabel) => {
            const card = new St.BoxLayout({
                style_class: 'sungrow-diagram-card',
                orientation: Clutter.Orientation.VERTICAL,
                y_align: Clutter.ActorAlign.CENTER,
                style: 'spacing: 4px; padding: 7px 8px;',
            });
            card.set_position(rect.x, rect.y);
            card.set_size(rect.w, rect.h);

            const titleLbl = new St.Label({ text: title, x_align: Clutter.ActorAlign.CENTER });
            card.add_child(titleLbl);

            const midRow = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                x_expand: true,
            });
            midRow.layout_manager.homogeneous = true;
            card.add_child(midRow);

            const leftCol = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                x_align: Clutter.ActorAlign.CENTER,
            });
            const leftDir = new St.Label({ text: leftLabel, x_align: Clutter.ActorAlign.CENTER });
            const leftVal = new St.Label({ text: '—', x_align: Clutter.ActorAlign.CENTER });
            leftCol.add_child(leftDir);
            leftCol.add_child(leftVal);

            const rightCol = new St.BoxLayout({
                orientation: Clutter.Orientation.VERTICAL,
                x_align: Clutter.ActorAlign.CENTER,
            });
            const rightDir = new St.Label({ text: rightLabel, x_align: Clutter.ActorAlign.CENTER });
            const rightVal = new St.Label({ text: '—', x_align: Clutter.ActorAlign.CENTER });
            rightCol.add_child(rightDir);
            rightCol.add_child(rightVal);

            midRow.add_child(leftCol);
            midRow.add_child(rightCol);

            const subLbl = new St.Label({ text: 'From PV: —', x_align: Clutter.ActorAlign.CENTER });
            card.add_child(subLbl);

            return { card, titleLbl, leftDir, leftVal, rightDir, rightVal, subLbl };
        };

        this._energyCards = {
            solar: this._makeDiagramCard(layout.solarRect, [
                { key: 'title', text: 'SOLAR PV' },
                { key: 'value', text: '—' },
                { key: 'sub', text: 'Direct: —' },
            ]),
            bat: makeDualEnergyCard(layout.batRect, 'BATTERY', '↓ IN', '↑ OUT'),
            hub: this._makeDiagramCard(layout.hubRect, [
                { key: 'title', text: 'Sungrow', ellipsize: Pango.EllipsizeMode.END, maxWidth: layout.hubRect.w - 8 },
                { key: 'sub', text: '—' },
            ]),
            grid: makeDualEnergyCard(layout.gridRect, 'GRID', '↑ OUT', '↓ IN'),
            home: this._makeDiagramCard(layout.homeRect, [
                { key: 'title', text: 'HOME' },
                { key: 'value', text: '—' },
                { key: 'sub', text: 'Direct PV: —' },
            ]),
        };

        for (const item of Object.values(this._energyCards))
            this._energyBoard.add_child(item.card);

        // 2-column split bars
        const splitRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            width: BOARD_WIDTH,
            style: 'spacing: 8px;',
        });
        splitRow.layout_manager.homogeneous = true;
        box.add_child(splitRow);

        const makeSplitCard = (title, isPv) => {
            const card = new St.BoxLayout({
                style_class: 'sungrow-card',
                orientation: Clutter.Orientation.VERTICAL,
                x_expand: true,
                style: 'spacing: 5px; padding: 8px 10px;',
            });
            const titleLbl = new St.Label({ text: title });
            card.add_child(titleLbl);

            const barArea = new St.DrawingArea({
                height: 10,
                x_expand: true,
            });
            barArea.connect('repaint', (area) => {
                const cr = area.get_context();
                const [w, h] = area.get_surface_size();
                const pal = this._palette();
                const ev = Model.energyView(this._service.getSnapshot(), this._nowSec, this._energyPeriod);
                const segs = isPv
                    ? [
                        { ratio: ev.pvSplit.a, color: pal.house },
                        { ratio: ev.pvSplit.b, color: pal.batCharge },
                        { ratio: ev.pvSplit.c, color: pal.gridExport },
                    ]
                    : [
                        { ratio: ev.homeSplit.a, color: pal.solar },
                        { ratio: ev.homeSplit.b, color: pal.batDischarge },
                        { ratio: ev.homeSplit.c, color: pal.gridImport },
                    ];
                Charts.drawSplitBar(cr, w, h, pal, segs);
                cr.$dispose();
            });
            card.add_child(barArea);

            const legendRow = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                style: 'spacing: 10px;',
            });
            card.add_child(legendRow);

            const legs = [];
            for (let i = 0; i < 3; i++) {
                const item = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    style: 'spacing: 4px;',
                });
                const dot = new St.Widget({
                    style_class: 'sungrow-legend-dot',
                    y_align: Clutter.ActorAlign.CENTER,
                });
                const lbl = new St.Label({
                    text: '—',
                    y_align: Clutter.ActorAlign.CENTER,
                });
                item.add_child(dot);
                item.add_child(lbl);
                legendRow.add_child(item);
                legs.push({ dot, lbl });
            }
            return { card, titleLbl, barArea, legs };
        };

        this._pvSplitCard = makeSplitCard('PV ALLOCATION', true);
        this._homeSplitCard = makeSplitCard('HOME SUPPLY MIX', false);
        splitRow.add_child(this._pvSplitCard.card);
        splitRow.add_child(this._homeSplitCard.card);

        const strip = this._makeStripRow([
            { label: 'Self-sufficiency' },
            { label: 'Self-consumption' },
            { label: 'Net grid balance' },
        ]);
        this._energyStrip = strip.refs;
        box.add_child(strip.row);

        return box;
    }

    _makeToggleSwitch(onToggle) {
        const track = new St.Bin({
            style_class: 'sungrow-switch-track',
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const knob = new St.Widget({
            style_class: 'sungrow-switch-knob',
        });
        track.set_child(knob);

        const btn = new St.Button({
            style_class: 'sungrow-switch-btn',
            child: track,
            y_align: Clutter.ActorAlign.CENTER,
        });
        btn.connect('clicked', onToggle);
        return { btn, track, knob, checked: false };
    }

    _buildSettingsTab() {
        const box = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            width: BOARD_WIDTH,
            style: 'spacing: 8px;',
        });

        // Card 1: Connection & polling
        this._connCard = new St.BoxLayout({
            style_class: 'sungrow-card',
            orientation: Clutter.Orientation.VERTICAL,
            width: BOARD_WIDTH,
            style: 'spacing: 6px; padding: 8px 10px;',
        });
        box.add_child(this._connCard);

        this._connHeading = new St.Label({ text: 'Connection & polling' });
        this._connCard.add_child(this._connHeading);

        const connRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
            style: 'spacing: 6px;',
        });
        this._connCard.add_child(connRow);

        this._ipLabel = new St.Label({
            text: 'IP',
            y_align: Clutter.ActorAlign.CENTER,
        });
        connRow.add_child(this._ipLabel);

        this._ipEntry = new St.Entry({
            style_class: 'sungrow-entry',
            hint_text: '192.168.1.100',
            x_expand: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        connRow.add_child(this._ipEntry);

        this._portLabel = new St.Label({
            text: 'Port',
            y_align: Clutter.ActorAlign.CENTER,
        });
        connRow.add_child(this._portLabel);

        this._portEntry = new St.Entry({
            style_class: 'sungrow-entry',
            hint_text: '502',
            width: 64,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        connRow.add_child(this._portEntry);

        this._unitLabel = new St.Label({
            text: 'ID',
            y_align: Clutter.ActorAlign.CENTER,
        });
        connRow.add_child(this._unitLabel);

        this._unitEntry = new St.Entry({
            style_class: 'sungrow-entry',
            hint_text: 'Auto',
            width: 52,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        connRow.add_child(this._unitEntry);

        this._saveBtn = new St.Button({
            style_class: 'sungrow-save-btn',
            label: 'Save',
            width: 72,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._saveBtn.connect('clicked', () => this._saveConnectionSettings());
        connRow.add_child(this._saveBtn);

        const wireEntry = (entry) => {
            const ct = entry.get_clutter_text();
            ct.connect('key-press-event', (_actor, event) => {
                const sym = event.get_key_symbol();
                if (sym === Clutter.KEY_Escape) {
                    this.menu.actor.grab_key_focus();
                    return Clutter.EVENT_STOP;
                }
                if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) {
                    this._saveConnectionSettings();
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });
            ct.connect('text-changed', () => {
                this._updateSaveButtonStyle();
            });
        };
        wireEntry(this._ipEntry);
        wireEntry(this._portEntry);
        wireEntry(this._unitEntry);

        const fastRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
            style: 'spacing: 8px;',
        });
        this._connCard.add_child(fastRow);

        this._fastLabel = new St.Label({
            text: 'Fast polling while open (500 ms)',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._fastLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        fastRow.add_child(this._fastLabel);

        this._switches = {};
        const fastSw = this._makeToggleSwitch(() => this._toggleConfig('fastPolling'));
        fastRow.add_child(fastSw.btn);
        this._switches.fastPolling = fastSw;

        // Card 2: Notifications
        this._notifCard = new St.BoxLayout({
            style_class: 'sungrow-card',
            orientation: Clutter.Orientation.VERTICAL,
            width: BOARD_WIDTH,
            style: 'spacing: 5px; padding: 8px 10px;',
        });
        box.add_child(this._notifCard);

        this._notifHeading = new St.Label({ text: 'Notifications' });
        this._notifCard.add_child(this._notifHeading);

        this._notifRows = [];
        for (const nSpec of [
            { key: 'notifyFault', label: 'Inverter fault or derating', desc: 'Fault, stop, or derating' },
            { key: 'notifyOffGrid', label: 'Off-grid / blackout transition', desc: 'Grid loss and restore' },
            { key: 'notifyLowBattery', label: 'Low battery alert', desc: 'At reserve threshold' },
        ]) {
            const row = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                x_expand: true,
                style: 'spacing: 8px;',
            });
            const lblBox = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
                style: 'spacing: 6px;',
            });
            const titleLbl = new St.Label({
                text: nSpec.label,
                y_align: Clutter.ActorAlign.CENTER,
            });
            const descLbl = new St.Label({
                text: `· ${nSpec.desc}`,
                x_expand: true,
                y_align: Clutter.ActorAlign.CENTER,
            });
            descLbl.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            lblBox.add_child(titleLbl);
            lblBox.add_child(descLbl);
            row.add_child(lblBox);

            const sw = this._makeToggleSwitch(() => this._toggleConfig(nSpec.key));
            row.add_child(sw.btn);
            this._switches[nSpec.key] = sw;
            this._notifCard.add_child(row);
            this._notifRows.push({ titleLbl, descLbl });
        }

        // Bottom 2-column read-only cards
        const roRow = new St.BoxLayout({
            orientation: Clutter.Orientation.HORIZONTAL,
            width: BOARD_WIDTH,
            style: 'spacing: 8px;',
        });
        roRow.layout_manager.homogeneous = true;
        box.add_child(roRow);

        const makeReadOnlyCard = (title, labels) => {
            const card = new St.BoxLayout({
                style_class: 'sungrow-card',
                orientation: Clutter.Orientation.VERTICAL,
                x_expand: true,
                style: 'spacing: 4px; padding: 8px 10px;',
            });
            const heading = new St.Label({ text: title });
            card.add_child(heading);
            const rows = [];
            for (const labelText of labels) {
                const r = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    x_expand: true,
                    style: 'spacing: 6px;',
                });
                const lbl = new St.Label({ text: labelText, x_expand: true });
                lbl.clutter_text.ellipsize = Pango.EllipsizeMode.END;
                const val = new St.Label({ text: '—' });
                val.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
                r.add_child(lbl);
                r.add_child(val);
                card.add_child(r);
                rows.push({ lbl, val });
            }
            return { card, heading, rows };
        };

        this._invInfoCard = makeReadOnlyCard('Inverter', [
            'Model',
            'State',
            'Temp / Rated',
            'Inverter FW',
            'Comm FW',
        ]);
        this._emsInfoCard = makeReadOnlyCard('EMS · Read-only', [
            'Mode',
            'SoC window',
            'Backup reserve',
            'Max chg / dis',
            'Export limit',
        ]);
        roRow.add_child(this._invInfoCard.card);
        roRow.add_child(this._emsInfoCard.card);

        this._syncConnectionFields();
        return box;
    }

    _effectiveConfig() {
        return { ...this._service.getConfig(), ...this._pendingConfig };
    }

    _isConnectionDirty() {
        const cfg = this._service.getConfig();
        const ip = (this._ipEntry?.get_text() || '').trim();
        const port = (this._portEntry?.get_text() || '').trim() || '502';
        const unitId = (this._unitEntry?.get_text() || '').trim();
        const cfgUnit = cfg.hasUnitId ? String(cfg.unitId) : '';
        return ip !== (cfg.host || '') || port !== (cfg.port || '502') || unitId !== cfgUnit;
    }

    _syncConnectionFields() {
        if (!this._ipEntry || !this._portEntry || !this._unitEntry)
            return;
        const cfg = this._service.getConfig();
        const focused = global.stage.get_key_focus();
        if (focused !== this._ipEntry && focused !== this._ipEntry.get_clutter_text())
            this._ipEntry.set_text(cfg.host || '');
        if (focused !== this._portEntry && focused !== this._portEntry.get_clutter_text())
            this._portEntry.set_text(cfg.port || '502');
        if (focused !== this._unitEntry && focused !== this._unitEntry.get_clutter_text())
            this._unitEntry.set_text(cfg.hasUnitId ? String(cfg.unitId) : '');
        this._updateSaveButtonStyle();
    }

    _saveConnectionSettings() {
        const h = (this._ipEntry.get_text() || '').trim();
        const pRaw = (this._portEntry.get_text() || '').trim() || '502';
        const pNum = parseInt(pRaw, 10);
        if (!HOST_RE.test(h))
            return;
        if (!/^\d+$/.test(pRaw) || !Model.isFiniteNum(pNum) || pNum < 1 || pNum > 65535)
            return;

        const uRaw = (this._unitEntry.get_text() || '').trim();
        let unitId = '';
        if (uRaw !== '') {
            if (!/^\d+$/.test(uRaw))
                return;
            const uNum = parseInt(uRaw, 10);
            if (!Model.isFiniteNum(uNum) || uNum < 1 || uNum > 247)
                return;
            unitId = String(uNum);
        }

        this._service.saveConfig({ host: h, port: String(pNum), unitId });
        this.menu.actor.grab_key_focus();

        this._savedFlash = true;
        this._saveBtn.set_label('Saved ✓');
        this._updateSaveButtonStyle();

        if (this._savedFlashTimerId) {
            GLib.source_remove(this._savedFlashTimerId);
            this._savedFlashTimerId = 0;
        }
        this._savedFlashTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SAVED_FLASH_MS, () => {
            this._savedFlashTimerId = 0;
            this._savedFlash = false;
            if (!this._destroyed && this._saveBtn) {
                this._saveBtn.set_label('Save');
                this._updateSaveButtonStyle();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _toggleConfig(key) {
        const cfg = this._effectiveConfig();
        const nextVal = !cfg[key];
        this._pendingConfig[key] = nextVal;
        this._updateSettingsTab();
        this._service.saveConfig({ [key]: nextVal });
        if (key === 'fastPolling')
            this._reconcileLease();
    }

    _rebuildTabBar(snapshot) {
        const tabs = Model.visibleTabs(snapshot);
        const key = tabs.map(t => t.id).join(',');
        const sbs = Model.detectModules(snapshot);
        if (this._currentTab === 'batt' && sbs.length === 0)
            this._currentTab = 'flows';

        if (key === this._lastTabsKey) {
            this._styleTabBar(this._palette());
            return;
        }
        this._lastTabsKey = key;

        this._tabBar.destroy_all_children();
        this._tabButtons.clear();

        for (const tab of tabs) {
            const btn = new St.Button({
                style_class: 'sungrow-tab-btn',
                label: tab.label,
            });
            btn.connect('clicked', () => {
                this._switchToTab(tab.id);
            });
            this._tabBar.add_child(btn);
            this._tabButtons.set(tab.id, btn);
        }

        this._styleTabBar(this._palette());
    }

    _switchToTab(tabId) {
        if (this._currentTab === tabId)
            return;
        this._currentTab = tabId;
        this._showActiveTabPage();
        this._styleTabBar(this._palette());
        if (tabId === 'settings')
            this._syncConnectionFields();
        this._updateActiveTab();
        this._reconcileLease();
    }

    _showActiveTabPage() {
        for (const [id, page] of Object.entries(this._tabPages))
            page.visible = (id === this._currentTab);
    }

    _stepTab(delta) {
        const tabs = Model.visibleTabs(this._service.getSnapshot());
        const idx = tabs.findIndex(t => t.id === this._currentTab);
        if (idx === -1)
            return;
        const next = (idx + delta + tabs.length) % tabs.length;
        this._switchToTab(tabs[next].id);
    }

    _onMenuKeyPress(event) {
        const focused = global.stage.get_key_focus();
        const entryFocused =
            (this._ipEntry && (focused === this._ipEntry || focused === this._ipEntry.get_clutter_text())) ||
            (this._portEntry && (focused === this._portEntry || focused === this._portEntry.get_clutter_text())) ||
            (this._unitEntry && (focused === this._unitEntry || focused === this._unitEntry.get_clutter_text()));
        if (entryFocused)
            return Clutter.EVENT_PROPAGATE;

        const sym = event.get_key_symbol();
        if (sym === Clutter.KEY_Escape) {
            this.menu.close();
            return Clutter.EVENT_STOP;
        }

        const state = event.get_state();
        const modMask = Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.SUPER_MASK;
        if ((state & modMask) !== 0)
            return Clutter.EVENT_PROPAGATE;

        const code = event.get_key_unicode();
        const ch = (code && code.length === 1) ? code.toLowerCase() : '';
        if (ch >= '1' && ch <= '8') {
            const tabs = Model.visibleTabs(this._service.getSnapshot());
            const idx = parseInt(ch, 10) - 1;
            if (idx >= 0 && idx < tabs.length)
                this._switchToTab(tabs[idx].id);
            return Clutter.EVENT_STOP;
        }
        if (ch === 'h') {
            this._stepTab(-1);
            return Clutter.EVENT_STOP;
        }
        if (ch === 'l') {
            this._stepTab(1);
            return Clutter.EVENT_STOP;
        }
        if (ch === 'r') {
            this.refresh();
            return Clutter.EVENT_STOP;
        }
        if (ch === 't' && this._currentTab === 'energy') {
            this._energyPeriod = this._energyPeriod === 'daily' ? 'total' : 'daily';
            this._updateEnergyTab();
            this._applyTheme();
            return Clutter.EVENT_STOP;
        }

        return Clutter.EVENT_PROPAGATE;
    }

    _onMenuOpenStateChanged(isOpen) {
        if (this._destroyed)
            return;

        if (this._focusIdleId) {
            GLib.source_remove(this._focusIdleId);
            this._focusIdleId = 0;
        }

        this._nowSec = Math.floor(Date.now() / 1000);
        this._restartTickTimer(isOpen);

        if (isOpen) {
            this._updateScrollMaxHeight();
            this._service.refreshNow(this._currentTab, true);
            if (this._currentTab === 'settings')
                this._syncConnectionFields();
            this._updateOpenUi();
            this._reconcileLease();

            this._focusIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._focusIdleId = 0;
                if (!this._destroyed && this.menu.isOpen)
                    this.menu.actor.grab_key_focus();
                return GLib.SOURCE_REMOVE;
            });
        } else {
            this._stopLeaseTimer();
            this._service.setDemandLease(null);
        }
    }

    _updateScrollMaxHeight() {
        const monitor = Main.layoutManager.findMonitorForActor(this) || Main.layoutManager.primaryMonitor;
        const topBarH = Main.panel ? Main.panel.height : 32;
        const maxH = monitor ? Math.max(300, Math.min(620, monitor.height - topBarH - 160)) : 560;
        this._scrollView.set_style(`max-height: ${maxH}px;`);
    }

    _restartTickTimer(isOpen) {
        if (this._tickTimerId) {
            GLib.source_remove(this._tickTimerId);
            this._tickTimerId = 0;
        }
        const interval = isOpen ? TICK_OPEN_MS : TICK_CLOSED_MS;
        this._tickTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, interval, () => {
            if (this._destroyed) {
                this._tickTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._nowSec = Math.floor(Date.now() / 1000);
            this._updateBarLabel();
            if (this.menu.isOpen)
                this._updateOpenUi();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopLeaseTimer() {
        if (this._leaseTimerId) {
            GLib.source_remove(this._leaseTimerId);
            this._leaseTimerId = 0;
        }
    }

    _reconcileLease() {
        const cfg = this._effectiveConfig();
        const active = this.menu.isOpen && Boolean(cfg.fastPolling);
        if (!active) {
            this._stopLeaseTimer();
            this._service.setDemandLease(null);
            return;
        }

        this._service.setDemandLease(this._currentTab);
        if (!this._leaseTimerId) {
            this._leaseTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, LEASE_HEARTBEAT_MS, () => {
                if (this._destroyed || !this.menu.isOpen || !this._effectiveConfig().fastPolling) {
                    this._leaseTimerId = 0;
                    return GLib.SOURCE_REMOVE;
                }
                this._service.setDemandLease(this._currentTab);
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _updateBarLabel() {
        const snap = this._service.getSnapshot();
        const statusInfo = Model.overallStatus(snap, this._nowSec);
        const text = (statusInfo.ok ? '' : '⚠ ') + Model.formatBar(snap, this._nowSec);
        this._barLabel.set_text(text);

        const pal = this._palette();
        const fontCss = `font-family: "${pal.fontFamily}";`;
        if (statusInfo.ok) {
            this._barLabel.set_style(fontCss);
        } else {
            this._barLabel.set_style(`${fontCss} color: ${pal.urgent};`);
        }
    }

    _updateHeaderStatus() {
        const snap = this._service.getSnapshot();
        const statusInfo = Model.overallStatus(snap, this._nowSec);
        const pal = this._palette();

        this._statusLabel.set_text(Model.formatUpdatedStatus(statusInfo, snap, this._nowSec));
        this._statusLabel.set_style(
            `font-family: "${pal.fontFamily}"; font-size: 12px; color: ${statusInfo.ok ? pal.muted : pal.urgent};`
        );
    }

    _updateOpenUi() {
        const snap = this._service.getSnapshot();
        this._rebuildTabBar(snap);
        this._showActiveTabPage();
        this._updateHeaderStatus();
        this._updateActiveTab();
    }

    _updateActiveTab() {
        switch (this._currentTab) {
        case 'flows':
            this._updateFlowsTab();
            break;
        case 'history':
            this._updateHistoryTab();
            break;
        case 'batt':
            this._updateBattTab();
            break;
        case 'prod':
        case 'bank':
        case 'grid':
            this._updateOverviewTab(this._currentTab);
            break;
        case 'energy':
            this._updateEnergyTab();
            break;
        case 'settings':
            this._updateSettingsTab();
            break;
        }
    }

    _packPowerText(snap, unitNum) {
        const v = Model.anyVal(snap, `sbs_${unitNum}_voltage`, this._nowSec);
        const c = Model.anyVal(snap, `sbs_${unitNum}_current`, this._nowSec);
        if (!Model.isFiniteNum(v) || !Model.isFiniteNum(c))
            return '—';
        return Model.fmtWatts(v * c);
    }

    _rebuildFlowsSbs(snap, sbs) {
        const key = sbs.join(',');
        const layout = Charts.FLOW_LAYOUT(BOARD_WIDTH, sbs.length);

        this._flowBoard.set_height(layout.height);
        this._flowCanvas.set_size(BOARD_WIDTH, layout.height);

        const posMap = [
            ['mppt1', layout.mppt1Rect],
            ['solar', layout.solarRect],
            ['mppt2', layout.mppt2Rect],
            ['bat', layout.batRect],
            ['hub', layout.hubRect],
            ['grid', layout.gridRect],
            ['home', layout.homeRect],
        ];
        for (const [k, rect] of posMap) {
            this._flowCards[k].card.set_position(rect.x, rect.y);
            this._flowCards[k].card.set_size(rect.w, rect.h);
        }

        if (key !== this._lastSbsFlowsKey) {
            this._lastSbsFlowsKey = key;
            for (const old of this._flowSbsCards)
                old.card.destroy();
            this._flowSbsCards = [];

            for (let i = 0; i < sbs.length; i++) {
                const u = sbs[i];
                const rect = layout.sbsRects[i];
                const cardRef = this._makeDiagramCard(rect, [
                    { key: 'title', text: `Bat ${i + 1}` },
                    { key: 'soc', text: '—' },
                    { key: 'sub', text: '— · —' },
                ]);
                this._flowBoard.add_child(cardRef.card);
                this._flowSbsCards.push({ unit: u, ...cardRef });
            }
            this._styleFlowsCards(this._palette(), snap);
        }
    }

    _updateFlowsTab() {
        const snap = this._service.getSnapshot();
        const pal = this._palette();
        const sbs = Model.detectModules(snap);

        this._rebuildFlowsSbs(snap, sbs);

        const pv = Model.freshVal(snap, 'sg_total_dc_power', this._nowSec);
        const mppt1 = Model.anyVal(snap, 'sg_mppt1_power', this._nowSec);
        const mppt2 = Model.anyVal(snap, 'sg_mppt2_power', this._nowSec);
        const batVal = Model.freshVal(snap, 'sg_battery_power', this._nowSec) || 0;
        const socVal = Model.freshVal(snap, 'sg_battery_level', this._nowSec);
        const load = Model.freshVal(snap, 'sg_load_power', this._nowSec);
        const gridVal = Model.freshVal(snap, 'sg_battery_export_power_raw', this._nowSec) || 0;
        const modelStr = Model.anyVal(snap, 'sg_device_type', this._nowSec);
        const invTemp = Model.anyVal(snap, 'sg_inverter_temperature', this._nowSec);

        this._flowCards.mppt1.value.set_text(Model.fmtWatts(mppt1));
        this._flowCards.solar.value.set_text(Model.fmtWatts(pv));
        this._flowCards.mppt2.value.set_text(Model.fmtWatts(mppt2));

        this._flowCards.bat.title.set_text(`BATTERY · ${socVal !== null ? `${Model.fmtNum(socVal, 0)}%` : '—'}`);
        this._flowCards.bat.value.set_text(batVal === 0 ? '0 W' : Model.fmtWatts(Math.abs(batVal)));
        this._flowCards.bat.sub.set_text(batVal > 10 ? 'Discharging' : (batVal < -10 ? 'Charging' : 'Idle'));

        this._flowCards.hub.title.set_text(modelStr || 'Sungrow');
        this._flowCards.hub.sub.set_text(Model.fmtValue('sg_inverter_temperature', invTemp));

        this._flowCards.grid.value.set_text(gridVal === 0 ? '0 W' : Model.fmtWatts(Math.abs(gridVal)));
        this._flowCards.grid.sub.set_text(gridVal > 10 ? 'Exporting' : (gridVal < -10 ? 'Importing' : 'Balanced'));

        this._flowCards.home.value.set_text(Model.fmtWatts(load));

        for (const mod of this._flowSbsCards) {
            const modSoc = Model.anyVal(snap, `sbs_${mod.unit}_soc`, this._nowSec);
            const modTemp = Model.anyVal(snap, `sbs_${mod.unit}_temperature`, this._nowSec);
            mod.soc.set_text(modSoc !== null ? `${Model.fmtNum(modSoc, 1)}%` : '—');
            const tempTxt = modTemp !== null ? `${Model.fmtNum(modTemp, 1)}°` : '—';
            mod.sub.set_text(`${this._packPowerText(snap, mod.unit)} · ${tempTxt}`);
        }

        const dailyPv = Model.anyVal(snap, 'sg_daily_pv_generation', this._nowSec);
        const gridVolt = Model.anyVal(snap, 'sg_phase_a_voltage', this._nowSec);
        const gridFreq = Model.anyVal(snap, 'sg_grid_frequency', this._nowSec);
        this._flowStrip[0].valLbl.set_text(Model.fmtEnergy(dailyPv));
        this._flowStrip[1].valLbl.set_text(Model.fmtValue('sg_phase_a_voltage', gridVolt));
        this._flowStrip[2].valLbl.set_text(Model.fmtValue('sg_grid_frequency', gridFreq));

        this._styleFlowsCards(pal, snap);
        this._flowCanvas.queue_repaint();
    }

    _updateHistoryTab() {
        const hs = Model.historyStats(this._service.getHistory(), this._nowSec);
        this._historyStrip[0].valLbl.set_text(hs.peakPv);
        this._historyStrip[1].valLbl.set_text(hs.peakLoad);
        this._historyStrip[2].valLbl.set_text(hs.socRange);
        this._historyStrip[3].valLbl.set_text(hs.samplesText);
        this._historyCanvas.queue_repaint();
    }

    _rebuildBattCards(sbs) {
        const key = sbs.join(',');
        if (key === this._lastSbsBattKey)
            return;
        this._lastSbsBattKey = key;

        this._battContainer.destroy_all_children();
        this._battCards = [];

        for (let i = 0; i < sbs.length; i += 2) {
            const row = new St.BoxLayout({
                orientation: Clutter.Orientation.HORIZONTAL,
                width: BOARD_WIDTH,
                style: 'spacing: 8px;',
            });
            row.layout_manager.homogeneous = true;
            this._battContainer.add_child(row);

            for (let colIdx = 0; colIdx < 2; colIdx++) {
                const idx = i + colIdx;
                if (idx >= sbs.length) {
                    row.add_child(new St.Widget({ x_expand: true }));
                    continue;
                }
                const u = sbs[idx];
                const card = new St.BoxLayout({
                    style_class: 'sungrow-card',
                    orientation: Clutter.Orientation.VERTICAL,
                    x_expand: true,
                    style: 'spacing: 6px; padding: 8px 10px;',
                });

                const topRow = new St.BoxLayout({
                    orientation: Clutter.Orientation.HORIZONTAL,
                    x_expand: true,
                });
                const titleLbl = new St.Label({ text: `Battery ${idx + 1}`, x_expand: true });
                const socLbl = new St.Label({ text: '—' });
                topRow.add_child(titleLbl);
                topRow.add_child(socLbl);
                card.add_child(topRow);

                const barArea = new St.DrawingArea({
                    height: 8,
                    x_expand: true,
                });
                const entry = { unit: u, card, titleLbl, socLbl, barArea, socVal: null, kvRows: [] };
                barArea.connect('repaint', (area) => {
                    const cr = area.get_context();
                    const [w, h] = area.get_surface_size();
                    const pal = this._palette();
                    const ratio = entry.socVal !== null ? entry.socVal / 100 : 0;
                    Charts.drawProgressBar(cr, w, h, this._rgbaCss(pal.muted, 0.35), pal.batCharge, ratio);
                    cr.$dispose();
                });
                card.add_child(barArea);

                for (const labelText of ['Voltage', 'Current', 'Temperature', 'Health (SoH)']) {
                    const r = new St.BoxLayout({
                        orientation: Clutter.Orientation.HORIZONTAL,
                        x_expand: true,
                    });
                    const lbl = new St.Label({ text: labelText, x_expand: true });
                    const val = new St.Label({ text: '—' });
                    r.add_child(lbl);
                    r.add_child(val);
                    card.add_child(r);
                    entry.kvRows.push({ lbl, val });
                }

                row.add_child(card);
                this._battCards.push(entry);
            }
        }
        this._styleBattCards(this._palette());
    }

    _updateBattTab() {
        const snap = this._service.getSnapshot();
        const sbs = Model.detectModules(snap);
        this._rebuildBattCards(sbs);

        for (const entry of this._battCards) {
            const pfx = `sbs_${entry.unit}_`;
            const soc = Model.anyVal(snap, `${pfx}soc`, this._nowSec);
            const volt = Model.anyVal(snap, `${pfx}voltage`, this._nowSec);
            const curr = Model.anyVal(snap, `${pfx}current`, this._nowSec);
            const temp = Model.anyVal(snap, `${pfx}temperature`, this._nowSec);
            const soh = Model.anyVal(snap, `${pfx}soh`, this._nowSec);

            entry.socVal = soc;
            entry.socLbl.set_text(soc !== null ? `${Model.fmtNum(soc, 1)}%` : '—');
            entry.kvRows[0].val.set_text(volt !== null ? `${Model.fmtNum(volt, 1)} V` : '—');
            entry.kvRows[1].val.set_text(curr !== null ? `${Model.fmtNum(curr, 1)} A` : '—');
            entry.kvRows[2].val.set_text(temp !== null ? `${Model.fmtNum(temp, 1)} °C` : '—');
            entry.kvRows[3].val.set_text(soh !== null ? `${Model.fmtNum(soh, 0)}%` : '—');
            entry.barArea.queue_repaint();
        }
    }

    _updateOverviewTab(tabId) {
        const ref = this._overviewRefs[tabId];
        if (!ref)
            return;
        const snap = this._service.getSnapshot();
        ref.primaryLbl.set_text(Model.fmtValue(ref.spec.primary, Model.anyVal(snap, ref.spec.primary, this._nowSec)));

        for (const dc of ref.detailCards) {
            for (const f of dc.fields)
                f.val.set_text(Model.fmtValue(f.key, Model.anyVal(snap, f.key, this._nowSec)));
        }
    }

    _updateEnergyTab() {
        const snap = this._service.getSnapshot();
        const pal = this._palette();
        const ev = Model.energyView(snap, this._nowSec, this._energyPeriod);

        this._energyCards.solar.value.set_text(Model.fmtEnergy(ev.pv));
        this._energyCards.solar.sub.set_text(`Direct: ${Model.fmtEnergy(ev.direct)}`);

        this._energyCards.bat.leftVal.set_text(Model.fmtEnergy(ev.batCharge));
        this._energyCards.bat.rightVal.set_text(Model.fmtEnergy(ev.batDischarge));
        this._energyCards.bat.subLbl.set_text(`From PV: ${Model.fmtEnergy(ev.batChargePv)}`);

        this._energyCards.hub.title.set_text(Model.anyVal(snap, 'sg_device_type', this._nowSec) || 'Sungrow');
        this._energyCards.hub.sub.set_text(ev.selfSufficiencySub);

        this._energyCards.grid.leftVal.set_text(Model.fmtEnergy(ev.gridExport));
        this._energyCards.grid.rightVal.set_text(Model.fmtEnergy(ev.gridImport));
        this._energyCards.grid.subLbl.set_text(`From PV: ${Model.fmtEnergy(ev.gridExportPv)}`);

        this._energyCards.home.value.set_text(Model.fmtEnergy(ev.consumed));
        this._energyCards.home.sub.set_text(`Direct PV: ${Model.fmtEnergy(ev.direct)}`);

        this._pvSplitCard.legs[0].lbl.set_text(ev.pvSplit.aText);
        this._pvSplitCard.legs[1].lbl.set_text(ev.pvSplit.bText);
        this._pvSplitCard.legs[2].lbl.set_text(ev.pvSplit.cText);

        this._homeSplitCard.legs[0].lbl.set_text(ev.homeSplit.aText);
        this._homeSplitCard.legs[1].lbl.set_text(ev.homeSplit.bText);
        this._homeSplitCard.legs[2].lbl.set_text(ev.homeSplit.cText);

        this._energyStrip[0].valLbl.set_text(ev.selfSufficiencyPct);
        this._energyStrip[1].valLbl.set_text(ev.selfConsumptionPct);
        this._energyStrip[2].valLbl.set_text(ev.netGridText);

        this._styleEnergyCards(pal, ev);
        this._energyCanvas.queue_repaint();
        this._pvSplitCard.barArea.queue_repaint();
        this._homeSplitCard.barArea.queue_repaint();
    }

    _updateSettingsTab() {
        const cfg = this._effectiveConfig();
        const snap = this._service.getSnapshot();
        const pal = this._palette();

        for (const [key, sw] of Object.entries(this._switches)) {
            const on = Boolean(cfg[key]);
            sw.checked = on;
            sw.track.x_align = on ? Clutter.ActorAlign.END : Clutter.ActorAlign.START;
            sw.track.set_style(
                on
                    ? `background-color: ${pal.accent}; border-color: ${pal.accent};`
                    : `background-color: ${pal.elevatedBg}; border-color: ${pal.border};`
            );
            sw.knob.set_style(`background-color: ${on ? pal.accentFg : pal.fg};`);
        }

        const invVals = [
            Model.fmtValue('sg_device_type', Model.anyVal(snap, 'sg_device_type', this._nowSec)),
            Model.fmtValue('sg_inverter_state', Model.anyVal(snap, 'sg_inverter_state', this._nowSec)),
            `${Model.fmtValue('sg_inverter_temperature', Model.anyVal(snap, 'sg_inverter_temperature', this._nowSec))} · ${Model.fmtValue('sg_inverter_rated_output', Model.anyVal(snap, 'sg_inverter_rated_output', this._nowSec))}`,
            Model.fmtValue('sg_inverter_firmware_version', Model.anyVal(snap, 'sg_inverter_firmware_version', this._nowSec)),
            Model.fmtValue('sg_communication_module_firmware_version', Model.anyVal(snap, 'sg_communication_module_firmware_version', this._nowSec)),
        ];
        for (let i = 0; i < this._invInfoCard.rows.length; i++)
            this._invInfoCard.rows[i].val.set_text(invVals[i]);

        const emsVals = [
            Model.fmtValue('sg_ems_mode_selection_raw', Model.anyVal(snap, 'sg_ems_mode_selection_raw', this._nowSec)),
            `${Model.fmtValue('uid_sg_battery_min_soc', Model.anyVal(snap, 'uid_sg_battery_min_soc', this._nowSec))} – ${Model.fmtValue('uid_sg_battery_max_soc', Model.anyVal(snap, 'uid_sg_battery_max_soc', this._nowSec))}`,
            Model.fmtValue('sg_battery_reserved_soc_for_backup', Model.anyVal(snap, 'sg_battery_reserved_soc_for_backup', this._nowSec)),
            `${Model.fmtValue('sg_battery_max_charge_power', Model.anyVal(snap, 'sg_battery_max_charge_power', this._nowSec))} / ${Model.fmtValue('sg_battery_max_discharge_power', Model.anyVal(snap, 'sg_battery_max_discharge_power', this._nowSec))}`,
            Model.fmtValue('sg_export_power_limit', Model.anyVal(snap, 'sg_export_power_limit', this._nowSec)),
        ];
        for (let i = 0; i < this._emsInfoCard.rows.length; i++)
            this._emsInfoCard.rows[i].val.set_text(emsVals[i]);

        this._updateSaveButtonStyle();
    }

    _styleTabBar(pal) {
        const fontCss = `font-family: "${pal.fontFamily}";`;
        for (const [id, btn] of this._tabButtons.entries()) {
            const active = id === this._currentTab;
            btn.set_style(
                active
                    ? `${fontCss} background-color: ${pal.accent}; color: ${pal.accentFg}; font-weight: 700; border-color: transparent;`
                    : `${fontCss} background-color: transparent; color: ${pal.fg}; font-weight: 500; border-color: transparent;`
            );
        }
    }

    _styleFlowsCards(pal, snap) {
        const fontCss = `font-family: "${pal.fontFamily}";`;
        const batVal = Model.freshVal(snap, 'sg_battery_power', this._nowSec) || 0;
        const gridVal = Model.freshVal(snap, 'sg_battery_export_power_raw', this._nowSec) || 0;
        const batCol = batVal > 10 ? pal.batDischarge : pal.batCharge;
        const gridCol = gridVal > 10 ? pal.gridExport : pal.gridImport;

        const styleCard = (ref, col, valSize) => {
            ref.card.set_style(`background-color: ${this._tintFill(pal, col)}; border-color: ${this._tintBorder(pal, col)};`);
            ref.title.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${col};`);
            if (ref.value)
                ref.value.set_style(`${fontCss} font-size: ${valSize}px; font-weight: 700; color: ${pal.text}; font-feature-settings: "tnum";`);
            if (ref.sub)
                ref.sub.set_style(`${fontCss} font-size: 11px; color: ${pal.muted};`);
        };

        styleCard(this._flowCards.mppt1, pal.solar, 12);
        styleCard(this._flowCards.solar, pal.solar, 15);
        styleCard(this._flowCards.mppt2, pal.solar, 12);
        styleCard(this._flowCards.bat, batCol, 15);
        styleCard(this._flowCards.grid, gridCol, 15);
        styleCard(this._flowCards.home, pal.house, 15);

        this._flowCards.hub.card.set_style(`background-color: ${pal.bg}; border-color: ${this._tintBorder(pal, pal.accent)};`);
        this._flowCards.hub.title.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${pal.accent};`);
        this._flowCards.hub.sub.set_style(`${fontCss} font-size: 11px; color: ${pal.muted};`);

        for (const mod of this._flowSbsCards) {
            mod.card.set_style(`background-color: ${this._tintFill(pal, pal.batCharge)}; border-color: ${pal.border};`);
            mod.title.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${pal.batCharge};`);
            mod.soc.set_style(`${fontCss} font-size: 12px; font-weight: 700; color: ${pal.text}; font-feature-settings: "tnum";`);
            mod.sub.set_style(`${fontCss} font-size: 11px; color: ${pal.muted};`);
        }
    }

    _styleBattCards(pal) {
        const fontCss = `font-family: "${pal.fontFamily}";`;
        for (const entry of this._battCards) {
            entry.card.set_style(`background-color: ${pal.cardBg}; border-color: ${pal.border}; padding: 8px 10px;`);
            entry.titleLbl.set_style(`${fontCss} font-size: 13px; font-weight: 700; color: ${pal.accent};`);
            entry.socLbl.set_style(`${fontCss} font-size: 13px; font-weight: 700; color: ${pal.text}; font-feature-settings: "tnum";`);
            for (const r of entry.kvRows) {
                r.lbl.set_style(`${fontCss} font-size: 12px; color: ${pal.muted};`);
                r.val.set_style(`${fontCss} font-size: 12px; color: ${pal.text}; font-feature-settings: "tnum";`);
            }
        }
    }

    _styleEnergyCards(pal, ev) {
        const fontCss = `font-family: "${pal.fontFamily}";`;
        const gridExp = Model.isFiniteNum(ev.gridExport) ? ev.gridExport : 0;
        const gridImp = Model.isFiniteNum(ev.gridImport) ? ev.gridImport : 0;
        const gridCol = gridExp >= gridImp ? pal.gridExport : pal.gridImport;

        const styleSingle = (ref, col) => {
            ref.card.set_style(`background-color: ${this._tintFill(pal, col)}; border-color: ${this._tintBorder(pal, col)};`);
            ref.title.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${col};`);
            ref.value.set_style(`${fontCss} font-size: 15px; font-weight: 700; color: ${pal.text}; font-feature-settings: "tnum";`);
            ref.sub.set_style(`${fontCss} font-size: 11px; color: ${pal.muted};`);
        };

        styleSingle(this._energyCards.solar, pal.solar);
        styleSingle(this._energyCards.home, pal.house);

        this._energyCards.hub.card.set_style(`background-color: ${pal.bg}; border-color: ${this._tintBorder(pal, pal.accent)};`);
        this._energyCards.hub.title.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${pal.accent};`);
        this._energyCards.hub.sub.set_style(`${fontCss} font-size: 11px; color: ${pal.muted};`);

        const styleDual = (ref, borderCol, leftCol, rightCol) => {
            ref.card.set_style(`background-color: ${this._tintFill(pal, borderCol)}; border-color: ${this._tintBorder(pal, borderCol)}; padding: 7px 8px;`);
            ref.titleLbl.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${borderCol};`);
            ref.leftDir.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${leftCol};`);
            ref.leftVal.set_style(`${fontCss} font-size: 12px; font-weight: 700; color: ${pal.text}; font-feature-settings: "tnum";`);
            ref.rightDir.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${rightCol};`);
            ref.rightVal.set_style(`${fontCss} font-size: 12px; font-weight: 700; color: ${pal.text}; font-feature-settings: "tnum";`);
            ref.subLbl.set_style(`${fontCss} font-size: 11px; color: ${pal.muted};`);
        };

        styleDual(this._energyCards.bat, pal.batCharge, pal.batCharge, pal.batDischarge);
        styleDual(this._energyCards.grid, gridCol, pal.gridExport, pal.gridImport);

        for (const [id, btn] of Object.entries(this._periodPills)) {
            const active = id === this._energyPeriod;
            btn.set_style(
                active
                    ? `${fontCss} background-color: ${pal.accent}; color: ${pal.accentFg}; border-color: ${pal.accent}; font-weight: 700;`
                    : `${fontCss} background-color: ${pal.elevatedBg}; color: ${pal.fg}; border-color: ${pal.border}; font-weight: 500;`
            );
        }
    }

    _updateSaveButtonStyle() {
        if (!this._saveBtn)
            return;
        const pal = this._palette();
        const fontCss = `font-family: "${pal.fontFamily}";`;
        const highlighted = this._isConnectionDirty() || this._savedFlash;
        this._saveBtn.set_style(
            highlighted
                ? `${fontCss} background-color: ${pal.accent}; color: ${pal.accentFg}; border-color: ${pal.accent};`
                : `${fontCss} background-color: ${pal.elevatedBg}; color: ${pal.fg}; border-color: ${pal.border};`
        );
    }

    _applyTheme() {
        const pal = this._palette();
        const fontCss = `font-family: "${pal.fontFamily}";`;

        this._popoverBox.set_style(
            `${fontCss} background-color: ${pal.bg}; color: ${pal.fg}; border-color: ${pal.border}; spacing: 10px;`
        );
        this._titleLabel.set_style(`${fontCss} font-size: 15px; font-weight: 700; color: ${pal.accent};`);
        this._versionLabel.set_style(`${fontCss} font-size: 12px; color: ${pal.muted};`);
        this._refreshBtn.set_style(
            `${fontCss} background-color: ${pal.elevatedBg}; color: ${pal.fg}; border-color: ${pal.border};`
        );
        this._divider.set_style(`background-color: ${pal.divider};`);

        this._styleTabBar(pal);
        this._updateBarLabel();
        this._updateHeaderStatus();

        // Strips
        for (const strip of [this._flowStrip, this._historyStrip, this._energyStrip]) {
            for (const item of strip) {
                item.card.set_style(`background-color: ${pal.cardBg}; border-color: ${pal.border};`);
                item.titleLbl.set_style(`${fontCss} font-size: 11px; color: ${pal.muted};`);
                item.valLbl.set_style(`${fontCss} font-size: 13px; font-weight: 700; color: ${pal.text}; font-feature-settings: "tnum";`);
            }
        }

        // Flows & Energy
        const snap = this._service.getSnapshot();
        this._styleFlowsCards(pal, snap);
        const ev = Model.energyView(snap, this._nowSec, this._energyPeriod);
        this._styleEnergyCards(pal, ev);

        // History pills
        this._historyHeading.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${pal.accent};`);
        const seriesState = {
            pv: this._showPvSeries,
            load: this._showLoadSeries,
            soc: this._showSocSeries,
        };
        for (const [id, btn] of Object.entries(this._seriesPills)) {
            const active = seriesState[id];
            btn.set_style(
                active
                    ? `${fontCss} background-color: ${pal.accent}; color: ${pal.accentFg}; border-color: ${pal.accent}; font-weight: 700;`
                    : `${fontCss} background-color: ${pal.elevatedBg}; color: ${pal.fg}; border-color: ${pal.border}; font-weight: 500;`
            );
        }

        // Batt cards
        this._styleBattCards(pal);

        // Overview tabs
        for (const ref of Object.values(this._overviewRefs)) {
            ref.heroCard.set_style(
                `background-color: ${this._tintFill(pal, pal.accent)}; border-color: ${this._tintBorder(pal, pal.accent)}; spacing: 2px; padding: 10px 12px;`
            );
            ref.headingLbl.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${pal.accent};`);
            ref.primaryLbl.set_style(`${fontCss} font-size: 22px; font-weight: 700; color: ${pal.text}; font-feature-settings: "tnum";`);
            ref.captionLbl.set_style(`${fontCss} font-size: 12px; color: ${pal.muted};`);
            for (const dc of ref.detailCards) {
                dc.card.set_style(`background-color: ${pal.cardBg}; border-color: ${pal.border}; spacing: 5px; padding: 10px 12px;`);
                dc.title.set_style(`${fontCss} font-size: 13px; font-weight: 700; color: ${pal.fg};`);
                for (const f of dc.fields) {
                    f.lbl.set_style(`${fontCss} font-size: 12px; color: ${pal.muted};`);
                    f.val.set_style(`${fontCss} font-size: 12px; font-weight: 700; color: ${pal.text}; font-feature-settings: "tnum";`);
                }
            }
        }

        // Energy split cards
        this._energyHeading.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${pal.accent};`);
        const styleSplit = (cardRef, cols) => {
            cardRef.card.set_style(`background-color: ${pal.cardBg}; border-color: ${pal.border}; spacing: 5px; padding: 8px 10px;`);
            cardRef.titleLbl.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${pal.accent};`);
            for (let i = 0; i < 3; i++) {
                cardRef.legs[i].dot.set_style(`background-color: ${cols[i]};`);
                cardRef.legs[i].lbl.set_style(`${fontCss} font-size: 11px; color: ${pal.muted};`);
            }
        };
        styleSplit(this._pvSplitCard, [pal.house, pal.batCharge, pal.gridExport]);
        styleSplit(this._homeSplitCard, [pal.solar, pal.batDischarge, pal.gridImport]);

        // Settings tab
        this._connCard.set_style(`background-color: ${pal.cardBg}; border-color: ${pal.border}; spacing: 6px; padding: 8px 10px;`);
        this._connHeading.set_style(`${fontCss} font-size: 13px; font-weight: 700; color: ${pal.fg};`);
        this._ipLabel.set_style(`${fontCss} font-size: 12px; color: ${pal.muted};`);
        this._portLabel.set_style(`${fontCss} font-size: 12px; color: ${pal.muted};`);
        this._unitLabel.set_style(`${fontCss} font-size: 12px; color: ${pal.muted};`);
        const entryCss = `${fontCss} background-color: ${pal.inputBg}; color: ${pal.text}; border-color: ${pal.border}; selection-background-color: ${pal.accent}; selected-color: ${pal.accentFg};`;
        this._ipEntry.set_style(entryCss);
        this._portEntry.set_style(entryCss);
        this._unitEntry.set_style(entryCss);
        this._fastLabel.set_style(`${fontCss} font-size: 12px; color: ${pal.fg};`);

        this._notifCard.set_style(`background-color: ${pal.cardBg}; border-color: ${pal.border}; spacing: 5px; padding: 8px 10px;`);
        this._notifHeading.set_style(`${fontCss} font-size: 13px; font-weight: 700; color: ${pal.fg};`);
        for (const nr of this._notifRows) {
            nr.titleLbl.set_style(`${fontCss} font-size: 12px; color: ${pal.fg};`);
            nr.descLbl.set_style(`${fontCss} font-size: 11px; color: ${pal.muted};`);
        }

        for (const ro of [this._invInfoCard, this._emsInfoCard]) {
            ro.card.set_style(`background-color: ${pal.cardBg}; border-color: ${pal.border}; spacing: 4px; padding: 8px 10px;`);
            ro.heading.set_style(`${fontCss} font-size: 13px; font-weight: 700; color: ${pal.fg};`);
            for (const r of ro.rows) {
                r.lbl.set_style(`${fontCss} font-size: 11px; color: ${pal.muted};`);
                r.val.set_style(`${fontCss} font-size: 11px; font-weight: 700; color: ${pal.text};`);
            }
        }

        this._updateSettingsTab();

        // Queue Cairo repaints
        this._flowCanvas?.queue_repaint();
        this._historyCanvas?.queue_repaint();
        this._energyCanvas?.queue_repaint();
        this._pvSplitCard?.barArea.queue_repaint();
        this._homeSplitCard?.barArea.queue_repaint();
        for (const entry of this._battCards)
            entry.barArea.queue_repaint();
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        for (const field of ['_tickTimerId', '_leaseTimerId', '_savedFlashTimerId', '_focusIdleId']) {
            if (this[field]) {
                GLib.source_remove(this[field]);
                this[field] = 0;
            }
        }

        if (this._serviceSignalId && this._service) {
            this._service.disconnectChanged(this._serviceSignalId);
            this._serviceSignalId = 0;
        }
        if (this._themeSignalId && this._themeManager) {
            this._themeManager.disconnectChanged(this._themeSignalId);
            this._themeSignalId = 0;
        }
        if (this._menuOpenSignalId && this.menu) {
            this.menu.disconnect(this._menuOpenSignalId);
            this._menuOpenSignalId = 0;
        }
        if (this._menuKeySignalId && this.menu?.actor) {
            this.menu.actor.disconnect(this._menuKeySignalId);
            this._menuKeySignalId = 0;
        }
        if (this._middleClickGesture) {
            this._middleClickGesture.cancel?.();
            this.remove_action?.(this._middleClickGesture);
            this._middleClickGesture = null;
        }

        this._service = null;
        this._themeManager = null;
        this._openPrefsFn = null;

        super.destroy();
    }
});
