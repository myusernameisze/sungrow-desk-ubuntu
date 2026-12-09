# Changelog

## 1.1

Ubuntu GNOME Shell port (`sungrow-desk@myusernameisze.github.io`) with full feature parity with `sungrow-desk` v1.1, built natively for Ubuntu 26.10 (GNOME Shell 47–51):

- **Native GNOME Shell extension & top-bar indicator**: single self-contained extension (`extension.js`) showing live `PV · Home · Bat %` telemetry in the Ubuntu top panel, with middle-click quick refresh and missing-config / stale / error states.
- **Live GTK4 theme, accent, and font integration (`lib/gtkTheme.js`)**: resolves the active GTK4 theme (`Yaru`, custom `gtk.gresource` / `~/.config/gtk-4.0/gtk.css` `@define-color` tokens), `org.gnome.desktop.interface` dark/light `color-scheme`, Ubuntu accent colors, and `Ubuntu Sans` typography at runtime without loading GTK inside GNOME Shell.
- **Bundled zero-dependency Modbus TCP collector (`collector/collector.py`)**: spawns and supervises `python3 -B collector/collector.py` using only the Python standard library; strictly read-only (`FC03` / `FC04`) with contiguous register batching, automatic single-register fallback, and `12 ms` inter-request spacing.
- **Fast 500 ms polling while open**: issues panel demand leases via `collector/ctl.py` (`500 ms` active polling for visible tab registers while the panel is open, returning to `10 s` background sweeps when closed), toggleable from Settings.
- **Dynamic SBS050 battery modules (`0..N`)**: automatically detects connected `SBS050-V11` packs from inverter telemetry and hides the module grid and `Batt` tab when no packs are active.
- **8-tab panel & Cairo visualizations (`lib/panel.js`, `lib/charts.js`)**: single-row tab bar (`Flows`, `History`, `Batt`, `Prod`, `Bank`, `Grid`, `Energy`, `Settings`) with keyboard navigation (`1`–`8`, `h`/`l`, `t`, `r`, `Esc`), live Cairo power-flow diagram, rolling 24-hour 5-minute `PV` / `Home` / `Bat %` chart (`~/.cache/sungrow-desk/history.json`), and cumulative `Today` / `Lifetime` energy flow diagrams.
- **Native GNOME Shell notifications**: dispatches `MessageTray` alerts for inverter fault/derating, off-grid/blackout transitions, and low battery reserve threshold, each independently toggleable.
- **Libadwaita Preferences window (`prefs.js`) & in-panel Settings**: edit inverter IP/host, port, unit ID, SBS050 unit IDs, fast polling, and notification toggles from either the `Settings` tab or GNOME Extensions Preferences, backed by `~/.config/sungrow-desk/config.env`.
- **Session D-Bus CLI interface**: exposes `io.github.myusernameisze.SungrowDesk` on `/io/github/myusernameisze/SungrowDesk` for scriptable status inspection, refresh, and panel toggling.
