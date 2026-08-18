// Electron main process: window, native dark theme, and the IPC surface for the UI.
// The scan runs in a forked worker so a long library pass never freezes the window.

import { type ChildProcess, fork } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, shell } from "electron";
import {
  accountLabel,
  candidateSteamRoots,
  clearCaches,
  findSteamRoot,
  gridDirFor,
  listAccounts,
  listBackups,
  restoreBackup,
  UserError,
} from "../core.js";
import { type AppSettings, getSettings, saveSettings } from "./settings.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKGROUND = "#0d1117";

const appVersion = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"))
      .version as string;
  } catch {
    return app.getVersion();
  }
})();

let mainWindow: BrowserWindow | null = null;

function createWindow(): BrowserWindow {
  const w = new BrowserWindow({
    width: 1040,
    height: 860,
    minWidth: 720,
    minHeight: 600,
    show: false,
    backgroundColor: BACKGROUND,
    autoHideMenuBar: process.platform !== "darwin",
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 14, y: 16 } }
      : {}),
    ...(process.platform === "win32"
      ? {
          titleBarStyle: "hidden" as const,
          titleBarOverlay: { color: BACKGROUND, symbolColor: "#8b949e", height: 44 },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const devServerUrl = !app.isPackaged && process.env.VITE_DEV_SERVER_URL;
  if (devServerUrl) {
    void w.loadURL(devServerUrl);
  } else {
    void w.loadFile(path.join(__dirname, "renderer", "index.html"));
  }

  w.once("ready-to-show", () => w.show());
  w.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
  return w;
}

function buildMenu(): void {
  if (process.platform !== "darwin") {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ]),
  );
}

// Register/unregister the app as an OS login item (Windows/macOS) to match settings.launchAtLogin.
// Skipped for unpackaged (dev) runs, which would register the bare Electron binary.
function applyLaunchAtLogin(enabled: boolean): void {
  if (!app.isPackaged) return;
  if (process.platform !== "darwin" && process.platform !== "win32") return;
  app.setLoginItemSettings({ openAtLogin: enabled });
}

function workerScript(): string {
  // Packaged: the worker is unpacked next to the asar so fork() can exec it as a real file.
  return path.join(__dirname, "worker.cjs").replace("app.asar", "app.asar.unpacked");
}

let worker: ChildProcess | null = null;

function runInWorker(
  payload: { action: string; opts: unknown },
  onEvent: (msg: unknown) => void,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    worker = fork(workerScript(), [], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      execPath: process.execPath,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });

    let settled = false;
    const finish = (fn: (value: unknown) => void, value: unknown) => {
      if (settled) return;
      settled = true;
      worker?.kill();
      worker = null;
      fn(value);
    };

    worker.on(
      "message",
      (msg: { type?: string; result?: unknown; message?: string; userError?: boolean }) => {
        if (msg.type === "done") finish(resolve, msg.result);
        else if (msg.type === "error") {
          finish(reject, Object.assign(new Error(msg.message), { userError: msg.userError }));
        } else onEvent(msg);
      },
    );
    worker.on("error", (err) => finish(reject, err));
    worker.on("exit", (code) => {
      if (!settled) finish(reject, new Error(`Worker exited unexpectedly (code ${code}).`));
    });
    worker.stderr?.on("data", (d: Buffer) =>
      onEvent({ type: "log", message: String(d).trimEnd(), level: "error" }),
    );

    worker.send(payload);
  });
}

function cancelWorker(): boolean {
  if (!worker) return false;
  worker.kill();
  worker = null;
  return true;
}

const ok = <T extends object>(data: T) => ({ ok: true as const, ...data });
const fail = (err: unknown) => ({
  ok: false as const,
  error: err instanceof UserError ? err.message : err instanceof Error ? err.message : String(err),
});

nativeTheme.themeSource = "dark";

app.whenReady().then(async () => {
  buildMenu();
  const settings = await getSettings();
  applyLaunchAtLogin(settings.launchAtLogin);
  mainWindow = createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createWindow();
  });

  ipcMain.handle("app:version", () => appVersion);
  ipcMain.handle("app:info", () =>
    ok({
      platform: process.platform,
      version: appVersion,
      candidates: candidateSteamRoots(),
    }),
  );

  ipcMain.handle("steam:detect", (_e, steamPath: unknown) => {
    try {
      clearCaches();
      const override = typeof steamPath === "string" && steamPath.trim() ? steamPath.trim() : null;
      const steamRoot = findSteamRoot(override);
      if (!steamRoot) {
        return fail(
          new UserError(
            "No Steam installation found in the usual places. Pick the Steam folder manually.",
          ),
        );
      }
      const accounts = listAccounts(steamRoot).map((id) => ({
        id,
        label: accountLabel(steamRoot, id),
        gridDir: gridDirFor(steamRoot, id),
        backups: listBackups(steamRoot, id).map(({ name, fileCount }) => ({ name, fileCount })),
      }));
      return ok({ steamRoot, accounts, autoDetected: !override });
    } catch (err) {
      return fail(err);
    }
  });

  ipcMain.handle("dialog:pickFolder", async (_e, payload: unknown) => {
    const args = (typeof payload === "object" && payload !== null ? payload : {}) as {
      title?: string;
      defaultPath?: string;
    };
    const res = await dialog.showOpenDialog(mainWindow!, {
      title: args.title || "Choose a folder",
      defaultPath: args.defaultPath || undefined,
      properties: ["openDirectory", "createDirectory"],
    });
    return ok({ path: res.canceled ? null : (res.filePaths[0] ?? null) });
  });

  ipcMain.handle("shell:reveal", (_e, target: unknown) => {
    if (typeof target === "string") void shell.openPath(target);
    return ok({});
  });

  ipcMain.handle("run:start", async (event, opts: unknown) => {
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

  ipcMain.handle("backups:list", (_e, payload: unknown) => {
    const args = (typeof payload === "object" && payload !== null ? payload : {}) as {
      steamRoot?: string;
      accountId?: string;
    };
    try {
      if (!args.steamRoot || !args.accountId) return ok({ backups: [] });
      return ok({ backups: listBackups(args.steamRoot, args.accountId) });
    } catch (err) {
      return fail(err);
    }
  });

  ipcMain.handle("backups:restore", (_e, payload: unknown) => {
    const args = (typeof payload === "object" && payload !== null ? payload : {}) as {
      steamRoot?: string;
      accountId?: string;
      name?: string;
      apply?: boolean;
    };
    try {
      if (!args.steamRoot || !args.accountId || !args.name) {
        return fail(new UserError("Missing restore arguments."));
      }
      return ok({
        result: restoreBackup(args.steamRoot, args.accountId, args.name, { apply: !!args.apply }),
      });
    } catch (err) {
      return fail(err);
    }
  });

  ipcMain.handle("settings:get", () => getSettings());
  ipcMain.handle("settings:save", async (_e, partial: Partial<AppSettings>) => {
    const next = await saveSettings(partial);
    applyLaunchAtLogin(next.launchAtLogin);
    return ok({});
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
