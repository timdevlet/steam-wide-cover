// The renderer's single seam to the preload bridge: every IPC call the UI makes goes through
// `api`, so `window.steamAPI` is touched nowhere else. Each method resolves the bridge lazily,
// per call — unit tests import this module where `window` does not exist.

import type { SteamAPI } from "../../../preload.js";

export type { SteamAPI } from "../../../preload.js";

export const api: SteamAPI = {
  getAppVersion: () => window.steamAPI.getAppVersion(),
  info: () => window.steamAPI.info(),
  detectSteam: (steamPath) => window.steamAPI.detectSteam(steamPath),
  pickFolder: (options) => window.steamAPI.pickFolder(options),
  reveal: (target) => window.steamAPI.reveal(target),
  run: (opts) => window.steamAPI.run(opts),
  cancel: () => window.steamAPI.cancel(),
  listBackups: (args) => window.steamAPI.listBackups(args),
  restoreBackup: (args) => window.steamAPI.restoreBackup(args),
  getSettings: () => window.steamAPI.getSettings(),
  saveSettings: (partial) => window.steamAPI.saveSettings(partial),
  onRunEvent: (cb) => window.steamAPI.onRunEvent(cb),
};
