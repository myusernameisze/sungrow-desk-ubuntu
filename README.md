# Sungrow Desk for Ubuntu

[![GNOME Shell 47-51](https://img.shields.io/badge/GNOME%20Shell-47%E2%80%9351-4A86CF)](https://extensions.gnome.org/)
[![Python 3.10+ stdlib](https://img.shields.io/badge/Python-3.10%2B%20stdlib-3776AB)](https://www.python.org/)
[![Modbus TCP FC03 / FC04 Read-Only](https://img.shields.io/badge/Modbus%20TCP-FC03%20%2F%20FC04%20Read--Only-E95420)](https://modbus.org/)
[![License GPL-2.0](https://img.shields.io/badge/License-GPL--2.0-blue)](LICENSE)

Self-contained GNOME Shell extension (`sungrow-desk@myusernameisze.github.io`) for **Ubuntu 26.10** (**GNOME Shell 47–51**) providing real-time local monitoring of **Sungrow SH** hybrid inverters (`SHx.0RS` / `SHx.0RT` / `SHxT`) and optional **SBS050-V11** battery modules over **read-only Modbus TCP** (`FC03` / `FC04`). Zero cloud accounts, zero external Python packages—adapts live to your active **GTK4 / Yaru** dark or light theme, Ubuntu accent color, and `Ubuntu Sans` font.

![Sungrow Desk GNOME top-bar indicator and live power flows panel](docs/images/hero-flows-topbar.png)

## Panel Tabs & Visual Tour

The **GNOME top-bar indicator** displays a live `PV 4.8 kW · Home 1.3 kW · Bat 78% ↓2.4 kW` summary (`↓` charging / `↑` discharging) and prefixes `⚠` on missing configuration, stale snapshots, or Modbus errors. Left-click toggles the popup panel; middle-click triggers an immediate refresh.

| Tab | Shortcut | Telemetry & Visuals |
| :--- | :--- | :--- |
| **`Flows`** | `1` | Live directional Cairo power-flow diagram across `MPPT 1`, `MPPT 2`, `SOLAR PV`, Inverter hub (model + temperature), `BATTERY` (with per-pack `SBS050-V11` cards), `HOME`, and `GRID`, plus daily PV yield and grid voltage/frequency cards. |
| **`History`** | `2` | Rolling 24-hour 5-minute Cairo chart (`288` samples in `~/.cache/sungrow-desk/history.json`) with interactive `PV`, `Home`, and `Bat %` series pill toggles and peak/SoC summary cards. |
| **`Batt`** | `3`\* | Per-module telemetry cards (`SoC` progress bar, voltage, current, temperature, `SoH`) for dynamically discovered **SBS050-V11** packs (`1..N`; hidden automatically when no SBS modules are active, shifting shortcuts `3`–`7` to the remaining tabs). |
| **`Prod`** | `4` | Total PV array DC power hero card plus `MPPT 1` and `MPPT 2` power, voltage, and current breakdown. |
| **`Bank`** | `5` | Combined storage SoC hero card plus bank capacity, SoH, temperature, net power, voltage, and current. |
| **`Grid`** | `6` | Instantaneous home load hero card plus grid import, export, meter active power, phase voltage, frequency, and power factor. |
| **`Energy`** | `7` | Cumulative **`Today`** / **`Lifetime`** (`t` toggle) dual-leg Cairo energy flow diagram, **`PV Allocation`** and **`Home Supply Mix`** split bars, self-sufficiency, self-consumption, and net grid balance. |
| **`Settings`** | `8` | In-panel IP / Port / Unit ID (`Auto`) editor, `Fast polling while open (500 ms)` toggle, GNOME desktop notification switches (**Fault/derating**, **Off-grid/blackout**, **Low battery**), and read-only **Inverter** + **EMS** inspection cards. |

**Keyboard shortcuts** (when the popup panel is open and no text entry is focused):
- `1`–`8` (or `1`–`7` when `Batt` is hidden): jump directly to a tab
- `h` / `l`: previous / next tab
- `t`: toggle `Today` / `Lifetime` on the `Energy` tab
- `r`: refresh snapshot and history immediately
- `Esc`: close the panel

![24-Hour History chart and Cumulative Energy allocation tabs](docs/images/history-and-energy.png)
*`History` 24-hour rolling 5-minute chart (left) and `Energy` cumulative flow diagram with allocation and supply mix bars (right).*

![SBS050 Battery modules, PV Production, Storage Bank, and Grid tabs](docs/images/telemetry-tabs.png)
*Per-module `Batt` telemetry (`SBS050-V11`), `Prod` MPPT string breakdown, `Bank` storage overview, and `Grid` exchange and quality metrics.*

## Quick Start & Installation

### Requirements

- **Ubuntu 26.10** (or any Linux distro running **GNOME Shell 47–51** with `gnome-extensions`)
- **Python 3.10+** (standard library only—no `pip` packages required)
- A **Sungrow SH** hybrid inverter reachable on local TCP port `502`

### Install from Source

```bash
git clone https://github.com/myusernameisze/sungrow-desk-ubuntu.git
cd sungrow-desk-ubuntu
./install.sh
```

> [!NOTE]
> On a first-time Wayland install, GNOME Shell only scans `~/.local/share/gnome-shell/extensions/` at session startup. If `./install.sh` asks you to log out and back in once, do so and run `gnome-extensions enable sungrow-desk@myusernameisze.github.io` if not already enabled.

To build `dist/sungrow-desk@myusernameisze.github.io.shell-extension.zip` without installing:

```bash
./install.sh --pack-only
```

## Configuration & GTK4 Theme Integration

![Yaru Light Quick Settings tab and Libadwaita Preferences window](docs/images/settings-and-themes.png)

Sungrow Desk tracks `org.gnome.desktop.interface` (`color-scheme`, `gtk-theme`, `accent-color`, `font-name`, `monospace-font-name`) and extracts `@define-color` palette tokens directly from Yaru `gtk.gresource` or `~/.config/gtk-4.0/gtk.css`, updating the popup styling and Cairo charts live whenever your desktop theme or accent changes.

Configure the extension through any of four synchronized interfaces—all write `~/.config/sungrow-desk/config.env` with `0600` permissions:

1. **In-panel `Settings` tab** (press `8` with the panel open): edit **IP**, **Port**, and **ID** (`Auto` or `1`–`247`), click **Save**, and toggle **Fast polling while open (500 ms)** or desktop alerts.
2. **GNOME Extensions Preferences**: open the Libadwaita Preferences window via the Extensions app or `gnome-extensions prefs sungrow-desk@myusernameisze.github.io`.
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

| Variable | Default | Description |
| :--- | :--- | :--- |
| `SUNGROW_HOST` | *(required)* | Inverter / WiNet-S LAN IP address or hostname |
| `SUNGROW_PORT` | `502` | Modbus TCP port (`1`–`65535`) |
| `SUNGROW_UNIT_ID` | *(auto)* | Inverter Modbus Unit ID (`1`–`247`); auto-detected when omitted or empty |
| `SUNGROW_SBS_UNITS` | *(auto / `5,6,7,8`)* | Comma-separated `SBS050-V11` Unit IDs (`1`–`247`), or empty (`""`) to disable |
| `SUNGROW_FAST_POLLING` | `1` | Poll visible tab registers every `500 ms` while the panel is open (`1` / `0`) |
| `SUNGROW_NOTIFY_FAULT` | `1` | GNOME Shell alert on inverter fault, stop, or derating (`1` / `0`) |
| `SUNGROW_NOTIFY_OFFGRID` | `1` | GNOME Shell alert on off-grid / blackout transitions (`1` / `0`) |
| `SUNGROW_NOTIFY_LOW_BATTERY` | `1` | GNOME Shell alert when battery reaches reserve threshold (`1` / `0`) |

Environment path overrides supported by the service and collector: `SUNGROW_CONFIG` (config file path), `SUNGROW_CACHE_DIR` (`live.json` and `history.json` directory), and `SUNGROW_RUNTIME_DIR` (`collector.lock` and demand lease directory).

**Auto-discovery behavior**: When `SUNGROW_UNIT_ID` or `SUNGROW_SBS_UNITS` is omitted (or `SUNGROW_UNIT_ID` is empty/`Auto`), the collector queries the WiNet-S WebSocket endpoint (`wss://<host>:443/ws/home/overview`) and falls back to probing Modbus `FC04` across candidate unit IDs for the inverter. In the Libadwaita Preferences window, `SBS050 Battery Unit IDs` pre-fills `5,6,7,8` when unset in `config.env`—clear that field before clicking **Save** if you want to explicitly disable SBS polling (`SUNGROW_SBS_UNITS=`). The `Batt` tab and module cards hide automatically when no SBS modules are active.

## Enabling Static IP & Modbus TCP on Sungrow

Your **WiNet-S / WiNet-S2** module (or inverter LAN port) needs a **fixed LAN IP** and **Modbus TCP port `502`** enabled (often disabled by default on recent firmware) on a subnet reachable from your Ubuntu host.

### 1. Open the WiNet-S / WiNet-S2 Local Web Interface

- **Already on your LAN:** look up the dongle's IP in your router's DHCP table (often listed as `espressif` or `WiNet-S`) and open `http://<WINET_IP>`.
- **Direct hotspot:** press the multifunction button on the WiNet-S **3 times quickly**, join the `SG-WiNet-S...` Wi-Fi network (or use **iSolarCloud** -> *Support / Local Access* via QR code), and open `http://11.11.11.1` (or `http://192.168.12.1` on some firmware versions).

Log in with the local admin/installer account.

### 2. Set a Fixed IP

- **Recommended (router):** add a DHCP reservation for the WiNet-S MAC address on your router.
- **Alternative (on the WiNet-S):** open **Network Settings** (*Ethernet/LAN* or *WLAN*), switch from **DHCP** to **Static IP**, configure IP / Subnet Mask / Gateway / DNS, and save.

### 3. Enable Modbus TCP (Port 502) and Check the Unit ID

1. Go to **System** -> **Port Parameters** (or **Forwarding / Transfer Configuration**, depending on firmware).
2. Enable **Modbus TCP** on port **`502`**.
   - *Alternative via iSolarCloud (installer/O&M account):* **Settings** -> **Communication Parameters** -> communication module -> enable **Modbus TCP (port 502)**.
3. If your firmware has an **IP Whitelist**, add your Ubuntu host's IP or disable filtering on a trusted LAN.
4. Check **Device -> Device List** for the inverter's Modbus **Unit ID / Slave ID** (typically `1`) and save.

### 4. Test Connectivity

Replace `192.0.2.10` with your inverter's LAN IP (`--unit-id` is auto-detected from WiNet-S / Modbus when omitted):

```bash
# Verify TCP port 502 is reachable
nc -zv -w 3 192.0.2.10 502

# Test reading two registers (device code and DC power)
python3 -B ~/.local/share/gnome-shell/extensions/sungrow-desk@myusernameisze.github.io/collector/data/read_sensors.py \
  --host 192.0.2.10 sg_dev_code sg_total_dc_power
```

If `nc` succeeds but `read_sensors.py` times out or returns a Modbus exception, pass `--unit-id <ID>` explicitly using the value from the WiNet-S device list.

## How It Works & Architecture

Sungrow Desk bundles both the background Modbus collector and the GNOME Shell UI inside one extension:

1. **Collector (`lib/service.js` -> `collector/collector.py`)**: spawns and supervises `python3 -B collector/collector.py` over a single persistent, serialized Modbus TCP connection. It issues **strictly read-only** `FC03` / `FC04` requests, batches contiguous registers up to **125 words** (with single-register fallback), spaces frames by **`12 ms`** to protect the WiNet-S dongle, and runs dual-rate polling: **`500 ms`** demand leases (`collector/ctl.py lease <tab>`) for the open tab when fast polling is enabled, and a **`10 s`** full register sweep in the background. Snapshots and the 24-hour 5-minute ring buffer (`~/.cache/sungrow-desk/{live,history}.json`) are written atomically.
2. **GNOME Shell UI (`extension.js`, `lib/panel.js`, `lib/charts.js`, `lib/gtkTheme.js`, `prefs.js`)**: monitors `config.env` and the cache JSON files via `Gio.FileMonitor`, renders Cairo diagrams styled from live GTK4 tokens, dispatches `MessageTray` alerts on fault/derating, off-grid, and low-battery transitions, and exports a session D-Bus interface (`io.github.myusernameisze.SungrowDesk`).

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

# Check GNOME Shell logs for Sungrow Desk (current boot or Wayland unit)
journalctl --user -b /usr/bin/gnome-shell | grep -i sungrow
journalctl --user -u org.gnome.Shell@wayland.service -n 50 --no-pager | grep -i sungrow

# Verify the collector process is running
pgrep -af "sungrow-desk@myusernameisze.github.io/collector/collector.py"

# Inspect the live cache snapshot and 24h history count
jq '{updated, error, keys: (.values | length), pv: .values.sg_total_dc_power, soc: .values.sg_battery_level}' \
  ~/.cache/sungrow-desk/live.json
jq '{updated, points: (.points | length)}' ~/.cache/sungrow-desk/history.json

# List all supported inverter registers
python3 -B ~/.local/share/gnome-shell/extensions/sungrow-desk@myusernameisze.github.io/collector/data/read_sensors.py --list

# Regenerate documentation screenshots from repo root
gjs -m scripts/generate_renders.mjs
```

## Uninstall

```bash
./uninstall.sh
```

By default, `./uninstall.sh` preserves `~/.config/sungrow-desk` and `~/.cache/sungrow-desk`. To remove them as well:

```bash
./uninstall.sh --purge
```

## License

GNU General Public License v2.0 (GPL-2.0). See [LICENSE](LICENSE).
