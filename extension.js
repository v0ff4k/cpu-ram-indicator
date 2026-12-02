// SPDX-License-Identifier: GPL-2.0-or-later
// Copyright (C) 2026 Vladimir (v0ff4k)
//
// Shows CPU load and RAM usage in the GNOME top bar:
// "CPU 12%  RAM 11,1 / 15,6 GB"
import GObject from 'gi://GObject';
import St from 'gi://St';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const UPDATE_INTERVAL = 3;  // seconds
const FIRST_SAMPLE_DELAY = 1; // seconds, so the first CPU delta is meaningful
const KB_PER_GIB = 1024 * 1024;

const LABEL_TEXT_COLOR = '#f0f0f0';
const LABEL_BACKGROUND = '#333333';

function loadTextAsync(path, cancellable) {
    return new Promise((resolve, reject) => {
        const file = Gio.File.new_for_path(path);
        file.load_contents_async(cancellable, (source, res) => {
            try {
                const [, contents] = source.load_contents_finish(res);
                resolve(new TextDecoder().decode(contents));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function parseMemory(text) {
    try {
        const values = {};
        for (const line of text.split('\n')) {
            const match = /^(\w+):\s+(\d+)/.exec(line);
            if (match)
                values[match[1]] = Number(match[2]);
        }

        const total = values.MemTotal;
        const available = values.MemAvailable ?? values.MemFree;
        if (!total || available === undefined)
            return null;

        return {total, used: total - available};
    } catch (e) {
        return null;
    }
}

function parseCpu(text) {
    try {
        const line = text.split('\n')[0];
        const parts = line.trim().split(/\s+/).slice(1).map(Number);
        if (parts.length < 4)
            return null;

        const [user = 0, nice = 0, system = 0, idle = 0,
            iowait = 0, irq = 0, softirq = 0, steal = 0] = parts;

        // guest/guest_nice are already included in user/nice, so skip them.
        const idleAll = idle + iowait;
        const nonIdle = user + nice + system + irq + softirq + steal;

        return {idle: idleAll, total: idleAll + nonIdle};
    } catch (e) {
        return null;
    }
}

function formatGb(kb) {
    return (kb / KB_PER_GIB).toFixed(1).replace('.', ',');
}

// 0% -> green, 50% -> yellow, 100% -> red (HSL hue 120 -> 0).
function usageColor(percent) {
    const p = Math.max(0, Math.min(100, percent));
    const hue = 120 * (1 - p / 100);
    const s = 0.85;
    const l = 0.55;

    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = l - c / 2;

    let r = 0, g = 0, b = 0;
    if (hue < 60)
        [r, g, b] = [c, x, 0];
    else
        [r, g, b] = [x, c, 0];

    const hex = v => Math.round((v + m) * 255).toString(16).padStart(2, '0');
    return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function makeLabel(styleClass) {
    return new St.Label({
        text: '—',
        y_align: Clutter.ActorAlign.CENTER,
        style_class: styleClass,
    });
}

class SystemUsageIndicator extends PanelMenu.Button {
    static {
        GObject.registerClass(this);
    }

    constructor() {
        super(0.0, 'CPU / RAM usage', true);

        this._cpuLabel = makeLabel('usage-label cpu-usage-label');
        this._ramLabel = makeLabel('usage-label ram-usage-label');
        this.add_child(this._cpuLabel);
        this.add_child(this._ramLabel);

        this._destroyed = false;
        this._updating = false;
        this._prevCpu = null;
        this._cancellable = new Gio.Cancellable();

        this._cpuLabel.text = 'CPU …';
        this._updateRam(null);

        this._update();
        this._firstSampleId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, FIRST_SAMPLE_DELAY * 1000, () => {
                this._firstSampleId = null;
                this._update();
                return GLib.SOURCE_REMOVE;
            });

        this._timeoutId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, UPDATE_INTERVAL, () => {
                this._update();
                return GLib.SOURCE_CONTINUE;
            });
    }

    async _update() {
        if (this._destroyed || this._updating)
            return;

        this._updating = true;
        try {
            const [memText, cpuText] = await Promise.all([
                loadTextAsync('/proc/meminfo', this._cancellable),
                loadTextAsync('/proc/stat', this._cancellable),
            ]);

            if (this._destroyed)
                return;

            this._updateRam(memText);
            this._updateCpu(cpuText);
        } catch (e) {
            if (!this._destroyed)
                console.error(`CPU RAM Indicator: failed to read system stats: ${e.message}`);
        } finally {
            this._updating = false;
        }
    }

    _updateCpu(text) {
        const cpu = parseCpu(text);
        const prev = this._prevCpu;
        this._prevCpu = cpu;

        if (!cpu) {
            this._cpuLabel.text = 'CPU —';
            return;
        }

        if (!prev) {
            this._cpuLabel.text = 'CPU …';
            return;
        }

        const dTotal = cpu.total - prev.total;
        const dIdle = cpu.idle - prev.idle;

        // Not enough data yet (or counters reset) — keep the old value.
        if (dTotal <= 0)
            return;

        const percent = Math.max(0, Math.min(100, 100 * (dTotal - dIdle) / dTotal));
        const rounded = Math.round(percent);

        this._cpuLabel.text = `CPU ${rounded}%`;
        this._cpuLabel.set_style(
            `color: ${usageColor(percent)}; background-color: ${LABEL_BACKGROUND};`);
    }

    _updateRam(text) {
        const mem = text ? parseMemory(text) : null;
        if (!mem) {
            this._ramLabel.text = 'RAM —';
            return;
        }
        this._ramLabel.text = `RAM ${formatGb(mem.used)} / ${formatGb(mem.total)} GB`;
        this._ramLabel.set_style(
            `color: ${LABEL_TEXT_COLOR}; background-color: ${LABEL_BACKGROUND};`);
    }

    destroy() {
        this._destroyed = true;
        this._cancellable.cancel();

        if (this._firstSampleId) {
            GLib.source_remove(this._firstSampleId);
            this._firstSampleId = null;
        }
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }

        this._cancellable = null;
        this._prevCpu = null;
        this._cpuLabel = null;
        this._ramLabel = null;

        super.destroy();
    }
}

export default class SystemUsageExtension extends Extension {
    enable() {
        this._indicator = new SystemUsageIndicator();
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, 'right');
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
