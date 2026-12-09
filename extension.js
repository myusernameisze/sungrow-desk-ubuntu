import Gio from 'gi://Gio';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { GtkThemeManager } from './lib/gtkTheme.js';
import * as Model from './lib/model.js';
import { SungrowIndicator } from './lib/panel.js';
import { SungrowService } from './lib/service.js';

const DBUS_NAME = 'io.github.myusernameisze.SungrowDesk';
const DBUS_PATH = '/io/github/myusernameisze/SungrowDesk';

const DBUS_XML = `
<node>
  <interface name="${DBUS_NAME}">
    <method name="Refresh"/>
    <method name="Toggle"/>
    <method name="Status">
      <arg name="status" type="s" direction="out"/>
    </method>
  </interface>
</node>
`;

export default class SungrowDeskExtension extends Extension {
    enable() {
        try {
            this._themeManager = new GtkThemeManager();
            this._service = new SungrowService(this.path);
            this._service.start();

            this._indicator = new SungrowIndicator(
                this._service,
                this._themeManager,
                () => this.openPreferences()
            );
            Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');

            this._dbusImpl = Gio.DBusExportedObject.wrapJSObject(DBUS_XML, {
                Refresh: () => {
                    this._indicator?.refresh();
                },
                Toggle: () => {
                    this._indicator?.toggle();
                },
                Status: () => {
                    const snap = this._service ? this._service.getSnapshot() : {};
                    const nowSec = Math.floor(Date.now() / 1000);
                    const statusInfo = Model.overallStatus(snap, nowSec);
                    return JSON.stringify({
                        version: Model.VERSION,
                        ok: statusInfo.ok,
                        status: statusInfo.text,
                        updated: snap.updated || 0,
                        keys: snap.values ? Object.keys(snap.values).length : 0,
                        opened: Boolean(this._indicator?.menu?.isOpen),
                        gtkTheme: this._themeManager ? this._themeManager.getPalette().themeName : '',
                    });
                },
            });

            try {
                this._dbusImpl.export(Gio.DBus.session, DBUS_PATH);
            } catch (e) {
                console.warn(`SungrowDesk failed exporting D-Bus object: ${e.message}`);
            }

            this._dbusNameId = Gio.bus_own_name(
                Gio.BusType.SESSION,
                DBUS_NAME,
                Gio.BusNameOwnerFlags.NONE,
                null,
                null,
                null
            );
        } catch (e) {
            this.disable();
            throw e;
        }
    }

    disable() {
        if (this._dbusNameId) {
            Gio.bus_unown_name(this._dbusNameId);
            this._dbusNameId = 0;
        }

        if (this._dbusImpl) {
            try {
                this._dbusImpl.unexport();
            } catch (_e) {
                // Ignore unexport errors during teardown.
            }
            this._dbusImpl.run_dispose();
            this._dbusImpl = null;
        }

        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }

        if (this._service) {
            this._service.destroy();
            this._service = null;
        }

        if (this._themeManager) {
            this._themeManager.destroy();
            this._themeManager = null;
        }
    }
}
