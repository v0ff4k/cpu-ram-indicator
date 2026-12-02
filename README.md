# CPU RAM Indicator

A small GNOME Shell extension that shows CPU load and RAM usage in the top
bar:

```
CPU 12%  RAM 11,1 / 15,6 GB
```

- CPU load is calculated from `/proc/stat` deltas every 3 seconds.
- The CPU value is colored from green to red depending on load.
- Both values use a fixed `#333333` background, so they stay readable with
  light and dark GNOME themes.
- No external dependencies.

## Installation

Install from [extensions.gnome.org](https://extensions.gnome.org/) or download
the ZIP and run:

```bash
gnome-extensions install --force cpu-ram-indicator@v0ff4k.github.io.zip
```

Log out and back in, then enable **CPU RAM Indicator** in the Extensions app.

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).
