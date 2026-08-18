// electron/main.js — window, native dark theme, and the IPC surface for the UI.

import { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, shell } from "electron";
import { fork } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  UserError,
  accountLabel,
  candidateSteamRoots,
  clearCaches,
  findSteamRoot,
  gridDirFor,
  listAccounts,
  listBackups,
  restoreBackup,
} from "../src/core.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.join(here, "..");
const BACKGROUND = "#0e1520";

// app.getVersion() falls back to Electron's own version when the app is started
// from a script path rather than a directory, so read it from package.json.
const appVersion = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8")).version;
  } catch {
    return app.getVersion();
  }
})();

let mainWindow = null;

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1040,
    height: 860,
    minWidth: 720,
    minHeight: 600,
    show: false,
    backgroundColor: BACKGROUND,
    autoHideMenuBar: process.platform !== "darwin",
    // Frameless-ish chrome on both desktops so the dark theme reaches the title bar.
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 18, y: 18 } }
      : {}),
    ...(process.platform === "win32"
      ? {
          titleBarStyle: "hidden",
          titleBarOverlay: { color: BACKGROUND, symbolColor: "#8fa6bd", height: 46 },
        }
      : {}),
    webPreferences: {
      preload: path.join(here, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.loadFile(path.join(rootDir, "ui", "index.html"));

  // Keep external links out of the app window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });
}

function buildMenu() {
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);
    return;
  }
  // macOS needs a menu for the standard shortcuts (Cmd+Q, Cmd+C, Cmd+V) to work.
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: "appMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ]));
}

nativeTheme.themeSource = "dark";

app.whenReady().then(() => {
  buildMenu();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// ---------------------------------------------------------------------------
// Worker: the scan can take tens of seconds, so it runs outside the UI process.
// ---------------------------------------------------------------------------

let worker = null;

// Reuses the bundled Electron binary as a plain Node runtime, so no separate
// Node install is required for a packaged app.
function runInWorker(payload, onEvent) {
  return new Promise((resolve, reject) => {
    worker = fork(path.join(here, "worker.js"), [], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      execPath: process.execPath,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });

    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      worker?.kill();
      worker = null;
      fn(value);
    };

    worker.on("message", (msg) => {
      if (msg.type === "done") finish(resolve, msg.result);
      else if (msg.type === "error") finish(reject, Object.assign(new Error(msg.message), { userError: msg.userError }));
      else onEvent(msg);
    });
    worker.on("error", (err) => finish(reject, err));
    worker.on("exit", (code) => {
      if (!settled) finish(reject, new Error(`Worker exited unexpectedly (code ${code}).`));
    });
    worker.stderr?.on("data", (d) => onEvent({ type: "log", message: String(d).trimEnd(), level: "error" }));

    worker.send(payload);
  });
}

function cancelWorker() {
  if (!worker) return false;
  worker.kill();
  worker = null;
  return true;
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

const ok = (data) => ({ ok: true, ...data });
const fail = (err) => ({ ok: false, error: err instanceof UserError ? err.message : (err.message || String(err)) });

ipcMain.handle("app:info", () => ok({
  platform: process.platform,
  version: appVersion,
  candidates: candidateSteamRoots(),
}));

// Resolve the Steam root and enumerate its accounts + restorable backups.
ipcMain.handle("steam:detect", (_e, steamPath) => {
  try {
    clearCaches();
    const steamRoot = findSteamRoot(steamPath || null);
    if (!steamRoot) {
      return fail(new UserError("No Steam installation found in the usual places. Pick the Steam folder manually."));
    }
    const accounts = listAccounts(steamRoot).map((id) => ({
      id,
      label: accountLabel(steamRoot, id),
      gridDir: gridDirFor(steamRoot, id),
      backups: listBackups(steamRoot, id).map(({ name, fileCount }) => ({ name, fileCount })),
    }));
    return ok({ steamRoot, accounts, autoDetected: !steamPath });
  } catch (err) {
    return fail(err);
  }
});

ipcMain.handle("dialog:pickFolder", async (_e, { title, defaultPath } = {}) => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: title || "Choose a folder",
    defaultPath: defaultPath || undefined,
    properties: ["openDirectory", "createDirectory"],
  });
  return ok({ path: res.canceled ? null : res.filePaths[0] });
});

ipcMain.handle("shell:reveal", (_e, target) => {
  shell.openPath(target);
  return ok({});
});

ipcMain.handle("run:start", async (event, opts) => {
  if (worker) return fail(new UserError("A run is already in progress."));
  try {
    const result = await runInWorker({ action: "run", opts }, (msg) => {
      if (!event.sender.isDestroyed()) event.sender.send("run:event", msg);
    });
    return ok({ result });
  } catch (err) {
    return fail(err);
  }
});

ipcMain.handle("run:cancel", () => ok({ cancelled: cancelWorker() }));

ipcMain.handle("backups:list", (_e, { steamRoot, accountId }) => {
  try {
    return ok({ backups: listBackups(steamRoot, accountId) });
  } catch (err) {
    return fail(err);
  }
});

ipcMain.handle("backups:restore", (_e, { steamRoot, accountId, name, apply }) => {
  try {
    return ok({ result: restoreBackup(steamRoot, accountId, name, { apply }) });
  } catch (err) {
    return fail(err);
  }
});
