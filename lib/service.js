import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import * as Model from './model.js';

const DEFAULT_REFRESH_PULSE_MS = 350;
const RECONCILE_DEBOUNCE_MS = 60;
const RETRY_DELAY_MS = 5000;
const UNCONFIGURED_POLL_MS = 3000;

/**
 * Create a GNOME Shell 51 MessageTray notifier bound to Main and MessageTray.
 * Kept separate so lib/service.js can also run in standalone `gjs -m` tests.
 */
export function createShellNotifier(Main, MessageTray) {
    let cachedSource = null;
    return ({ urgency, title, body }) => {
        if (!cachedSource) {
            cachedSource = new MessageTray.Source({
                title: 'Sungrow Desk',
                iconName: 'weather-clear-symbolic',
            });
            cachedSource.connect('destroy', () => {
                cachedSource = null;
            });
            Main.messageTray.add(cachedSource);
        }
        const notification = new MessageTray.Notification({
            source: cachedSource,
            title,
            body,
            urgency: urgency === 'critical'
                ? MessageTray.Urgency.CRITICAL
                : MessageTray.Urgency.NORMAL,
        });
        cachedSource.addNotification(notification);
    };
}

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

function _waitSubprocess(proc, cancellable) {
    return new Promise((resolve, reject) => {
        proc.wait_async(cancellable, (obj, res) => {
            try {
                obj.wait_finish(res);
                resolve(obj);
            } catch (e) {
                reject(e);
            }
        });
    });
}

function _connectionSignature(cfg) {
    return [
        cfg.host,
        cfg.port,
        cfg.unitId,
        cfg.sbsUnits,
        cfg.hasUnitId,
        cfg.hasSbsUnits,
    ].join('|');
}

function _isRelevantMonitorEvent(eventType) {
    return (
        eventType === Gio.FileMonitorEvent.CHANGED ||
        eventType === Gio.FileMonitorEvent.CHANGES_DONE_HINT ||
        eventType === Gio.FileMonitorEvent.CREATED ||
        eventType === Gio.FileMonitorEvent.DELETED ||
        eventType === Gio.FileMonitorEvent.MOVED_IN
    );
}

function _emptySnapshot(unconfigured) {
    return unconfigured
        ? { updated: 0, error: 'unconfigured', values: {}, times: {} }
        : { updated: 0, values: {}, times: {} };
}

function _emptyHistory() {
    return { updated: 0, points: [] };
}

export class SungrowService {
    constructor(extensionPath, options = {}) {
        this._extensionPath = extensionPath;
        this._collectorPath = GLib.build_filenamev([extensionPath, 'collector', 'collector.py']);
        this._ctlPath = GLib.build_filenamev([extensionPath, 'collector', 'ctl.py']);

        this._configPath = options.configPath || GLib.build_filenamev([
            GLib.get_home_dir(), '.config', 'sungrow-desk', 'config.env',
        ]);
        this._configDir = GLib.path_get_dirname(this._configPath);
        this._cacheDir = options.cacheDir || GLib.build_filenamev([
            GLib.get_home_dir(), '.cache', 'sungrow-desk',
        ]);
        this._customCacheDir = Boolean(options.cacheDir);
        this._runtimeDir = options.runtimeDir || (this._customCacheDir ? this._cacheDir : null);
        this._livePath = GLib.build_filenamev([this._cacheDir, 'live.json']);
        this._historyPath = GLib.build_filenamev([this._cacheDir, 'history.json']);

        this._notifyFn = typeof options.notifyFn === 'function' ? options.notifyFn : null;
        this._autoStartCollector = options.autoStartCollector !== false;
        this._shellNotify = null;
        this._shellNotifyPromise = null;

        this._cancellable = null;
        this._started = false;
        this._destroying = false;

        this._config = Model.parseConfigEnv('');
        this._configReady = false;
        this._lastConfigText = '';
        this._lastSig = null;

        this._snapshot = _emptySnapshot(true);
        this._liveLoaded = false;
        this._history = _emptyHistory();
        this._alertState = Model.createAlertState();

        this._collectorProc = null;
        this._pendingRestart = false;
        this._unconfigured = false;

        this._reconcileTimerId = 0;
        this._retryTimerId = 0;
        this._unconfiguredTimerId = 0;
        this._pulseTimerId = 0;

        this._monitors = [];
        this._reloadStates = {
            config: { inFlight: false, dirty: false },
            live: { inFlight: false, dirty: false },
            history: { inFlight: false, dirty: false },
        };

        this._leaseActive = false;
        this._leaseRunning = false;
        this._pendingLeaseCmd = null;
        this._leaseWaiters = [];

        this._configSaveChain = Promise.resolve(true);

        this._listeners = new Map();
        this._nextListenerId = 1;
    }

    start() {
        if (this._started)
            return;
        this._started = true;
        this._destroying = false;
        this._cancellable = new Gio.Cancellable();

        GLib.mkdir_with_parents(this._configDir, 0o700);
        GLib.mkdir_with_parents(this._cacheDir, 0o700);

        this._watchFile(this._configPath, () => this._reloadConfig());
        this._watchFile(this._livePath, () => this._reloadLive());
        this._watchFile(this._historyPath, () => this._reloadHistory());

        this._reloadConfig();
        this._reloadLive();
        this._reloadHistory();
    }

    destroy() {
        if (this._destroying)
            return;
        this._destroying = true;
        this._started = false;

        this._clearTimer('_reconcileTimerId');
        this._clearTimer('_retryTimerId');
        this._clearTimer('_unconfiguredTimerId');
        this._clearTimer('_pulseTimerId');

        this._pendingLeaseCmd = null;
        this._leaseActive = false;

        for (const { monitor, handlerId } of this._monitors) {
            monitor.disconnect(handlerId);
            monitor.cancel();
        }
        this._monitors = [];

        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }

        if (this._collectorProc) {
            try {
                this._collectorProc.send_signal(15);
            } catch {
                // Process may already have exited.
            }
            this._collectorProc = null;
        }

        this._spawnUnleaseOnDestroy();
        this._resolveLeaseWaiters(false);
        this._listeners.clear();
    }

    getSnapshot() {
        return this._snapshot;
    }

    getHistory() {
        return this._history;
    }

    getConfig() {
        return this._config;
    }

    isRunning() {
        return this._collectorProc !== null;
    }

    isUnconfigured() {
        return this._unconfigured;
    }

    connectChanged(cb) {
        if (typeof cb !== 'function')
            return 0;
        const id = this._nextListenerId++;
        this._listeners.set(id, cb);
        return id;
    }

    disconnectChanged(id) {
        this._listeners.delete(id);
    }

    setDemandLease(tabOrNull) {
        if (this._destroying)
            return Promise.resolve(false);
        this._clearTimer('_pulseTimerId');
        this._leaseActive = Boolean(tabOrNull);
        this._pendingLeaseCmd = tabOrNull ? ['lease', String(tabOrNull)] : ['unlease'];
        return this._enqueueLeasePump();
    }

    saveConfig(updates) {
        if (this._destroying || !updates || typeof updates !== 'object')
            return Promise.resolve(false);

        const args = ['set'];
        if (updates.host !== undefined)
            args.push('--host', String(updates.host));
        if (updates.port !== undefined)
            args.push('--port', String(updates.port));
        if (updates.unitId !== undefined)
            args.push('--unit-id', String(updates.unitId));
        if (updates.sbsUnits !== undefined)
            args.push('--sbs-units', String(updates.sbsUnits));
        if (updates.fastPolling !== undefined)
            args.push('--fast-polling', updates.fastPolling ? '1' : '0');
        if (updates.notifyFault !== undefined)
            args.push('--notify-fault', updates.notifyFault ? '1' : '0');
        if (updates.notifyOffGrid !== undefined)
            args.push('--notify-offgrid', updates.notifyOffGrid ? '1' : '0');
        if (updates.notifyLowBattery !== undefined)
            args.push('--notify-low-bat', updates.notifyLowBattery ? '1' : '0');

        if (args.length === 1)
            return Promise.resolve(true);

        const run = async () => {
            if (this._destroying)
                return false;
            try {
                const proc = this._spawnPython(this._ctlPath, args);
                await _waitSubprocess(proc, this._cancellable);
                if (this._destroying || !proc.get_successful())
                    return false;
                await this._reloadConfig();
                return true;
            } catch (e) {
                if (!this._destroying && !this._isCancelled(e))
                    console.warn(`SungrowDesk ctl.py set failed: ${e.message}`);
                return false;
            }
        };

        const next = this._configSaveChain.then(run, run);
        this._configSaveChain = next;
        return next;
    }

    async refreshNow(activeTab = 'flows', includeHistory = true) {
        if (this._destroying)
            return;

        const jobs = [this._reloadConfig(), this._reloadLive()];
        if (includeHistory)
            jobs.push(this._reloadHistory());
        await Promise.all(jobs);

        if (this._destroying)
            return;

        if (!this._collectorProc) {
            if (!this._unconfigured || this._config.host) {
                this._unconfigured = false;
                this._clearTimer('_unconfiguredTimerId');
                this._applyCollectorState();
            }
            return;
        }

        if (!this._leaseActive && !this._pendingLeaseCmd) {
            this._pendingLeaseCmd = ['lease', String(activeTab || 'flows')];
            this._enqueueLeasePump();
            this._clearTimer('_pulseTimerId');
            this._pulseTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DEFAULT_REFRESH_PULSE_MS, () => {
                this._pulseTimerId = 0;
                if (!this._destroying && !this._leaseActive) {
                    this._pendingLeaseCmd = ['unlease'];
                    this._enqueueLeasePump();
                }
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _emitChanged(eventType) {
        if (this._destroying)
            return;
        for (const cb of [...this._listeners.values()]) {
            try {
                cb(eventType);
            } catch (e) {
                console.error(`SungrowDesk listener error (${eventType}): ${e.message}`);
            }
        }
    }

    _watchFile(path, onChange) {
        const file = Gio.File.new_for_path(path);
        const monitor = file.monitor_file(Gio.FileMonitorFlags.NONE, this._cancellable);
        const handlerId = monitor.connect('changed', (_mon, _file, _other, eventType) => {
            if (!this._destroying && _isRelevantMonitorEvent(eventType))
                onChange();
        });
        this._monitors.push({ monitor, handlerId });
    }

    async _coalescedReload(slotName, fn) {
        const slot = this._reloadStates[slotName];
        if (slot.inFlight) {
            slot.dirty = true;
            return;
        }
        slot.inFlight = true;
        try {
            do {
                slot.dirty = false;
                await fn();
            } while (slot.dirty && !this._destroying);
        } finally {
            slot.inFlight = false;
        }
    }

    _reloadConfig() {
        return this._coalescedReload('config', async () => {
            if (this._destroying)
                return;
            let rawText = '';
            try {
                rawText = await _loadFileUtf8(Gio.File.new_for_path(this._configPath), this._cancellable);
            } catch (e) {
                if (this._isCancelled(e))
                    return;
                if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) {
                    console.warn(`SungrowDesk failed reading config.env: ${e.message}`);
                    return;
                }
                rawText = '';
            }

            if (this._destroying)
                return;

            const changed = !this._configReady || rawText !== this._lastConfigText;
            this._lastConfigText = rawText;
            this._config = Model.parseConfigEnv(rawText);
            const sig = _connectionSignature(this._config);
            const wasReady = this._configReady;
            this._configReady = true;

            if (!wasReady) {
                this._lastSig = sig;
                this._scheduleReconcile();
                if (this._liveLoaded)
                    this._evaluateAndNotify();
            } else if (sig !== this._lastSig) {
                this._lastSig = sig;
                this._unconfigured = false;
                this._clearTimer('_unconfiguredTimerId');
                this._scheduleReconcile();
            }

            if (changed) {
                if (!this._liveLoaded || (this._snapshot.updated === 0 && Object.keys(this._snapshot.values || {}).length === 0)) {
                    this._snapshot = _emptySnapshot(!this._config.host);
                    this._emitChanged('snapshot');
                }
                this._emitChanged('config');
            }
        });
    }

    _reloadLive() {
        return this._coalescedReload('live', async () => {
            if (this._destroying)
                return;
            let nextSnapshot = null;
            try {
                const raw = await _loadFileUtf8(Gio.File.new_for_path(this._livePath), this._cancellable);
                if (this._destroying)
                    return;
                const parsed = JSON.parse(raw);
                if (!parsed || typeof parsed !== 'object')
                    return;
                nextSnapshot = parsed;
            } catch (e) {
                if (this._isCancelled(e))
                    return;
                if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) {
                    nextSnapshot = _emptySnapshot(!this._config.host);
                } else {
                    // Ignore transient partial JSON or unexpected read error without wiping valid data.
                    return;
                }
            }

            this._snapshot = nextSnapshot;
            this._liveLoaded = true;
            this._emitChanged('snapshot');
            if (this._configReady)
                this._evaluateAndNotify();
        });
    }

    _reloadHistory() {
        return this._coalescedReload('history', async () => {
            if (this._destroying)
                return;
            let nextHistory = null;
            try {
                const raw = await _loadFileUtf8(Gio.File.new_for_path(this._historyPath), this._cancellable);
                if (this._destroying)
                    return;
                const parsed = JSON.parse(raw);
                if (!parsed || typeof parsed !== 'object')
                    return;
                nextHistory = {
                    updated: Number(parsed.updated) || 0,
                    points: Array.isArray(parsed.points) ? parsed.points : [],
                };
            } catch (e) {
                if (this._isCancelled(e))
                    return;
                if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND))
                    nextHistory = _emptyHistory();
                else
                    return;
            }

            this._history = nextHistory;
            this._emitChanged('history');
        });
    }

    _scheduleReconcile() {
        if (this._destroying || !this._autoStartCollector)
            return;
        this._clearTimer('_reconcileTimerId');
        this._reconcileTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RECONCILE_DEBOUNCE_MS, () => {
            this._reconcileTimerId = 0;
            this._applyCollectorState();
            return GLib.SOURCE_REMOVE;
        });
    }

    _scheduleRetry() {
        if (this._destroying || !this._autoStartCollector)
            return;
        this._clearTimer('_retryTimerId');
        this._retryTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RETRY_DELAY_MS, () => {
            this._retryTimerId = 0;
            if (!this._destroying)
                this._applyCollectorState();
            return GLib.SOURCE_REMOVE;
        });
    }

    _startUnconfiguredPoll() {
        if (this._destroying || this._unconfiguredTimerId)
            return;
        this._unconfiguredTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, UNCONFIGURED_POLL_MS, () => {
            if (this._destroying || !this._unconfigured) {
                this._unconfiguredTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            this._reloadConfig();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _applyCollectorState() {
        if (this._destroying || !this._configReady || !this._autoStartCollector)
            return;
        this._clearTimer('_retryTimerId');

        if (this._collectorProc) {
            this._pendingRestart = true;
            try {
                this._collectorProc.send_signal(15);
            } catch {
                // Exit handler will clean up and restart.
            }
            return;
        }

        this._pendingRestart = false;
        this._launchCollector();
    }

    _launchCollector() {
        if (this._destroying || !this._autoStartCollector)
            return;
        let proc;
        try {
            proc = this._spawnPython(this._collectorPath, []);
        } catch (e) {
            console.error(`SungrowDesk failed spawning collector.py: ${e.message}`);
            this._scheduleRetry();
            return;
        }

        this._collectorProc = proc;
        _waitSubprocess(proc, null).then(() => {
            if (this._collectorProc === proc)
                this._collectorProc = null;
            if (this._destroying)
                return;
            if (this._pendingRestart) {
                this._pendingRestart = false;
                this._launchCollector();
                return;
            }
            if (proc.get_if_exited() && proc.get_exit_status() === 2) {
                this._unconfigured = true;
                this._reloadLive();
                this._startUnconfiguredPoll();
                return;
            }
            this._scheduleRetry();
        }).catch(() => {
            if (this._collectorProc === proc)
                this._collectorProc = null;
            if (!this._destroying)
                this._scheduleRetry();
        });
    }

    _spawnPython(scriptPath, args) {
        const launcher = Gio.SubprocessLauncher.new(Gio.SubprocessFlags.NONE);
        launcher.setenv('SUNGROW_CONFIG', this._configPath, true);
        if (this._customCacheDir)
            launcher.setenv('SUNGROW_CACHE_DIR', this._cacheDir, true);
        if (this._runtimeDir)
            launcher.setenv('SUNGROW_RUNTIME_DIR', this._runtimeDir, true);
        return launcher.spawnv(['/usr/bin/python3', '-B', scriptPath, ...args]);
    }

    _spawnUnleaseOnDestroy() {
        try {
            const launcher = Gio.SubprocessLauncher.new(
                Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE
            );
            launcher.setenv('SUNGROW_CONFIG', this._configPath, true);
            if (this._customCacheDir)
                launcher.setenv('SUNGROW_CACHE_DIR', this._cacheDir, true);
            if (this._runtimeDir)
                launcher.setenv('SUNGROW_RUNTIME_DIR', this._runtimeDir, true);
            launcher.spawnv(['/usr/bin/python3', '-B', this._ctlPath, 'unlease']);
        } catch {
            // Best-effort cleanup on teardown.
        }
    }

    _enqueueLeasePump() {
        return new Promise((resolve) => {
            this._leaseWaiters.push(resolve);
            this._pumpLeaseQueue();
        });
    }

    _resolveLeaseWaiters(ok) {
        const waiters = this._leaseWaiters.splice(0);
        for (const resolve of waiters)
            resolve(ok);
    }

    async _pumpLeaseQueue() {
        if (this._leaseRunning || this._destroying)
            return;
        this._leaseRunning = true;
        let lastOk = true;
        try {
            while (this._pendingLeaseCmd && !this._destroying) {
                const cmd = this._pendingLeaseCmd;
                this._pendingLeaseCmd = null;
                try {
                    const proc = this._spawnPython(this._ctlPath, cmd);
                    await _waitSubprocess(proc, this._cancellable);
                    lastOk = proc.get_successful();
                } catch (e) {
                    if (!this._destroying && !this._isCancelled(e))
                        console.warn(`SungrowDesk ctl.py ${cmd[0]} failed: ${e.message}`);
                    lastOk = false;
                }
            }
        } finally {
            this._leaseRunning = false;
            if (this._pendingLeaseCmd && !this._destroying)
                this._pumpLeaseQueue();
            else
                this._resolveLeaseWaiters(lastOk);
        }
    }

    _evaluateAndNotify() {
        const nowSec = Math.floor(Date.now() / 1000);
        const alerts = Model.evaluateNotifications(
            this._alertState,
            this._snapshot,
            nowSec,
            this._config
        );
        for (const alert of alerts)
            this._dispatchNotification(alert);
    }

    async _dispatchNotification(alert) {
        if (this._destroying)
            return;
        if (this._notifyFn) {
            try {
                this._notifyFn(alert);
            } catch (e) {
                console.warn(`SungrowDesk notifyFn failed: ${e.message}`);
            }
            return;
        }

        if (!this._shellNotify) {
            if (!this._shellNotifyPromise) {
                this._shellNotifyPromise = Promise.all([
                    import('resource:///org/gnome/shell/ui/main.js'),
                    import('resource:///org/gnome/shell/ui/messageTray.js'),
                ]).then(([Main, MessageTray]) => {
                    this._shellNotify = createShellNotifier(Main, MessageTray);
                    return this._shellNotify;
                }).catch((e) => {
                    console.warn(`SungrowDesk shell notifier unavailable: ${e.message}`);
                    return null;
                });
            }
            const notifier = await this._shellNotifyPromise;
            if (!notifier || this._destroying)
                return;
        }

        try {
            this._shellNotify(alert);
        } catch (e) {
            console.warn(`SungrowDesk notification failed: ${e.message}`);
        }
    }

    _clearTimer(field) {
        const id = this[field];
        if (id) {
            GLib.source_remove(id);
            this[field] = 0;
        }
    }

    _isCancelled(err) {
        return Boolean(err && err.matches && err.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED));
    }
}
