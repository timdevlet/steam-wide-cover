// Preload: the only bridge between the privileged main process and the sandboxed renderer.
// Exposes `window.steamAPI` (contextIsolation on, nodeIntegration off).

import { contextBridge, type IpcRendererEvent, ipcRenderer } from "electron";
import type { AccountInfo, RestoreResult, RunOpts, RunResult } from "../core.js";
import type { AppSettings } from "./settings.js";

export type Ok<T> = { ok: true } & T;
export type Fail = { ok: false; error: string };
export type Result<T> = Ok<T> | Fail;

export type AppInfo = {
  platform: NodeJS.Platform;
  version: string;
  candidates: string[];
};

export type SteamDetect = {
  steamRoot: string;
  accounts: AccountInfo[];
  autoDetected: boolean;
};

export type RunEvent =
  | { type: "log"; message: string; level: string }
  | { type: "progress"; done: number; total: number; appid: string };

const subscribe =
  <T>(channel: string) =>
  (cb: (payload: T) => void): (() => void) => {
    const handler = (_e: IpcRendererEvent, payload: T) => cb(payload);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  };

const steamAPI = {
  getAppVersion: (): Promise<string> => ipcRenderer.invoke("app:version"),
  info: (): Promise<Result<AppInfo>> => ipcRenderer.invoke("app:info"),
  detectSteam: (steamPath: string | null): Promise<Result<SteamDetect>> =>
    ipcRenderer.invoke("steam:detect", steamPath),
  pickFolder: (options?: {
    title?: string;
    defaultPath?: string;
  }): Promise<Result<{ path: string | null }>> => ipcRenderer.invoke("dialog:pickFolder", options),
  reveal: (target: string): Promise<Result<Record<string, never>>> =>
    ipcRenderer.invoke("shell:reveal", target),
  run: (opts: RunOpts): Promise<Result<{ result: RunResult }>> =>
    ipcRenderer.invoke("run:start", opts),
  cancel: (): Promise<Result<{ cancelled: boolean }>> => ipcRenderer.invoke("run:cancel"),
  listBackups: (args: {
    steamRoot: string;
    accountId: string;
  }): Promise<Result<{ backups: AccountInfo["backups"] }>> =>
    ipcRenderer.invoke("backups:list", args),
  restoreBackup: (args: {
    steamRoot: string;
    accountId: string;
    name: string;
    apply: boolean;
  }): Promise<Result<{ result: RestoreResult }>> => ipcRenderer.invoke("backups:restore", args),
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke("settings:get"),
  saveSettings: (partial: Partial<AppSettings>): Promise<Result<Record<string, never>>> =>
    ipcRenderer.invoke("settings:save", partial),
  onRunEvent: subscribe<RunEvent>("run:event"),
};

export type SteamAPI = typeof steamAPI;

contextBridge.exposeInMainWorld("steamAPI", steamAPI);
