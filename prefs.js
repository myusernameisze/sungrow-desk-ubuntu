import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';
import * as Model from './lib/model.js';

const HOST_RE = /^[A-Za-z0-9.:_-]{1,253}$/;

function _loadFileUtf8(file, cancellable) {
    return new Promise((resolve, reject) => {
        file.load_contents_async(cancellable, (obj, res) => {
            try {
                const [, contents] = obj.load_contents_finish(res);
                resolve(new TextDecoder('utf-8').decode(contents));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function _runCtlSet(ctlPath, configPath, args, cancellable) {
    return new Promise((resolve) => {
        try {
            const launcher = Gio.SubprocessLauncher.new(Gio.SubprocessFlags.STDERR_PIPE);
            launcher.setenv('SUNGROW_CONFIG', configPath, true);
            const proc = launcher.spawnv(['/usr/bin/python3', '-B', ctlPath, 'set', ...args]);
            proc.communicate_utf8_async(null, cancellable, (obj, res) => {
                try {
                    const [, , stderr] = obj.communicate_utf8_finish(res);
                    resolve({
                        ok: obj.get_successful(),
                        error: (stderr || '').trim(),
                    });
                } catch (e) {
                    resolve({ ok: false, error: e.message });
                }
            });
        } catch (e) {
            resolve({ ok: false, error: e.message });
        }
    });
}

function _validateSbsUnits(raw) {
    const trimmed = raw.trim();
    if (!trimmed)
        return { ok: true, value: '' };
    const seen = [];
    for (const part of trimmed.split(',')) {
        const s = part.trim();
        if (!/^\d+$/.test(s))
            return { ok: false, error: `Invalid SBS unit ID: ${s || '(empty)'}` };
        const n = parseInt(s, 10);
        if (n < 1 || n > 247)
            return { ok: false, error: `SBS unit ID out of range (1–247): ${n}` };
        if (!seen.includes(String(n)))
            seen.push(String(n));
    }
    return { ok: true, value: seen.join(',') };
}

export default class SungrowDeskPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const ctlPath = GLib.build_filenamev([this.path, 'collector', 'ctl.py']);
        const configDir = GLib.build_filenamev([GLib.get_home_dir(), '.config', 'sungrow-desk']);
        const configPath = GLib.build_filenamev([configDir, 'config.env']);
        GLib.mkdir_with_parents(configDir, 0o700);

        const cancellable = new Gio.Cancellable();
        let closed = false;
        let syncing = false;
        let lastApplied = null;
        let saveChain = Promise.resolve();

        const page = new Adw.PreferencesPage({
            title: 'Sungrow Desk',
            icon_name: 'weather-clear-symbolic',
        });

        // Group 1: Connection & polling
        const connGroup = new Adw.PreferencesGroup({
            title: 'Connection &amp; polling',
            description: 'Local read-only Modbus TCP connection to Sungrow WiNet-S / LAN port',
        });

        const hostRow = new Adw.EntryRow({
            title: 'Inverter IP / Host',
        });
        connGroup.add(hostRow);

        const portRow = Adw.SpinRow.new_with_range(1, 65535, 1);
        portRow.set_title('Modbus TCP Port');
        portRow.set_digits(0);
        portRow.set_value(502);
        connGroup.add(portRow);

        const unitIdRow = Adw.SpinRow.new_with_range(0, 247, 1);
        unitIdRow.set_title('Inverter Unit ID');
        unitIdRow.set_subtitle('Modbus slave ID (0 = auto-detect)');
        unitIdRow.set_digits(0);
        unitIdRow.set_value(0);
        connGroup.add(unitIdRow);

        const sbsUnitsRow = new Adw.EntryRow({
            title: 'SBS050 Battery Unit IDs',
            tooltip_text: 'Comma-separated unit IDs (e.g. 5,6,7,8) or empty to disable',
        });
        connGroup.add(sbsUnitsRow);

        const saveBtn = new Gtk.Button({
            label: 'Save',
            css_classes: ['suggested-action'],
            valign: Gtk.Align.CENTER,
        });
        const saveRow = new Adw.ActionRow({
            title: 'Save connection settings',
            activatable_widget: saveBtn,
        });
        saveRow.add_suffix(saveBtn);
        connGroup.add(saveRow);

        const fastPollingRow = new Adw.SwitchRow({
            title: 'Fast polling while open (500 ms)',
            subtitle: 'Poll visible tab registers every 500 ms while the panel is open',
        });
        connGroup.add(fastPollingRow);

        page.add(connGroup);

        // Group 2: Notifications
        const notifyGroup = new Adw.PreferencesGroup({
            title: 'Notifications',
        });

        const notifyFaultRow = new Adw.SwitchRow({
            title: 'Inverter fault or derating',
            subtitle: 'Fault, stop, or derating',
        });
        notifyGroup.add(notifyFaultRow);

        const notifyOffGridRow = new Adw.SwitchRow({
            title: 'Off-grid / blackout transition',
            subtitle: 'Grid loss and restore',
        });
        notifyGroup.add(notifyOffGridRow);

        const notifyLowBatRow = new Adw.SwitchRow({
            title: 'Low battery alert',
            subtitle: 'At reserve threshold',
        });
        notifyGroup.add(notifyLowBatRow);

        page.add(notifyGroup);
        window.add(page);

        const showToast = (title) => {
            if (!closed)
                window.add_toast(new Adw.Toast({ title }));
        };

        const queueSet = (args, toastOnSuccess = null) => {
            const run = async () => {
                if (closed)
                    return;
                const res = await _runCtlSet(ctlPath, configPath, args, cancellable);
                if (closed)
                    return;
                if (res.ok) {
                    if (toastOnSuccess)
                        showToast(toastOnSuccess);
                } else {
                    showToast(res.error || 'Failed to save configuration');
                }
            };
            saveChain = saveChain.then(run, run);
        };

        const bindSwitchFlag = (row, flag) => {
            row.connect('notify::active', () => {
                if (syncing || closed)
                    return;
                queueSet([flag, row.get_active() ? '1' : '0']);
            });
        };

        bindSwitchFlag(fastPollingRow, '--fast-polling');
        bindSwitchFlag(notifyFaultRow, '--notify-fault');
        bindSwitchFlag(notifyOffGridRow, '--notify-offgrid');
        bindSwitchFlag(notifyLowBatRow, '--notify-low-bat');

        saveBtn.connect('clicked', () => {
            const host = hostRow.get_text().trim();
            if (!HOST_RE.test(host)) {
                showToast('Enter a valid IP address or hostname');
                return;
            }
            const sbsCheck = _validateSbsUnits(sbsUnitsRow.get_text());
            if (!sbsCheck.ok) {
                showToast(sbsCheck.error);
                return;
            }
            const port = String(Math.round(portRow.get_value()));
            const unitNum = Math.round(unitIdRow.get_value());
            const unitId = unitNum >= 1 && unitNum <= 247 ? String(unitNum) : '';
            queueSet([
                '--host', host,
                '--port', port,
                '--unit-id', unitId,
                '--sbs-units', sbsCheck.value,
            ], 'Saved ✓');
        });

        const applyConfig = (rawText) => {
            const cfg = Model.parseConfigEnv(rawText);
            const effectiveSbs = cfg.hasSbsUnits ? cfg.sbsUnits : '5,6,7,8';
            const parsedPort = parseInt(cfg.port, 10);
            const effectivePort = Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 502;
            const parsedUnit = parseInt(cfg.unitId, 10);
            const effectiveUnit = cfg.hasUnitId && Number.isFinite(parsedUnit) && parsedUnit >= 1 && parsedUnit <= 247 ? parsedUnit : 0;

            syncing = true;
            try {
                // Only overwrite entry/spin widgets when the persisted value itself changed,
                // so toggling switches doesn't discard unsaved text edits.
                if (!lastApplied || cfg.host !== lastApplied.host)
                    hostRow.set_text(cfg.host);
                if (!lastApplied || effectivePort !== lastApplied.effectivePort)
                    portRow.set_value(effectivePort);
                if (!lastApplied || effectiveUnit !== lastApplied.effectiveUnit)
                    unitIdRow.set_value(effectiveUnit);
                if (!lastApplied || effectiveSbs !== lastApplied.effectiveSbs)
                    sbsUnitsRow.set_text(effectiveSbs);

                if (!lastApplied || cfg.fastPolling !== lastApplied.fastPolling)
                    fastPollingRow.set_active(cfg.fastPolling);
                if (!lastApplied || cfg.notifyFault !== lastApplied.notifyFault)
                    notifyFaultRow.set_active(cfg.notifyFault);
                if (!lastApplied || cfg.notifyOffGrid !== lastApplied.notifyOffGrid)
                    notifyOffGridRow.set_active(cfg.notifyOffGrid);
                if (!lastApplied || cfg.notifyLowBattery !== lastApplied.notifyLowBattery)
                    notifyLowBatRow.set_active(cfg.notifyLowBattery);

                lastApplied = {
                    ...cfg,
                    effectivePort,
                    effectiveUnit,
                    effectiveSbs,
                };
            } finally {
                syncing = false;
            }
        };

        let loading = false;
        let reloadPending = false;
        const configFile = Gio.File.new_for_path(configPath);

        const reloadConfig = async () => {
            if (closed)
                return;
            if (loading) {
                reloadPending = true;
                return;
            }
            loading = true;
            try {
                do {
                    reloadPending = false;
                    let rawText = '';
                    try {
                        rawText = await _loadFileUtf8(configFile, cancellable);
                    } catch (e) {
                        if (e.matches && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                            return;
                        if (!e.matches || !e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                            continue;
                        rawText = '';
                    }
                    if (!closed)
                        applyConfig(rawText);
                } while (reloadPending && !closed);
            } finally {
                loading = false;
            }
        };

        const monitor = configFile.monitor_file(Gio.FileMonitorFlags.NONE, cancellable);
        const monitorId = monitor.connect('changed', (_mon, _file, _other, eventType) => {
            if (
                !closed &&
                (eventType === Gio.FileMonitorEvent.CHANGED ||
                 eventType === Gio.FileMonitorEvent.CHANGES_DONE_HINT ||
                 eventType === Gio.FileMonitorEvent.CREATED ||
                 eventType === Gio.FileMonitorEvent.DELETED ||
                 eventType === Gio.FileMonitorEvent.MOVED_IN)
            ) {
                reloadConfig();
            }
        });

        window.connect('close-request', () => {
            closed = true;
            monitor.disconnect(monitorId);
            monitor.cancel();
            cancellable.cancel();
            return false;
        });

        reloadConfig();
    }
}
