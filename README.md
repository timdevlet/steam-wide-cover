# Steam Wide Cover (steam-bg-to-widecover)

Finds your Steam install and, for **every game in your library**, uses that game's
**Background (hero)** image as its **Wide Cover** (the horizontal/landscape capsule
shown in the library grid & collections). In other words: *replace the wide cover
with the background.*

Ships as both a **desktop app** (Electron, dark theme, one screen, one button) and
the original **zero-dependency CLI**. Both share the same logic in `src/core.js`.

## The app

```sh
npm install     # only needed for the app; the CLI has no dependencies
npm start
```

Everything lives on one screen: Steam folder, account, optional single-game filter,
optional folder of your own wide backgrounds, "skip existing", a Preview/Apply
switch, and one **Run** button. Results show up as a table plus a full log, and a
**Restore** control undoes any previous run.

- **Preview** is the default and writes nothing.
- **Apply** writes the covers, backing up anything it replaces.
- **Restore** needs two clicks: the first shows exactly what would be put back, the
  second does it.
- Settings are remembered between launches.

### Building installers

```sh
npm run dist:mac   # dist/Steam Wide Cover-<version>-<arch>.dmg
npm run dist:win   # dist/Steam Wide Cover-<version>-x64.exe  (NSIS installer)
npm run dist       # whatever the current platform can produce
```

macOS builds are unsigned, so the first launch needs right-click → Open (or
System Settings → Privacy & Security → Open Anyway). There's no custom app icon,
so the default Electron one is used; drop a 512×512 `build/icon.png` in to change
that.

Two deliberate choices in the build config:

- `asar: false` — the app forks `electron/worker.js` as a real file, which is
  simplest when it isn't inside an archive.
- `npm run dist` goes through `scripts/build.mjs`, which adds Node's
  `--experimental-require-module` flag when the running Node is older than 22.12.
  electron-builder 26 needs `require(esm)` support, which older versions lack.

## The CLI

```sh
# Preview — auto-detects Steam, prints what would change, writes nothing:
node steam-bg-to-widecover.js

# Actually apply (existing wide covers are backed up first):
node steam-bg-to-widecover.js --apply
```

Requires Node.js 18+ and uses only the built-in `fs`/`path`/`os` modules.

### Options

| Flag | Meaning |
| --- | --- |
| `--apply` | Perform the changes (default is a dry-run preview). |
| `--steam <path>` | Override the Steam install root (auto-detected otherwise). |
| `--account <id>` | Use a specific `userdata` account id. |
| `--all-accounts` | Apply to every account found. |
| `--game <appid>` | Limit to a single game (handy for testing). |
| `--skip-existing` | Don't overwrite a wide cover that already exists. |
| `--covers <path>` | Folder of wide backgrounds; the appid must appear in each filename. A match overrides the hero art. |
| `--list-backups` | List the restorable backups for the selected account(s). |
| `--restore <name>` | Undo a run by restoring that backup folder (preview unless `--apply`). |
| `-h`, `--help` | Show help. |

Then **fully restart Steam** to see the new wide covers.

## How it works

For each game it locates a background image, preferring (in order):

0. A wide background from your own folder (`--covers <dir>` / the app's
   "Wide-background folder"). Highest priority — it overrides the hero art.
1. `appcache/librarycache/<appid>/library_hero.jpg` (current layout)
   or `appcache/librarycache/<appid>_library_hero.jpg` (older layout)
2. `userdata/<account>/config/grid/<appid>_hero.<ext>` (a custom hero you set)

It then writes that image into the wide-cover custom-art slot:

```
userdata/<account>/config/grid/<appid>.<ext>
```

Steam reads `grid/<appid>.<ext>` as the custom landscape capsule, so your wide
tiles will show the (larger) hero art.

Auto-detected Steam locations:

- **macOS:** `~/Library/Application Support/Steam`
- **Windows:** `%ProgramFiles(x86)%\Steam`, `%ProgramFiles%\Steam`, `%LOCALAPPDATA%\Steam`
- **Linux:** `~/.steam/steam`, `~/.local/share/Steam`, Flatpak data dir

### Bring your own wide backgrounds

Point the covers folder at images named however you like, as long as the game's
**appid appears somewhere in the filename** — e.g. `portal2-1222140-big.jpg`
(appid `1222140`). A file matches when one of the digit groups in its name is a
real appid in your library, so the stray `2` in `portal2` is ignored. Images that
match no game in your library are reported as a count and otherwise ignored.

### Game names in the preview

Every game is labelled with its **display name**, not just its appid. Names come
from `steamapps/appmanifest_<appid>.acf` across all library folders (installed
games) and from the binary `appcache/appinfo.vdf` (your entire owned library, so
names still appear for games that aren't installed). A game with no name found
shows as `(unknown)`; this is cosmetic and never affects which covers are written.

## Safety & undo

- **Preview by default.** Nothing changes until you choose Apply / pass `--apply`.
- Before overwriting, existing `grid/<appid>.*` files are moved into
  `grid/_widecover_backup_<timestamp>/`.
- New covers are written to a temp file and renamed into place, so an interrupted
  run can't leave a half-written image.
- If a single file fails, only that game is skipped (its backup is put straight
  back) and the run continues; failures are listed at the end.
- **To undo:** use **Restore** in the app, or
  `node steam-bg-to-widecover.js --restore <backup-name> --apply`.

## Notes

- Only games with a background available locally (a cached/custom hero, or a match
  in your covers folder) are processed.
- Steam only reads `.png`/`.jpg`/`.jpeg` grid art, so a background in some other
  format is reported and skipped rather than copied into a file Steam would ignore.
- Re-running is safe: it overwrites with a fresh backup, or skips with
  "skip existing".
- Hero art is wider than the capsule (roughly 1920×620 vs 920×430), so Steam crops
  it to fit. The file is copied as-is; nothing is re-encoded.

## Layout

```
src/core.js               shared logic (discovery, planning, copying, restore)
steam-bg-to-widecover.js  CLI wrapper
electron/main.js          app window + IPC
electron/preload.cjs      renderer bridge
electron/worker.js        runs the scan off the UI thread
ui/                       the single-page interface
```
