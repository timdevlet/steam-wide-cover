// src/core.js
//
// All of the logic for "replace each Steam game's wide cover with its background
// (hero) image". Shared by the CLI (steam-bg-to-widecover.js) and the Electron app.
//
// Zero dependencies — only Node's built-in fs/path/os modules.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export class UserError extends Error {}

// Extensions we recognise when looking for a source background.
export const IMAGE_EXTS = [".png", ".jpg", ".jpeg", ".webp", ".tga", ".bmp"];

// Extensions Steam actually loads from the grid folder. Copying anything else in
// produces a file Steam silently ignores, so those sources are skipped instead.
const STEAM_READABLE_EXTS = new Set([".png", ".jpg", ".jpeg"]);

export const BACKUP_PREFIX = "_widecover_backup_";

export function isDir(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

export function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

export function isImage(name) {
  return IMAGE_EXTS.includes(path.extname(name).toLowerCase());
}

function readdirSafe(dir, options) {
  try { return fs.readdirSync(dir, options); } catch { return []; }
}

// ---------------------------------------------------------------------------
// Steam discovery
// ---------------------------------------------------------------------------

export function candidateSteamRoots() {
  const home = os.homedir();
  if (process.platform === "darwin") {
    return [path.join(home, "Library", "Application Support", "Steam")];
  }
  if (process.platform === "win32") {
    const roots = [];
    if (process.env["ProgramFiles(x86)"]) roots.push(path.join(process.env["ProgramFiles(x86)"], "Steam"));
    if (process.env.ProgramFiles) roots.push(path.join(process.env.ProgramFiles, "Steam"));
    if (process.env.LOCALAPPDATA) roots.push(path.join(process.env.LOCALAPPDATA, "Steam"));
    roots.push("C:\\Program Files (x86)\\Steam");
    roots.push("C:\\Program Files\\Steam");
    return roots;
  }
  // linux & others
  return [
    path.join(home, ".steam", "steam"),
    path.join(home, ".local", "share", "Steam"),
    path.join(home, ".var", "app", "com.valvesoftware.Steam", "data", "Steam"),
  ];
}

export function findSteamRoot(override) {
  if (override) {
    if (!isDir(override)) throw new UserError(`Steam path does not exist or is not a directory: ${override}`);
    return override;
  }
  for (const c of candidateSteamRoots()) {
    if (isDir(c)) return c;
  }
  return null;
}

export function gridDirFor(steamRoot, accountId) {
  return path.join(steamRoot, "userdata", accountId, "config", "grid");
}

// ---------------------------------------------------------------------------
// Account discovery
// ---------------------------------------------------------------------------

// A real userdata account folder is a numeric Steam3 account id.
export function listAccounts(steamRoot) {
  const userdata = path.join(steamRoot, "userdata");
  if (!isDir(userdata)) return [];
  return readdirSafe(userdata, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d+$/.test(e.name) && e.name !== "0")
    .map((e) => e.name)
    .sort();
}

// Best-effort persona name for an account, read from its localconfig.vdf.
// Purely cosmetic — used to label the account picker in the GUI.
export function accountLabel(steamRoot, accountId) {
  const cfg = path.join(steamRoot, "userdata", accountId, "config", "localconfig.vdf");
  if (!isFile(cfg)) return null;
  let text;
  try { text = fs.readFileSync(cfg, "utf8"); } catch { return null; }
  const m = text.match(/"PersonaName"\s+"((?:[^"\\]|\\.)*)"/i);
  return m ? unescapeVdf(m[1]) : null;
}

export function resolveAccounts(steamRoot, opts) {
  const all = listAccounts(steamRoot);
  if (all.length === 0) throw new UserError(`No userdata accounts found under ${path.join(steamRoot, "userdata")}.`);

  if (opts.account) {
    const wanted = String(opts.account);
    if (!all.includes(wanted)) {
      throw new UserError(`Account ${wanted} not found. Available accounts: ${all.join(", ")}`);
    }
    return [wanted];
  }
  if (opts.allAccounts) return all;
  if (all.length === 1) return all;

  throw new UserError(
    `Multiple Steam accounts found: ${all.join(", ")}.\n` +
    `Pick one with --account <id>, or use --all-accounts to apply to all.`
  );
}

// ---------------------------------------------------------------------------
// Background-source discovery
// ---------------------------------------------------------------------------

// appcache/librarycache is account-independent and can hold thousands of entries,
// so it is scanned once per Steam root and reused for every account.
const cacheHeroCache = new Map();

export function discoverCacheHeroes(steamRoot, { refresh = false } = {}) {
  if (!refresh && cacheHeroCache.has(steamRoot)) return cacheHeroCache.get(steamRoot);

  const heroes = new Map(); // appid -> file
  const cacheDir = path.join(steamRoot, "appcache", "librarycache");
  for (const entry of readdirSafe(cacheDir, { withFileTypes: true })) {
    if (entry.isDirectory() && /^\d+$/.test(entry.name)) {
      // Current layout: librarycache/<appid>/library_hero.jpg
      const appid = entry.name;
      if (heroes.has(appid)) continue;
      for (const name of readdirSafe(path.join(cacheDir, appid))) {
        if (path.basename(name, path.extname(name)).toLowerCase() === "library_hero" && isImage(name)) {
          heroes.set(appid, path.join(cacheDir, appid, name));
          break;
        }
      }
    } else if (entry.isFile()) {
      // Older layout: librarycache/<appid>_library_hero.jpg
      const m = entry.name.match(/^(\d+)_library_hero\.(png|jpg|jpeg|webp|tga|bmp)$/i);
      if (m && !heroes.has(m[1])) heroes.set(m[1], path.join(cacheDir, entry.name));
    }
  }

  cacheHeroCache.set(steamRoot, heroes);
  return heroes;
}

export function clearCaches() {
  cacheHeroCache.clear();
}

// One pass over the grid folder, indexing both the custom heroes we can read from
// (<appid>_hero.<ext>) and the wide covers we would be replacing (<appid>.<ext>).
// Doing this once avoids re-reading the directory for every game in the library.
export function readGridIndex(gridDir) {
  const heroes = new Map();       // appid -> file
  const covers = new Map();       // appid -> [file, ...]
  for (const entry of readdirSafe(gridDir, { withFileTypes: true })) {
    if (!entry.isFile() || !isImage(entry.name)) continue;
    const full = path.join(gridDir, entry.name);
    const hero = entry.name.match(/^(\d+)_hero\.(png|jpg|jpeg|webp|tga|bmp)$/i);
    if (hero) {
      if (!heroes.has(hero[1])) heroes.set(hero[1], full);
      continue;
    }
    const base = path.basename(entry.name, path.extname(entry.name));
    if (/^\d+$/.test(base)) {
      if (!covers.has(base)) covers.set(base, []);
      covers.get(base).push(full);
    }
  }
  return { heroes, covers };
}

// Build appid -> { file, kind } for every game with a background available.
// The official cached hero wins; a custom grid hero fills the gaps.
export function discoverBackgrounds(steamRoot, gridDir, gridIndex) {
  const index = gridIndex || readGridIndex(gridDir);
  const sources = new Map();
  for (const [appid, file] of discoverCacheHeroes(steamRoot)) {
    sources.set(appid, { file, kind: "cache-hero" });
  }
  for (const [appid, file] of index.heroes) {
    if (!sources.has(appid)) sources.set(appid, { file, kind: "custom-hero" });
  }
  return sources;
}

// Scan a user-provided folder of wide backgrounds. A file matches a game when one
// of the maximal digit groups in its name equals a known appid (so "portal2-1222140"
// matches 1222140, not the stray "2"). Returns the matched covers keyed by appid
// plus the names of any images that matched no game in the library.
export function discoverFolderCovers(coversDir, known) {
  const covers = new Map(); // appid -> { file, name }
  const unmatched = [];
  for (const entry of readdirSafe(coversDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !isImage(entry.name)) continue;
    const groups = (path.basename(entry.name, path.extname(entry.name)).match(/\d+/g) || [])
      .filter((g) => known.has(g));
    if (groups.length === 0) { unmatched.push(entry.name); continue; }
    groups.sort((a, b) => b.length - a.length); // prefer the longest known appid
    const appid = groups[0];
    if (!covers.has(appid)) covers.set(appid, { file: path.join(coversDir, entry.name), name: entry.name });
  }
  return { covers, unmatched };
}

// Every digit group appearing in a covers folder's filenames — used to widen the
// set of appids we look names up for before we know which ones are real.
export function coversFolderAppidCandidates(coversDir) {
  const out = new Set();
  for (const entry of readdirSafe(coversDir, { withFileTypes: true })) {
    if (!entry.isFile() || !isImage(entry.name)) continue;
    for (const g of path.basename(entry.name, path.extname(entry.name)).match(/\d+/g) || []) out.add(g);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Game-name discovery (appid -> display name)
// ---------------------------------------------------------------------------

// VDF/ACF strings escape backslash and double-quote with a backslash.
function unescapeVdf(s) {
  return s.replace(/\\(["\\])/g, "$1");
}

// Find the steamapps directory inside a Steam library path (case variants).
function steamappsDir(libraryPath) {
  for (const variant of ["steamapps", "SteamApps"]) {
    const p = path.join(libraryPath, variant);
    if (isDir(p)) return p;
  }
  return null;
}

// Read every Steam library path from libraryfolders.vdf (new + old layouts),
// always including the primary Steam root itself.
export function listLibraryPaths(steamRoot) {
  const paths = new Set([steamRoot]);
  const candidates = [
    path.join(steamRoot, "steamapps", "libraryfolders.vdf"),
    path.join(steamRoot, "config", "libraryfolders.vdf"),
  ];
  for (const vdf of candidates) {
    if (!isFile(vdf)) continue;
    let text;
    try { text = fs.readFileSync(vdf, "utf8"); } catch { continue; }
    const re = /"path"\s+"((?:[^"\\]|\\.)*)"/g;
    let m;
    while ((m = re.exec(text)) !== null) paths.add(unescapeVdf(m[1]));
    break; // first existing file wins
  }
  return [...paths];
}

// Build appid -> display name by parsing appmanifest_<appid>.acf across every
// library. ACF is a simple VDF: we pull the first "name" value out of each file.
export function discoverGameNames(steamRoot) {
  const names = new Map();
  for (const lib of listLibraryPaths(steamRoot)) {
    const dir = steamappsDir(lib);
    if (!dir) continue;
    for (const entry of readdirSafe(dir)) {
      const m = entry.match(/^appmanifest_(\d+)\.acf$/i);
      if (!m || names.has(m[1])) continue;
      let text;
      try { text = fs.readFileSync(path.join(dir, entry), "utf8"); } catch { continue; }
      const nm = text.match(/"name"\s+"((?:[^"\\]|\\.)*)"/i);
      if (nm) names.set(m[1], unescapeVdf(nm[1]));
    }
  }
  return names;
}

// Parse Steam's binary appcache/appinfo.vdf into appid -> display name for the given
// appids. Unlike appmanifest_*.acf (installed games only), appinfo.vdf covers the
// user's ENTIRE owned library, so this fills in names for games that aren't installed.
// Fully defensive: any problem returns whatever was gathered so far (possibly empty)
// so the rest of the tool keeps working.
//
// Format (little-endian) — see SteamDatabase/SteamAppInfo:
//   header: magic uint32 (0x07564427 v39 / 0x07564428 v40 / 0x07564429 v41),
//           universe uint32, + int64 string-table offset when magic == v41.
//   v41 keys are uint32 indices into a string table at that offset; older versions
//   inline null-terminated key strings.
//   each app entry: appid uint32 (0 = EOF), size uint32 (bytes of the rest of the
//   entry), fixed fields, then a binary KeyValues blob whose root key is "appinfo".
export function discoverAppInfoNames(steamRoot, wantedAppids, onWarn) {
  const names = new Map();
  if (!wantedAppids || wantedAppids.size === 0) return names;
  const file = path.join(steamRoot, "appcache", "appinfo.vdf");
  if (!isFile(file)) return names;

  let buf;
  try { buf = fs.readFileSync(file); } catch { return names; }

  const cur = { p: 0 };
  const u32 = () => { const v = buf.readUInt32LE(cur.p); cur.p += 4; return v; };
  const readCString = () => {
    let end = buf.indexOf(0, cur.p);
    if (end < 0) end = buf.length;
    const s = buf.toString("utf8", cur.p, end);
    cur.p = end + 1;
    return s;
  };

  try {
    const magic = u32();
    if (magic !== 0x07564427 && magic !== 0x07564428 && magic !== 0x07564429) {
      onWarn?.(`appinfo.vdf: unrecognized format 0x${magic.toString(16)}; skipping name lookup.`);
      return names;
    }
    u32(); // universe

    // v41 (0x07564429): keys are indices into a string table stored elsewhere in the file.
    let strings = null;
    if (magic === 0x07564429) {
      const tableOffset = Number(buf.readBigInt64LE(cur.p)); cur.p += 8;
      const save = cur.p;
      cur.p = tableOffset;
      const count = u32();
      strings = new Array(count);
      for (let i = 0; i < count; i++) strings[i] = readCString();
      cur.p = save;
    }
    const hasStringTable = strings !== null;
    const fixedHeader = magic >= 0x07564428 ? 60 : 40; // bytes between `size` and the KV blob
    const readKey = hasStringTable ? () => strings[u32()] : readCString;

    // Read the body of a binary KeyValues object: [type, key, value]* until the 0x08 marker.
    const parseObject = () => {
      const obj = {};
      for (;;) {
        const type = buf[cur.p++];
        if (type === 0x08) break;            // end of object
        const key = readKey();
        switch (type) {
          case 0x00: obj[key] = parseObject(); break;            // nested object
          case 0x01: obj[key] = readCString(); break;            // string
          case 0x02: case 0x03: case 0x04: case 0x06: cur.p += 4; break; // int32/float/color/ptr
          case 0x07: case 0x0a: cur.p += 8; break;               // uint64 / int64
          default: throw new Error(`unknown KV type 0x${type.toString(16)}`);
        }
      }
      return obj;
    };

    while (cur.p + 8 <= buf.length) {
      const appid = u32();
      if (appid === 0) break;                // EOF marker
      const size = u32();
      const nextEntry = cur.p + size;
      if (nextEntry < cur.p || nextEntry > buf.length) break; // corrupt
      const id = String(appid);

      if (wantedAppids.has(id)) {
        try {
          cur.p += fixedHeader;
          if (buf[cur.p++] === 0x00) {        // root node is the "appinfo" object
            readKey();                        // consume root key ("appinfo")
            const info = parseObject();
            const name = info && info.common && info.common.name;
            if (typeof name === "string" && name) names.set(id, name);
          }
        } catch { /* skip this app, keep going */ }
      }

      cur.p = nextEntry;                      // resync regardless of parse outcome
    }
  } catch { /* return whatever we collected */ }

  return names;
}

// Resolve display names for the appids we are about to touch. Installed-game names
// win; appinfo.vdf fills the gaps for games that aren't installed.
export function resolveNames(steamRoot, wantedAppids, onWarn) {
  const names = discoverGameNames(steamRoot);
  for (const [id, nm] of discoverAppInfoNames(steamRoot, wantedAppids, onWarn)) {
    if (!names.has(id)) names.set(id, nm);
  }
  return names;
}

// ---------------------------------------------------------------------------
// Planning
// ---------------------------------------------------------------------------

export function timestamp(d = new Date()) {
  // Avoid Date formatting locale issues; produce YYYYMMDD-HHMMSS.
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

const sameFile = (a, b) => path.resolve(a) === path.resolve(b);

export function planAccount(steamRoot, accountId, opts, names) {
  const gridDir = gridDirFor(steamRoot, accountId);
  const gridIndex = readGridIndex(gridDir);
  const sources = discoverBackgrounds(steamRoot, gridDir, gridIndex);

  // A folder of wide backgrounds (if given) is the highest-priority source: a match
  // there overrides any hero art, and can introduce a wide cover for a library game
  // that has no hero at all (the known set spans heroes + installed games).
  let unmatchedCovers = [];
  if (opts.coversDir) {
    const known = new Set([...sources.keys(), ...(names ? names.keys() : [])]);
    const { covers, unmatched } = discoverFolderCovers(opts.coversDir, known);
    for (const [appid, c] of covers) {
      sources.set(appid, { file: c.file, kind: "folder-cover" });
    }
    unmatchedCovers = unmatched;
  }

  let appids = [...sources.keys()].sort((a, b) => Number(a) - Number(b));
  if (opts.game) {
    const wanted = String(opts.game).trim();
    appids = appids.filter((id) => id === wanted);
  }

  const items = [];
  for (const appid of appids) {
    const src = sources.get(appid);
    const srcExt = path.extname(src.file).toLowerCase();
    const dest = path.join(gridDir, `${appid}${srcExt}`);
    const existing = gridIndex.covers.get(appid) || [];

    let action;
    if (!STEAM_READABLE_EXTS.has(srcExt)) {
      // Steam would ignore the file, so writing it only litters the grid folder.
      action = "skip-format";
    } else if (existing.some((f) => sameFile(f, src.file))) {
      // The source is already the wide cover (e.g. a covers folder pointing at grid/).
      action = "skip-same";
    } else if (existing.length === 0) {
      action = "write";
    } else if (opts.skipExisting) {
      action = "skip-existing";
    } else {
      action = "overwrite";
    }

    items.push({
      appid,
      name: (names && names.get(appid)) || null,
      src,
      dest,
      existing,
      action,
    });
  }

  return { accountId, gridDir, items, unmatchedCovers };
}

export const ACTIONS = ["write", "overwrite", "skip-existing", "skip-same", "skip-format"];

export function countActions(items) {
  const counts = Object.fromEntries(ACTIONS.map((a) => [a, 0]));
  for (const it of items) counts[it.action]++;
  return counts;
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

// Copy a file without leaving a half-written destination behind: write to a temp
// name in the same directory, then rename into place.
function copyAtomic(src, dest) {
  const tmp = `${dest}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.copyFileSync(src, tmp);
    fs.renameSync(tmp, dest);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw err;
  }
}

export function executeAccount(plan, opts, hooks = {}) {
  const { onProgress, onLog } = hooks;
  const result = { written: 0, skipped: 0, backedUp: 0, backupDir: null, errors: [] };
  if (!opts.apply) return result;

  const backupDir = path.join(plan.gridDir, `${BACKUP_PREFIX}${timestamp()}`);
  const total = plan.items.length;
  let done = 0;

  for (const item of plan.items) {
    done++;
    if (item.action !== "write" && item.action !== "overwrite") {
      result.skipped++;
      onProgress?.({ done, total, appid: item.appid });
      continue;
    }

    // Anything that fails is reported and skipped; one unreadable file must not
    // abort the whole run, and a failed write must not lose the old cover.
    const moved = [];
    try {
      fs.mkdirSync(plan.gridDir, { recursive: true });

      // Back up existing wide-cover variants for this appid, then remove them so
      // Steam doesn't end up with two files for the same appid.
      if (item.existing.length > 0) {
        fs.mkdirSync(backupDir, { recursive: true });
        for (const f of item.existing) {
          const to = path.join(backupDir, path.basename(f));
          fs.renameSync(f, to);
          moved.push([f, to]);
        }
      }

      copyAtomic(item.src.file, item.dest);
      result.written++;
      result.backedUp += moved.length;
    } catch (err) {
      for (const [from, to] of moved.reverse()) {
        try { fs.renameSync(to, from); } catch { /* leave it in the backup folder */ }
      }
      result.errors.push({ appid: item.appid, message: err.message });
      onLog?.(`  FAILED  appid ${item.appid}: ${err.message}`, "error");
    }

    onProgress?.({ done, total, appid: item.appid });
  }

  if (result.backedUp > 0) result.backupDir = backupDir;
  // An empty backup folder would confuse the restore list.
  else { try { fs.rmdirSync(backupDir); } catch { /* never created, or not empty */ } }

  return result;
}

// ---------------------------------------------------------------------------
// Backups & restore
// ---------------------------------------------------------------------------

// Every _widecover_backup_* folder for an account, newest first.
export function listBackups(steamRoot, accountId) {
  const gridDir = gridDirFor(steamRoot, accountId);
  const out = [];
  for (const entry of readdirSafe(gridDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(BACKUP_PREFIX)) continue;
    const dir = path.join(gridDir, entry.name);
    const files = readdirSafe(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && isImage(e.name))
      .map((e) => e.name);
    out.push({
      name: entry.name,
      dir,
      fileCount: files.length,
      createdAt: entry.name.slice(BACKUP_PREFIX.length),
    });
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
}

// Move a backup's files back into the grid folder, removing the wide covers we
// wrote for those appids first (the replacement may use a different extension).
export function restoreBackup(steamRoot, accountId, backupName, opts = {}) {
  if (!backupName || !backupName.startsWith(BACKUP_PREFIX) || backupName.includes("/") || backupName.includes("\\")) {
    throw new UserError(`Not a wide-cover backup folder name: ${backupName}`);
  }
  const gridDir = gridDirFor(steamRoot, accountId);
  const backupDir = path.join(gridDir, backupName);
  if (!isDir(backupDir)) throw new UserError(`Backup folder not found: ${backupDir}`);

  const files = readdirSafe(backupDir, { withFileTypes: true })
    .filter((e) => e.isFile() && isImage(e.name))
    .map((e) => e.name)
    .sort();
  if (files.length === 0) throw new UserError(`Backup folder has no images: ${backupDir}`);

  const gridIndex = readGridIndex(gridDir);
  const result = { restored: 0, removed: 0, errors: [], items: [] };

  for (const name of files) {
    const appid = path.basename(name, path.extname(name));
    const current = (gridIndex.covers.get(appid) || []).filter((f) => !sameFile(f, path.join(backupDir, name)));
    result.items.push({ appid, file: name, replaces: current.map((f) => path.basename(f)) });
    if (!opts.apply) continue;
    try {
      for (const f of current) {
        fs.rmSync(f, { force: true });
        result.removed++;
      }
      fs.renameSync(path.join(backupDir, name), path.join(gridDir, name));
      result.restored++;
    } catch (err) {
      result.errors.push(`appid ${appid}: ${err.message}`);
    }
  }

  if (opts.apply && result.errors.length === 0) {
    try { fs.rmdirSync(backupDir); } catch { /* not empty — keep it */ }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

const ACTION_LABEL = {
  write: "write",
  overwrite: "overwrite",
  "skip-existing": "skip-existing",
  "skip-same": "skip-same",
  "skip-format": "skip-format",
};

function formatPlanLines(plan) {
  const lines = [];
  if (plan.items.length === 0) {
    lines.push(["  No games with a background (hero) image found.", "warn"]);
  } else {
    for (const it of plan.items) {
      const tag = ACTION_LABEL[it.action].padEnd(13);
      const rawName = it.name || "(unknown)";
      const name = (rawName.length > 30 ? rawName.slice(0, 29) + "…" : rawName).padEnd(30);
      // For a folder cover, show the matched image filename; src.file points into the
      // covers folder, so its basename is exactly the image the user dropped in.
      const srcLabel = it.src.kind === "folder-cover"
        ? `folder: ${path.basename(it.src.file)}`
        : it.src.kind.padEnd(11);
      lines.push([`  ${tag} appid ${it.appid.padEnd(8)} ${name} ${srcLabel} -> ${path.basename(it.dest)}`, "item"]);
    }
    const c = countActions(plan.items);
    const skipped = c["skip-existing"] + c["skip-same"] + c["skip-format"];
    lines.push([
      `  -> ${plan.items.length} game(s): ${c.write} new, ${c.overwrite} overwrite, ${skipped} skipped`,
      "info",
    ]);
    if (c["skip-format"] > 0) {
      lines.push([`  (${c["skip-format"]} background(s) skipped: Steam only reads .png/.jpg wide covers)`, "warn"]);
    }
  }
  if (plan.unmatchedCovers.length) {
    lines.push([`  (${plan.unmatchedCovers.length} image(s) in the covers folder matched no game in your library)`, "warn"]);
  }
  return lines;
}

// Run the whole operation. `onLog(message, level)` receives every human-readable
// line as it happens; the return value carries the structured plan for a UI.
//
// opts: { apply, steam, account, allAccounts, game, skipExisting, coversDir }
export function run(opts, hooks = {}) {
  const { onLog = () => {}, onProgress } = hooks;
  const log = (m, level = "info") => onLog(m, level);

  const steamRoot = findSteamRoot(opts.steam);
  if (!steamRoot) {
    throw new UserError(
      "Could not find a Steam installation in any of the usual locations:\n" +
      candidateSteamRoots().map((c) => `  - ${c}`).join("\n") +
      "\n\nIf Steam is installed elsewhere, set the Steam folder explicitly."
    );
  }
  log(`Steam found at: ${steamRoot}`);

  if (opts.coversDir) {
    if (!isDir(opts.coversDir)) throw new UserError(`Covers path does not exist or is not a directory: ${opts.coversDir}`);
    log(`Wide-background folder: ${opts.coversDir}`);
  }

  const accounts = resolveAccounts(steamRoot, opts);
  log(`Accounts: ${accounts.join(", ")}`);
  log(opts.apply ? "Mode: APPLY (writing files)" : "Mode: dry-run (no changes)", opts.apply ? "warn" : "info");

  // Resolve names only for the appids we actually reference — hero-art appids across
  // all accounts plus any appid named in the covers folder — so the lookup stays fast
  // and so appinfo validates which covers-folder numbers are real appids.
  const wanted = new Set(discoverCacheHeroes(steamRoot).keys());
  for (const accountId of accounts) {
    for (const appid of readGridIndex(gridDirFor(steamRoot, accountId)).heroes.keys()) wanted.add(appid);
  }
  if (opts.coversDir) {
    for (const g of coversFolderAppidCandidates(opts.coversDir)) wanted.add(g);
  }
  const names = resolveNames(steamRoot, wanted, (m) => log(m, "warn"));

  const plans = [];
  const totals = { written: 0, skipped: 0, backedUp: 0 };
  const backupDirs = [];
  const errors = [];

  for (const accountId of accounts) {
    const plan = planAccount(steamRoot, accountId, opts, names);
    log(`\nAccount ${accountId}  (grid: ${path.relative(steamRoot, plan.gridDir) || plan.gridDir})`);
    for (const [line, level] of formatPlanLines(plan)) log(line, level);

    if (opts.game && plan.items.length === 0) {
      log(`  appid ${opts.game} has no background available (cached hero, custom hero, or covers-folder match).`, "warn");
    }

    const res = executeAccount(plan, opts, { onProgress, onLog });
    totals.written += res.written;
    totals.skipped += res.skipped;
    totals.backedUp += res.backedUp;
    if (res.backupDir) backupDirs.push(res.backupDir);
    errors.push(...res.errors);
    plans.push({ ...plan, result: res });
  }

  if (opts.apply) {
    log(`\nDone. Wrote ${totals.written} wide cover(s), skipped ${totals.skipped}, backed up ${totals.backedUp} existing file(s).`,
      errors.length ? "warn" : "success");
    if (errors.length) log(`${errors.length} item(s) failed and were left unchanged.`, "error");
    if (backupDirs.length) {
      log("Backups saved to:");
      for (const d of backupDirs) log(`  ${d}`);
    }
    log("Fully restart Steam to see the new wide covers.", "success");
  } else {
    log("\nDry-run complete. Enable Apply to perform these changes.", "info");
  }

  return { steamRoot, accounts, plans, totals, backupDirs, errors };
}
