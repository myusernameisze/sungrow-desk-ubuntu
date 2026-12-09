// Runtime GTK4 / GNOME desktop theme palette resolver for Sungrow Desk.
// Uses ONLY GLib and Gio (never Gtk/Gdk, which cannot be loaded inside GNOME Shell).

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

const INTERFACE_SCHEMA = 'org.gnome.desktop.interface';

export const ACCENT_COLORS = {
    orange: '#e95420',
    yellow: '#c88800',
    blue: '#0073e5',
    green: '#0e8420',
    purple: '#7764d8',
    pink: '#b34cb3',
    red: '#da3450',
    teal: '#308280',
    slate: '#657b69',
};

const CSS_NAMED_COLORS = {
    transparent: [0, 0, 0, 0],
    aliceblue: [240, 248, 255, 1],
    antiquewhite: [250, 235, 215, 1],
    aqua: [0, 255, 255, 1],
    aquamarine: [127, 255, 212, 1],
    azure: [240, 255, 255, 1],
    beige: [245, 245, 220, 1],
    bisque: [255, 228, 196, 1],
    black: [0, 0, 0, 1],
    blanchedalmond: [255, 235, 205, 1],
    blue: [0, 0, 255, 1],
    blueviolet: [138, 43, 226, 1],
    brown: [165, 42, 42, 1],
    burlywood: [222, 184, 135, 1],
    cadetblue: [95, 158, 160, 1],
    chartreuse: [127, 255, 0, 1],
    chocolate: [210, 105, 30, 1],
    coral: [255, 127, 80, 1],
    cornflowerblue: [100, 149, 237, 1],
    cornsilk: [255, 248, 220, 1],
    crimson: [220, 20, 60, 1],
    cyan: [0, 255, 255, 1],
    darkblue: [0, 0, 139, 1],
    darkcyan: [0, 139, 139, 1],
    darkgoldenrod: [184, 134, 11, 1],
    darkgray: [169, 169, 169, 1],
    darkgreen: [0, 100, 0, 1],
    darkgrey: [169, 169, 169, 1],
    darkkhaki: [189, 183, 107, 1],
    darkmagenta: [139, 0, 139, 1],
    darkolivegreen: [85, 107, 47, 1],
    darkorange: [255, 140, 0, 1],
    darkorchid: [153, 50, 204, 1],
    darkred: [139, 0, 0, 1],
    darksalmon: [233, 150, 122, 1],
    darkseagreen: [143, 188, 143, 1],
    darkslateblue: [72, 61, 139, 1],
    darkslategray: [47, 79, 79, 1],
    darkslategrey: [47, 79, 79, 1],
    darkturquoise: [0, 206, 209, 1],
    darkviolet: [148, 0, 211, 1],
    deeppink: [255, 20, 147, 1],
    deepskyblue: [0, 191, 255, 1],
    dimgray: [105, 105, 105, 1],
    dimgrey: [105, 105, 105, 1],
    dodgerblue: [30, 144, 255, 1],
    firebrick: [178, 34, 34, 1],
    floralwhite: [255, 250, 240, 1],
    forestgreen: [34, 139, 34, 1],
    fuchsia: [255, 0, 255, 1],
    gainsboro: [220, 220, 220, 1],
    ghostwhite: [248, 248, 255, 1],
    gold: [255, 215, 0, 1],
    goldenrod: [218, 165, 32, 1],
    gray: [128, 128, 128, 1],
    green: [0, 128, 0, 1],
    greenyellow: [173, 255, 47, 1],
    grey: [128, 128, 128, 1],
    honeydew: [240, 255, 240, 1],
    hotpink: [255, 105, 180, 1],
    indianred: [205, 92, 92, 1],
    indigo: [75, 0, 130, 1],
    ivory: [255, 255, 240, 1],
    khaki: [240, 230, 140, 1],
    lavender: [230, 230, 250, 1],
    lavenderblush: [255, 240, 245, 1],
    lawngreen: [124, 252, 0, 1],
    lemonchiffon: [255, 250, 205, 1],
    lightblue: [173, 216, 230, 1],
    lightcoral: [240, 128, 128, 1],
    lightcyan: [224, 255, 255, 1],
    lightgoldenrodyellow: [250, 250, 210, 1],
    lightgray: [211, 211, 211, 1],
    lightgreen: [144, 238, 144, 1],
    lightgrey: [211, 211, 211, 1],
    lightpink: [255, 182, 193, 1],
    lightsalmon: [255, 160, 122, 1],
    lightseagreen: [32, 178, 170, 1],
    lightskyblue: [135, 206, 250, 1],
    lightslategray: [119, 136, 153, 1],
    lightslategrey: [119, 136, 153, 1],
    lightsteelblue: [176, 196, 222, 1],
    lightyellow: [255, 255, 224, 1],
    lime: [0, 255, 0, 1],
    limegreen: [50, 205, 50, 1],
    linen: [250, 240, 230, 1],
    magenta: [255, 0, 255, 1],
    maroon: [128, 0, 0, 1],
    mediumaquamarine: [102, 205, 170, 1],
    mediumblue: [0, 0, 205, 1],
    mediumorchid: [186, 85, 211, 1],
    mediumpurple: [147, 112, 219, 1],
    mediumseagreen: [60, 179, 113, 1],
    mediumslateblue: [123, 104, 238, 1],
    mediumspringgreen: [0, 250, 154, 1],
    mediumturquoise: [72, 209, 204, 1],
    mediumvioletred: [199, 21, 133, 1],
    midnightblue: [25, 25, 112, 1],
    mintcream: [245, 255, 250, 1],
    mistyrose: [255, 228, 225, 1],
    moccasin: [255, 228, 181, 1],
    navajowhite: [255, 222, 173, 1],
    navy: [0, 0, 128, 1],
    oldlace: [253, 245, 230, 1],
    olive: [128, 128, 0, 1],
    olivedrab: [107, 142, 35, 1],
    orange: [255, 165, 0, 1],
    orangered: [255, 69, 0, 1],
    orchid: [218, 112, 214, 1],
    palegoldenrod: [238, 232, 170, 1],
    palegreen: [152, 251, 152, 1],
    paleturquoise: [175, 238, 238, 1],
    palevioletred: [219, 112, 147, 1],
    papayawhip: [255, 239, 213, 1],
    peachpuff: [255, 218, 185, 1],
    peru: [205, 133, 63, 1],
    pink: [255, 192, 203, 1],
    plum: [221, 160, 221, 1],
    powderblue: [176, 224, 230, 1],
    purple: [128, 0, 128, 1],
    rebeccapurple: [102, 51, 153, 1],
    red: [255, 0, 0, 1],
    rosybrown: [188, 143, 143, 1],
    royalblue: [65, 105, 225, 1],
    saddlebrown: [139, 69, 19, 1],
    salmon: [250, 128, 114, 1],
    sandybrown: [244, 164, 96, 1],
    seagreen: [46, 139, 87, 1],
    seashell: [255, 245, 238, 1],
    sienna: [160, 82, 45, 1],
    silver: [192, 192, 192, 1],
    skyblue: [135, 206, 235, 1],
    slateblue: [106, 90, 205, 1],
    slategray: [112, 128, 144, 1],
    slategrey: [112, 128, 144, 1],
    snow: [255, 250, 250, 1],
    springgreen: [0, 255, 127, 1],
    steelblue: [70, 130, 180, 1],
    tan: [210, 180, 140, 1],
    teal: [0, 128, 128, 1],
    thistle: [216, 191, 216, 1],
    tomato: [255, 99, 71, 1],
    turquoise: [64, 224, 208, 1],
    violet: [238, 130, 238, 1],
    wheat: [245, 222, 179, 1],
    white: [255, 255, 255, 1],
    whitesmoke: [245, 245, 245, 1],
    yellow: [255, 255, 0, 1],
    yellowgreen: [154, 205, 50, 1],
};

function _clamp01(v) {
    if (!Number.isFinite(v))
        return 0;
    return Math.max(0, Math.min(1, v));
}

function _parseChannel(token) {
    const t = token.trim();
    if (t.endsWith('%')) {
        const pct = parseFloat(t.slice(0, -1));
        return Number.isFinite(pct) ? _clamp01(pct / 100) : NaN;
    }
    const num = parseFloat(t);
    return Number.isFinite(num) ? _clamp01(num / 255) : NaN;
}

function _parseAlpha(token) {
    const t = token.trim();
    if (t.endsWith('%')) {
        const pct = parseFloat(t.slice(0, -1));
        return Number.isFinite(pct) ? _clamp01(pct / 100) : NaN;
    }
    const num = parseFloat(t);
    return Number.isFinite(num) ? _clamp01(num) : NaN;
}

function _tryParseColor(cssColor) {
    if (Array.isArray(cssColor) && cssColor.length >= 3) {
        return [
            _clamp01(cssColor[0]),
            _clamp01(cssColor[1]),
            _clamp01(cssColor[2]),
            cssColor.length >= 4 ? _clamp01(cssColor[3]) : 1,
        ];
    }
    if (typeof cssColor !== 'string')
        return null;

    const s = cssColor.trim().toLowerCase();
    if (!s)
        return null;

    if (Object.prototype.hasOwnProperty.call(CSS_NAMED_COLORS, s)) {
        const [r, g, b, a] = CSS_NAMED_COLORS[s];
        return [r / 255, g / 255, b / 255, a];
    }

    if (s.charAt(0) === '#') {
        const hex = s.slice(1);
        if (/^[0-9a-f]{3}$/.test(hex)) {
            return [
                parseInt(hex[0], 16) * 17 / 255,
                parseInt(hex[1], 16) * 17 / 255,
                parseInt(hex[2], 16) * 17 / 255,
                1,
            ];
        }
        if (/^[0-9a-f]{4}$/.test(hex)) {
            return [
                parseInt(hex[0], 16) * 17 / 255,
                parseInt(hex[1], 16) * 17 / 255,
                parseInt(hex[2], 16) * 17 / 255,
                parseInt(hex[3], 16) * 17 / 255,
            ];
        }
        if (/^[0-9a-f]{6}$/.test(hex)) {
            return [
                parseInt(hex.slice(0, 2), 16) / 255,
                parseInt(hex.slice(2, 4), 16) / 255,
                parseInt(hex.slice(4, 6), 16) / 255,
                1,
            ];
        }
        if (/^[0-9a-f]{8}$/.test(hex)) {
            return [
                parseInt(hex.slice(0, 2), 16) / 255,
                parseInt(hex.slice(2, 4), 16) / 255,
                parseInt(hex.slice(4, 6), 16) / 255,
                parseInt(hex.slice(6, 8), 16) / 255,
            ];
        }
        return null;
    }

    const rgbMatch = /^rgba?\(\s*([^)]+)\s*\)$/.exec(s);
    if (rgbMatch) {
        const inner = rgbMatch[1].trim();
        if (inner.startsWith('from '))
            return null;

        let parts;
        let alphaToken = null;
        if (inner.includes(',')) {
            parts = inner.split(',').map(p => p.trim());
            if (parts.length === 4)
                alphaToken = parts[3];
            else if (parts.length !== 3)
                return null;
        } else {
            const slashIdx = inner.indexOf('/');
            let rgbPart = inner;
            if (slashIdx !== -1) {
                rgbPart = inner.slice(0, slashIdx).trim();
                alphaToken = inner.slice(slashIdx + 1).trim();
            }
            parts = rgbPart.split(/\s+/);
            if (parts.length !== 3)
                return null;
        }

        const r = _parseChannel(parts[0]);
        const g = _parseChannel(parts[1]);
        const b = _parseChannel(parts[2]);
        const a = alphaToken !== null ? _parseAlpha(alphaToken) : 1;
        if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(a))
            return null;
        return [r, g, b, a];
    }

    return null;
}

export function parseColorToRgba(cssColor, alphaOverride = null) {
    const parsed = _tryParseColor(cssColor) || [0, 0, 0, 1];
    if (alphaOverride !== null && alphaOverride !== undefined && Number.isFinite(alphaOverride)) {
        return [parsed[0], parsed[1], parsed[2], _clamp01(alphaOverride)];
    }
    return parsed;
}

function _rgbaToCss(rgba) {
    const [r, g, b, a] = rgba;
    const ri = Math.round(_clamp01(r) * 255);
    const gi = Math.round(_clamp01(g) * 255);
    const bi = Math.round(_clamp01(b) * 255);
    const aa = _clamp01(a);
    if (aa >= 0.999) {
        return `#${ri.toString(16).padStart(2, '0')}${gi.toString(16).padStart(2, '0')}${bi.toString(16).padStart(2, '0')}`;
    }
    return `rgba(${ri}, ${gi}, ${bi}, ${Number(aa.toFixed(3))})`;
}

function _mixRgba(c1, c2, t) {
    const k = _clamp01(t);
    return [
        c1[0] + (c2[0] - c1[0]) * k,
        c1[1] + (c2[1] - c1[1]) * k,
        c1[2] + (c2[2] - c1[2]) * k,
        c1[3] + (c2[3] - c1[3]) * k,
    ];
}

function _mixCss(c1, c2, t, alphaOverride = null) {
    const mixed = _mixRgba(parseColorToRgba(c1), parseColorToRgba(c2), t);
    if (alphaOverride !== null && alphaOverride !== undefined) {
        mixed[3] = _clamp01(alphaOverride);
    }
    return _rgbaToCss(mixed);
}

function _relativeLuminance(rgba) {
    const lin = c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    return 0.2126 * lin(rgba[0]) + 0.7152 * lin(rgba[1]) + 0.0722 * lin(rgba[2]);
}

function _contrastRatio(c1, c2) {
    const l1 = _relativeLuminance(c1);
    const l2 = _relativeLuminance(c2);
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
}

function _stripCssComments(css) {
    return String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
}

function _splitTopLevelArgs(expr) {
    const args = [];
    let depth = 0;
    let cur = '';
    for (let i = 0; i < expr.length; i++) {
        const ch = expr[i];
        if (ch === '(')
            depth++;
        else if (ch === ')')
            depth = Math.max(0, depth - 1);
        if (ch === ',' && depth === 0) {
            args.push(cur.trim());
            cur = '';
        } else {
            cur += ch;
        }
    }
    if (cur.trim())
        args.push(cur.trim());
    return args;
}

function _parseFontFamily(fontName, fallback) {
    const raw = String(fontName || '').trim();
    if (!raw)
        return fallback;
    const stripped = raw.replace(/\s+\d+(?:\.\d+)?$/, '').trim();
    return stripped || fallback;
}

function _readFileText(path) {
    try {
        const file = Gio.File.new_for_path(path);
        if (!file.query_exists(null))
            return null;
        const [ok, bytes] = file.load_contents(null);
        if (!ok || !bytes)
            return null;
        return new TextDecoder('utf-8').decode(bytes);
    } catch (_e) {
        return null;
    }
}

function _fileExists(path) {
    try {
        return Gio.File.new_for_path(path).query_exists(null);
    } catch (_e) {
        return false;
    }
}

export class GtkThemeManager {
    constructor(options = {}) {
        this._options = options;
        this._listeners = new Map();
        this._nextListenerId = 1;
        this._settings = null;
        this._settingsSignals = [];
        this._fileMonitor = null;
        this._fileMonitorSignal = 0;
        this._palette = null;
        this._destroyed = false;

        this._userCssPath = options.userCssPath || GLib.build_filenamev([
            GLib.get_home_dir(),
            '.config',
            'gtk-4.0',
            'gtk.css',
        ]);

        this._themeDirs = options.themeDirs || [
            GLib.build_filenamev([GLib.get_home_dir(), '.local', 'share', 'themes']),
            GLib.build_filenamev([GLib.get_home_dir(), '.themes']),
            '/usr/share/themes',
        ];

        if (!options.disableLiveWatch) {
            this._initWatchers();
        }

        this._reload();
    }

    _initWatchers() {
        try {
            this._settings = this._options.settings || new Gio.Settings({ schema_id: INTERFACE_SCHEMA });
            const keys = ['gtk-theme', 'color-scheme', 'accent-color', 'font-name', 'monospace-font-name'];
            const schema = this._settings.settings_schema;
            for (const key of keys) {
                if (schema && typeof schema.has_key === 'function' && !schema.has_key(key))
                    continue;
                const sigId = this._settings.connect(`changed::${key}`, () => {
                    this._reloadAndNotify();
                });
                this._settingsSignals.push(sigId);
            }
        } catch (_e) {
            this._settings = null;
        }

        if (this._options.watchFile !== false) {
            try {
                const file = Gio.File.new_for_path(this._userCssPath);
                this._fileMonitor = file.monitor_file(Gio.FileMonitorFlags.NONE, null);
                this._fileMonitorSignal = this._fileMonitor.connect('changed', (_mon, _f, _other, eventType) => {
                    if (
                        eventType === Gio.FileMonitorEvent.CHANGES_DONE_HINT ||
                        eventType === Gio.FileMonitorEvent.CREATED ||
                        eventType === Gio.FileMonitorEvent.DELETED ||
                        eventType === Gio.FileMonitorEvent.CHANGED
                    ) {
                        this._reloadAndNotify();
                    }
                });
            } catch (_e) {
                this._fileMonitor = null;
                this._fileMonitorSignal = 0;
            }
        }
    }

    _readSettingString(key, fallback) {
        if (this._options.overrides && Object.prototype.hasOwnProperty.call(this._options.overrides, key)) {
            return this._options.overrides[key];
        }
        if (!this._settings)
            return fallback;
        try {
            const schema = this._settings.settings_schema;
            if (schema && typeof schema.has_key === 'function' && !schema.has_key(key))
                return fallback;
            const val = this._settings.get_string(key);
            return val || fallback;
        } catch (_e) {
            return fallback;
        }
    }

    _findThemeGtk4Dir(themeName) {
        if (!themeName)
            return null;
        for (const baseDir of this._themeDirs) {
            const gtk4Dir = GLib.build_filenamev([baseDir, themeName, 'gtk-4.0']);
            if (
                _fileExists(GLib.build_filenamev([gtk4Dir, 'gtk.css'])) ||
                _fileExists(GLib.build_filenamev([gtk4Dir, 'gtk-dark.css']))
            ) {
                return gtk4Dir;
            }
        }
        return null;
    }

    _resolveThemeTarget(gtkTheme, colorScheme) {
        const wantsDark = colorScheme === 'prefer-dark' ||
            (colorScheme !== 'prefer-light' && /-dark$/i.test(gtkTheme));

        let effectiveName = gtkTheme;
        let gtk4Dir = null;

        if (wantsDark) {
            if (!/-dark$/i.test(gtkTheme)) {
                const darkCandidate = `${gtkTheme}-dark`;
                const darkDir = this._findThemeGtk4Dir(darkCandidate);
                if (darkDir) {
                    effectiveName = darkCandidate;
                    gtk4Dir = darkDir;
                }
            }
            if (!gtk4Dir) {
                gtk4Dir = this._findThemeGtk4Dir(gtkTheme);
            }
            const cssFilename = gtk4Dir && _fileExists(GLib.build_filenamev([gtk4Dir, 'gtk-dark.css']))
                ? 'gtk-dark.css'
                : 'gtk.css';
            return { effectiveName, gtk4Dir, cssFilename, isDark: true };
        }

        if (colorScheme === 'prefer-light' && /-dark$/i.test(gtkTheme)) {
            const lightCandidate = gtkTheme.replace(/-dark$/i, '');
            const lightDir = this._findThemeGtk4Dir(lightCandidate);
            if (lightDir) {
                effectiveName = lightCandidate;
                gtk4Dir = lightDir;
            }
        }
        if (!gtk4Dir) {
            gtk4Dir = this._findThemeGtk4Dir(effectiveName);
        }
        return { effectiveName, gtk4Dir, cssFilename: 'gtk.css', isDark: false };
    }

    _collectCssWithImports(gtk4Dir, entryFilename) {
        const visited = new Set();
        let resourceLoaded = null;

        const gresourcePath = gtk4Dir ? GLib.build_filenamev([gtk4Dir, 'gtk.gresource']) : null;
        if (gresourcePath && _fileExists(gresourcePath)) {
            try {
                resourceLoaded = Gio.Resource.load(gresourcePath);
                Gio.resources_register(resourceLoaded);
            } catch (_e) {
                resourceLoaded = null;
            }
        }

        const readSource = sourceId => {
            if (sourceId.startsWith('resource://')) {
                const resPath = sourceId.slice('resource://'.length);
                try {
                    const bytes = Gio.resources_lookup_data(resPath, Gio.ResourceLookupFlags.NONE);
                    return new TextDecoder('utf-8').decode(bytes.toArray());
                } catch (_e) {
                    return null;
                }
            }
            return _readFileText(sourceId);
        };

        const resolveImportTarget = (currentSource, target) => {
            if (target.startsWith('resource://'))
                return target;
            if (target.startsWith('/'))
                return target;
            if (currentSource.startsWith('resource://')) {
                const slash = currentSource.lastIndexOf('/');
                const dir = slash !== -1 ? currentSource.slice(0, slash) : 'resource://';
                return `${dir}/${target}`;
            }
            const dir = GLib.path_get_dirname(currentSource);
            return GLib.build_filenamev([dir, target]);
        };

        const walk = sourceId => {
            if (visited.has(sourceId))
                return '';
            visited.add(sourceId);

            const raw = readSource(sourceId);
            if (!raw)
                return '';

            const clean = _stripCssComments(raw);
            let combined = '';
            const importRe = /@import\s+(?:url\(\s*(['"]?)([^'")]+)\1\s*\)|(['"])([^'"]+)\3)\s*;/g;
            let match;
            while ((match = importRe.exec(clean)) !== null) {
                const target = (match[2] || match[4] || '').trim();
                if (!target)
                    continue;
                const resolved = resolveImportTarget(sourceId, target);
                combined += `${walk(resolved)}\n`;
            }
            combined += `${clean}\n`;
            return combined;
        };

        try {
            if (!gtk4Dir)
                return '';
            const entryPath = GLib.build_filenamev([gtk4Dir, entryFilename]);
            if (_fileExists(entryPath))
                return walk(entryPath);
            const fallbackPath = GLib.build_filenamev([gtk4Dir, 'gtk.css']);
            if (_fileExists(fallbackPath))
                return walk(fallbackPath);
            return '';
        } finally {
            if (resourceLoaded) {
                try {
                    Gio.resources_unregister(resourceLoaded);
                } catch (_e) {
                    // Ignore unregister errors
                }
            }
        }
    }

    _parseDefineColors(cssText, targetMap) {
        const clean = _stripCssComments(cssText);
        const re = /@define-color\s+([A-Za-z0-9_-]+)\s+([^;]+);/g;
        let match;
        while ((match = re.exec(clean)) !== null) {
            targetMap[match[1].trim()] = match[2].trim();
        }
    }

    _resolveColorExpr(expr, rawDefs, depth = 0, seen = new Set()) {
        if (!expr || depth > 16)
            return null;
        const s = expr.trim();

        if (s.startsWith('@')) {
            const ident = s.slice(1).trim();
            if (seen.has(ident) || !Object.prototype.hasOwnProperty.call(rawDefs, ident))
                return null;
            const nextSeen = new Set(seen);
            nextSeen.add(ident);
            return this._resolveColorExpr(rawDefs[ident], rawDefs, depth + 1, nextSeen);
        }

        const direct = _tryParseColor(s);
        if (direct)
            return direct;

        const fnMatch = /^(alpha|mix|shade|lighter|darker)\(\s*([\s\S]+)\s*\)$/.exec(s);
        if (fnMatch) {
            const fn = fnMatch[1];
            const args = _splitTopLevelArgs(fnMatch[2]);
            if (fn === 'alpha' && args.length === 2) {
                const c = this._resolveColorExpr(args[0], rawDefs, depth + 1, seen);
                const factor = parseFloat(args[1]);
                if (c && Number.isFinite(factor))
                    return [c[0], c[1], c[2], _clamp01(c[3] * factor)];
            } else if (fn === 'mix' && args.length === 3) {
                const c1 = this._resolveColorExpr(args[0], rawDefs, depth + 1, seen);
                const c2 = this._resolveColorExpr(args[1], rawDefs, depth + 1, seen);
                const ratio = parseFloat(args[2]);
                if (c1 && c2 && Number.isFinite(ratio))
                    return _mixRgba(c1, c2, ratio);
            } else if ((fn === 'shade' || fn === 'lighter' || fn === 'darker') && args.length >= 1) {
                const c = this._resolveColorExpr(args[0], rawDefs, depth + 1, seen);
                const factor = fn === 'lighter' ? 1.3 : (fn === 'darker' ? 0.7 : parseFloat(args[1]));
                if (c && Number.isFinite(factor)) {
                    if (factor >= 1)
                        return _mixRgba(c, [1, 1, 1, c[3]], _clamp01((factor - 1) * 0.5));
                    return _mixRgba(c, [0, 0, 0, c[3]], _clamp01(1 - factor));
                }
            }
        }

        return null;
    }

    _resolveNamedColor(rawDefs, names, fallback) {
        for (const name of names) {
            if (Object.prototype.hasOwnProperty.call(rawDefs, name)) {
                const resolved = this._resolveColorExpr(rawDefs[name], rawDefs);
                if (resolved)
                    return _rgbaToCss(resolved);
            }
        }
        return fallback;
    }

    _buildPalette() {
        const gtkTheme = this._readSettingString('gtk-theme', 'Adwaita');
        const colorScheme = this._readSettingString('color-scheme', 'default');
        const accentName = this._readSettingString('accent-color', 'orange');
        const fontName = this._readSettingString('font-name', 'Ubuntu Sans 11');
        const monoFontName = this._readSettingString('monospace-font-name', 'Ubuntu Sans Mono 11');

        const target = this._resolveThemeTarget(gtkTheme, colorScheme);
        const isDark = target.isDark;

        const themeCss = this._options.themeCssText !== undefined
            ? String(this._options.themeCssText)
            : this._collectCssWithImports(target.gtk4Dir, target.cssFilename);

        const rawDefs = {};
        if (themeCss)
            this._parseDefineColors(themeCss, rawDefs);

        const userCss = this._options.userCssText !== undefined
            ? String(this._options.userCssText)
            : (_readFileText(this._userCssPath) || '');
        if (userCss)
            this._parseDefineColors(userCss, rawDefs);

        const defaults = isDark
            ? {
                bg: '#242424',
                cardBg: '#303030',
                fg: '#f7f7f7',
                text: '#ffffff',
                muted: '#9a9996',
                borders: '#131313',
                warning: '#f99b11',
                error: '#c7162b',
                success: '#109b26',
            }
            : {
                bg: '#fafafa',
                cardBg: '#ffffff',
                fg: '#3d3d3d',
                text: '#000000',
                muted: '#77767b',
                borders: '#cccccc',
                warning: '#f99b11',
                error: '#c7162b',
                success: '#109b26',
            };

        const bg = this._resolveNamedColor(rawDefs, ['theme_bg_color'], defaults.bg);
        let cardBg = this._resolveNamedColor(
            rawDefs,
            ['theme_base_color', 'content_view_bg'],
            defaults.cardBg
        );
        const bgRgba = parseColorToRgba(bg);
        const cardRgba = parseColorToRgba(cardBg);
        const bgCardDist =
            Math.abs(bgRgba[0] - cardRgba[0]) +
            Math.abs(bgRgba[1] - cardRgba[1]) +
            Math.abs(bgRgba[2] - cardRgba[2]);
        if (bgCardDist < 0.02) {
            cardBg = isDark ? _mixCss(bg, '#000000', 0.14) : '#ffffff';
        }

        const fg = this._resolveNamedColor(rawDefs, ['theme_fg_color'], defaults.fg);
        const text = this._resolveNamedColor(rawDefs, ['theme_text_color'], fg);
        const muted = this._resolveNamedColor(rawDefs, ['insensitive_fg_color'], defaults.muted);
        const bordersRaw = this._resolveNamedColor(rawDefs, ['borders'], defaults.borders);

        const elevatedBg = isDark ? _mixCss(bg, fg, 0.08) : _mixCss(bg, fg, 0.05);
        const inputBg = this._resolveNamedColor(
            rawDefs,
            ['text_view_bg'],
            isDark ? _mixCss(cardBg, '#000000', 0.20) : '#ffffff'
        );

        const border = _mixCss(bordersRaw, fg, 0.45, 0.14);
        const divider = _mixCss(bordersRaw, fg, 0.45, 0.10);

        const accentFallback = ACCENT_COLORS[accentName] || ACCENT_COLORS.orange;
        const accent = this._resolveNamedColor(
            rawDefs,
            ['accent_color', 'theme_selected_bg_color'],
            accentFallback
        );
        const accentLum = _relativeLuminance(parseColorToRgba(accent));
        const accentFg = this._resolveNamedColor(
            rawDefs,
            ['theme_selected_fg_color'],
            accentLum > 0.45 ? '#1a1a1a' : '#ffffff'
        );
        const accentSoft = _rgbaToCss(parseColorToRgba(accent, isDark ? 0.20 : 0.14));

        const warning = this._resolveNamedColor(rawDefs, ['warning_color'], defaults.warning);
        const error = this._resolveNamedColor(rawDefs, ['error_color'], defaults.error);
        const success = this._resolveNamedColor(rawDefs, ['success_color'], defaults.success);

        const errorRgba = parseColorToRgba(error);
        let urgent = error;
        if (isDark) {
            if (_contrastRatio(errorRgba, bgRgba) < 4.5) {
                urgent = _mixCss(error, '#ff8f9b', 0.52);
                if (_contrastRatio(parseColorToRgba(urgent), bgRgba) < 4.5)
                    urgent = '#f7768e';
            }
        } else if (_contrastRatio(errorRgba, bgRgba) < 4.5) {
            urgent = _mixCss(error, '#6e000e', 0.35);
        }

        const semantic = isDark
            ? {
                solar: '#e0af68',
                batCharge: '#9ece6a',
                batDischarge: '#ad8ee6',
                house: '#7aa2f7',
                gridImport: '#f7768e',
                gridExport: '#7dcfff',
                idleLine: muted,
            }
            : {
                solar: '#b56e00',
                batCharge: '#237a27',
                batDischarge: '#6e46b8',
                house: '#1b5cc4',
                gridImport: '#c7162b',
                gridExport: '#0073a8',
                idleLine: muted,
            };

        return {
            themeName: target.effectiveName,
            accentName,
            isDark,
            fontFamily: _parseFontFamily(fontName, 'Ubuntu Sans'),
            monoFontFamily: _parseFontFamily(monoFontName, 'Ubuntu Sans Mono'),
            bg,
            cardBg,
            elevatedBg,
            inputBg,
            fg,
            text,
            muted,
            border,
            divider,
            accent,
            accentFg,
            accentSoft,
            warning,
            error,
            urgent,
            success,
            ...semantic,
        };
    }

    _reload() {
        this._palette = this._buildPalette();
    }

    _reloadAndNotify() {
        if (this._destroyed)
            return;
        this._reload();
        const snapshot = this.getPalette();
        for (const cb of this._listeners.values()) {
            try {
                cb(snapshot);
            } catch (_e) {
                // Keep notifying remaining listeners
            }
        }
    }

    getPalette() {
        return { ...this._palette };
    }

    rgba(color, alpha = null) {
        return parseColorToRgba(color, alpha);
    }

    connectChanged(callback) {
        if (typeof callback !== 'function')
            throw new TypeError('connectChanged callback must be a function');
        const id = this._nextListenerId++;
        this._listeners.set(id, callback);
        return id;
    }

    disconnectChanged(id) {
        this._listeners.delete(id);
    }

    destroy() {
        if (this._destroyed)
            return;
        this._destroyed = true;

        if (this._settings) {
            for (const sigId of this._settingsSignals) {
                try {
                    this._settings.disconnect(sigId);
                } catch (_e) {
                    // Ignore disconnect errors
                }
            }
            this._settingsSignals = [];
            this._settings = null;
        }

        if (this._fileMonitor) {
            if (this._fileMonitorSignal) {
                try {
                    this._fileMonitor.disconnect(this._fileMonitorSignal);
                } catch (_e) {
                    // Ignore disconnect errors
                }
                this._fileMonitorSignal = 0;
            }
            try {
                this._fileMonitor.cancel();
            } catch (_e) {
                // Ignore cancel errors
            }
            this._fileMonitor = null;
        }

        this._listeners.clear();
    }
}
