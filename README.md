# Sungrow Desk for Ubuntu

A self-contained GNOME Shell extension (`sungrow-desk@myusernameisze.github.io`) for **Ubuntu 26.10** (GNOME Shell 47–51) providing real-time local monitoring of a **Sungrow SH series** hybrid inverter (e.g. SHx.0RS / SHx.0RT) and optional **SBS050-V11** battery packs via **read-only local Modbus TCP**.

Fully local: no cloud connection and no external Python dependencies. Automatically adapts to your active **GTK4 / Yaru theme**, dark or light mode, Ubuntu accent color, and `Ubuntu Sans` font.

---

## Features & Panel Tabs

- **Top-bar indicator**: displays live `PV · Home · Bat %` power summary in the GNOME top bar, flagging missing configuration, stale snapshots, or connection errors. Middle-click triggers an immediate refresh.
- **8-tab popup panel** with Cairo graphics and single-row tab navigation:
  1. **`Flows`** — Live animated/directional Cairo power flow diagram between PV, Inverter, Battery, Home, and Grid, plus current inverter status.
  2. **`History`** — Rolling 24-hour 5-minute chart (`~/.cache/sungrow-desk/history.json`) with interactive `PV`, `Home`, and `Bat %` series toggles and summary cards.
  3. **`Batt`** — Per-module telemetry for dynamically detected **SBS050-V11** battery packs (`0..N`; hidden automatically when no packs are active).
  4. **`Prod`** — PV array total DC power and per-MPPT (`MPPT 1` / `MPPT 2`) power, voltage, and current.
  5. **`Bank`** — Combined battery bank SoC, capacity, SoH, temperature, voltage, current, and power.
  6. **`Grid`** — Home load, grid import/export, meter active power, phase voltage, grid frequency, and power factor.
  7. **`Energy`** — Cumulative `Today` / `Lifetime` Cairo energy flow diagrams (PV allocation, home supply mix, self-sufficiency, self-consumption, and net grid balance).
  8. **`Settings`** — In-panel IP/Port/ID (`Auto` or explicit Unit ID) editor, `Fast polling while open (500 ms)` toggle, individual GNOME Shell notification toggles (**Fault/derating**, **Off-grid/blackout**, **Low battery**), and read-only Inverter + EMS details.
- **Keyboard shortcuts** (when the panel is open):
  - `1`–`8`: switch directly to tabs 1–8
  - `h` / `l`: switch to previous / next tab
  - `t`: toggle `Today` / `Lifetime` on the `Energy` tab
  - `r`: refresh snapshot and history immediately
  - `Esc`: close the panel
- **Live GTK4 theme integration**: reads `org.gnome.desktop.interface` (`color-scheme`, `gtk-theme`, `accent-color`, `font-name`) and extracts `@define-color` palette tokens from Yaru `gtk.gresource` or `~/.config/gtk-4.0/gtk.css` in real time.
- **Native GNOME Shell notifications & Libadwaita Preferences**: dispatches `MessageTray` alerts and provides a native GNOME Extensions `Preferences` window (`prefs.js`).

---

## How It Works

`sungrow-desk@myusernameisze.github.io` bundles both the background telemetry collector and the GNOME Shell UI inside a single extension:

1. **Background service (`lib/service.js` → `collector/collector.py`)**
   - Spawned and supervised automatically by GNOME Shell (`python3 -B collector/collector.py`).
   - Keeps one persistent, serialized Modbus TCP connection to the inverter's **WiNet-S / WiNet-S2** module (or Ethernet port) on port `502`.
   - **Read-only**: sends only Modbus `FC03` (Holding Registers) and `FC04` (Input Registers); never writes to the inverter.
   - **Contiguous register batching**: groups adjacent registers (up to 125 words) and falls back to single-register reads if a block is rejected.
   - **Dual-rate polling with 500 ms demand leases**: polls visible tab registers every `500 ms` while the panel is open (via `collector/ctl.py lease <tab>`) when fast polling is enabled, and sweeps the full register map every `10 s` in the background, with `12 ms` spacing between requests to avoid overloading the WiNet-S.
   - Records a rolling 24-hour 5-minute history (`~/.cache/sungrow-desk/history.json`), updates `~/.cache/sungrow-desk/live.json` atomically, and dispatches native GNOME Shell notifications on inverter fault/derating, off-grid transitions, and low battery alerts.

2. **GNOME Shell UI (`extension.js`, `lib/panel.js`, `lib/charts.js`, `lib/gtkTheme.js`, `prefs.js`)**
   - Watches `~/.config/sungrow-desk/config.env` and `~/.cache/sungrow-desk/{live,history}.json` via `Gio.FileMonitor`.
   - Renders Cairo charts/diagrams (`lib/charts.js`) styled dynamically from your GTK4 theme (`lib/gtkTheme.js`).
   - Exposes a session D-Bus service (`io.github.myusernameisze.SungrowDesk`) for CLI automation.

---

## Architecture

```mermaid
flowchart LR
    subgraph LAN["Local Network (LAN)"]
        INV["Sungrow SH Inverter<br/>+ WiNet-S / WiNet-S2<br/>Modbus TCP :502"]
        BAT["SBS050-V11 Battery Packs<br/>(optional, FC04 reg. 10740)"]
        BAT --- INV
    end

    subgraph HOST["Ubuntu 26.10 Host (GNOME Shell 47–51)"]
        CFG["~/.config/sungrow-desk/config.env<br/>(chmod 600)"]
        GTK["GTK4 Theme<br/>org.gnome.desktop.interface<br/>+ gtk.gresource / gtk.css"]

        subgraph EXT["GNOME Shell Extension · sungrow-desk@myusernameisze.github.io"]
            ENTRY["extension.js<br/>Top-bar indicator + D-Bus"]
            SVC["lib/service.js<br/>Collector lifecycle + MessageTray alerts"]
            PANEL["lib/panel.js + lib/charts.js<br/>8-tab panel + Cairo flows/charts"]
            THEME["lib/gtkTheme.js<br/>Live palette, accent & font"]
            PREFS["prefs.js<br/>Libadwaita Preferences"]
            ENTRY --> PANEL
            ENTRY --> SVC
            THEME --> PANEL
        end

        subgraph PY["python3 -B collector/collector.py"]
            COL["500 ms / 10 s Scheduler<br/>Contiguous batching + demand leases"]
            MOD["read_sensors.py + sbs.py<br/>FC03 / FC04 only (read-only)"]
            DER["sungrow_derived.py + history.py<br/>Derived metrics & 24h ring buffer"]
            COL --> MOD
            MOD --> DER
        end

        CACHE["~/.cache/sungrow-desk/<br/>live.json + history.json"]
    end

    CFG -. "config / env" .-> SVC
    PANEL -- "ctl.py set" --> CFG
    PREFS -- "ctl.py set" --> CFG
    GTK -- "GSettings + CSS tokens" --> THEME
    SVC -- "spawns" --> PY
    MOD <-- "TCP :502 (FC03/FC04)" --> INV
    DER -- "tmp + rename" --> CACHE
    CACHE -- "Gio.FileMonitor" --> SVC
```

---

## Enabling Static IP and Modbus TCP on Sungrow

Your **WiNet-S / WiNet-S2** module (or inverter LAN port) must have a **fixed LAN IP** and **Modbus TCP port 502** enabled (often disabled by default on recent firmware). Your PC and inverter must be on the same LAN (or routable subnets with TCP port `502` open).

### 1. Open the WiNet-S / WiNet-S2 Local Web Interface

- **Already on your LAN:** find the dongle's current IP in your router's DHCP table (often listed as `espressif` or `WiNet-S`) and open `http://<WINET_IP>`.
- **Direct hotspot:** press the multifunction button on the WiNet-S **3 times quickly**, connect to the `SG-WiNet-S...` Wi-Fi network (or use **iSolarCloud** -> *Support / Local Access* via QR code), and open `http://11.11.11.1` (or `http://192.168.12.1` on some firmware versions).

Log in with the local admin/installer account (check your dongle manual or installer label if credentials were changed).

### 2. Set a Fixed IP

- **Recommended (router):** add a DHCP reservation for the WiNet-S MAC address on your router.
- **Alternative (on the WiNet-S):** go to **Network Settings** (*Ethernet/LAN* or *WLAN*), switch from **DHCP** to **Static IP**, configure IP / Subnet Mask / Gateway / DNS for your LAN, and save.

### 3. Enable Modbus TCP (Port 502) and Check the Unit ID

1. Go to **System** -> **Port Parameters** (or **Forwarding / Transfer Configuration**, depending on firmware).
2. Enable **Modbus TCP** on port **`502`**.
   - *Alternative via iSolarCloud (installer/O&M account):* **Settings** -> **Communication Parameters** -> communication module -> enable **Modbus TCP (port 502)**.
3. If your firmware has an **IP Whitelist**, add your Ubuntu host's IP or disable filtering on a trusted LAN.
4. Check **Device -> Device List** for the inverter's Modbus **Unit ID / Slave ID** (usually `1`, sometimes another ID on multi-device/RS485 setups) and save.

### 4. Test Connectivity

Replace `192.0.2.10` with your inverter's LAN IP (`--unit-id` is auto-detected from WiNet-S / Modbus when omitted):

```bash
# Verify TCP port 502 is open
nc -zv -w 3 192.0.2.10 502

# Test reading two registers (device code and DC power; auto-discovers Unit ID)
python3 -B ~/.local/share/gnome-shell/extensions/sungrow-desk@myusernameisze.github.io/collector/data/read_sensors.py \
  --host 192.0.2.10 sg_dev_code sg_total_dc_power
```

If `nc` succeeds but `read_sensors.py` times out or returns a Modbus exception, pass `--unit-id <ID>` explicitly using the value from the WiNet-S device list.

---

## Requirements

- **Ubuntu 26.10** (or any distro running **GNOME Shell 47–51** with `gnome-extensions`)
- **Python 3.10+** (standard library only)

---

## Installation

```bash
git clone https://github.com/myusernameisze/sungrow-desk-ubuntu.git
cd sungrow-desk-ubuntu
./install.sh
```

> On a first-time Wayland install, GNOME Shell only scans `~/.local/share/gnome-shell/extensions/` on session startup. If `./install.sh` instructs you to log out and back in once, do so and run `gnome-extensions enable sungrow-desk@myusernameisze.github.io` if not already enabled.

To build the `.shell-extension.zip` archive in `dist/` without installing:

```bash
./install.sh --pack-only
```

### Configuration

Configure Sungrow Desk using any of these synchronized interfaces (all persist to `~/.config/sungrow-desk/config.env` with `0600` permissions):

1. **In-panel `Settings` tab** (open the top-bar widget and press `8`): enter your inverter **IP**, **Port** (`502`), and optional **ID** (leave empty/`Auto` to auto-detect), click **Save**, and toggle **Fast polling while open (500 ms)** or desktop notifications (**Fault/derating**, **Off-grid/blackout**, **Low battery**).
2. **GNOME Extensions Preferences**: run `gnome-extensions prefs sungrow-desk@myusernameisze.github.io` (or open Preferences from the Extensions app) to configure **Inverter IP / Host**, **Modbus TCP Port**, **Inverter Unit ID** (`0` = auto-detect), **SBS050 Battery Unit IDs**, fast polling, and notifications in a Libadwaita window.
3. **CLI (`ctl.py set`)**:

```bash
python3 -B ~/.local/share/gnome-shell/extensions/sungrow-desk@myusernameisze.github.io/collector/ctl.py set \
  --host 192.0.2.10 \
  --port 502
```

4. **Config file (`~/.config/sungrow-desk/config.env`)**:

```ini
SUNGROW_HOST=192.0.2.10
SUNGROW_PORT=502
# SUNGROW_UNIT_ID=       # omit or leave empty to auto-detect from WiNet-S / Modbus
# SUNGROW_SBS_UNITS=     # omit to auto-detect from WiNet-S, or set empty to disable
SUNGROW_FAST_POLLING=1
SUNGROW_NOTIFY_FAULT=1
SUNGROW_NOTIFY_OFFGRID=1
SUNGROW_NOTIFY_LOW_BATTERY=1
```

> `SUNGROW_UNIT_ID` and `SUNGROW_SBS_UNITS` are auto-detected from WiNet-S (or Modbus `FC04` probe for the inverter Unit ID) by default when omitted or when `SUNGROW_UNIT_ID` is left empty (`Auto`). If you do not have **SBS050-V11** battery packs and want to skip SBS polling explicitly, leave `SBS050 Battery Unit IDs` empty in Preferences (or pass `--sbs-units ""`). The `Batt` tab and module grid hide automatically when no SBS modules are active.

---

## D-Bus CLI & Troubleshooting

### Session D-Bus Commands

```bash
# Inspect live extension/collector status
gdbus call --session \
  --dest io.github.myusernameisze.SungrowDesk \
  --object-path /io/github/myusernameisze/SungrowDesk \
  --method io.github.myusernameisze.SungrowDesk.Status

# Trigger an immediate refresh
gdbus call --session \
  --dest io.github.myusernameisze.SungrowDesk \
  --object-path /io/github/myusernameisze/SungrowDesk \
  --method io.github.myusernameisze.SungrowDesk.Refresh

# Toggle the popup panel
gdbus call --session \
  --dest io.github.myusernameisze.SungrowDesk \
  --object-path /io/github/myusernameisze/SungrowDesk \
  --method io.github.myusernameisze.SungrowDesk.Toggle
```

### Troubleshooting

```bash
# Check GNOME Shell extension state
gnome-extensions info sungrow-desk@myusernameisze.github.io

# Check GNOME Shell logs for Sungrow Desk
journalctl --user -u org.gnome.Shell@wayland.service -n 50 --no-pager | grep -i sungrow

# Verify the collector process is running
pgrep -af "sungrow-desk@myusernameisze.github.io/collector/collector.py"

# Inspect the live cache snapshot and 24h history count
jq '{updated, error, keys: (.values | length), pv: .values.sg_total_dc_power, soc: .values.sg_battery_level}' \
  ~/.cache/sungrow-desk/live.json
jq '{updated, points: (.points | length)}' ~/.cache/sungrow-desk/history.json

# List all supported inverter registers
python3 -B ~/.local/share/gnome-shell/extensions/sungrow-desk@myusernameisze.github.io/collector/data/read_sensors.py --list
```

---

## Uninstall

```bash
./uninstall.sh
```

By default, `./uninstall.sh` preserves `~/.config/sungrow-desk` and `~/.cache/sungrow-desk`. To remove them as well:

```bash
./uninstall.sh --purge
```

---

## License

GNU General Public License v2.0 (GPL-2.0). See [LICENSE](LICENSE).
