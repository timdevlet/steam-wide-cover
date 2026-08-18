// electron/preload.cjs — the only bridge between the renderer and Node.
// CommonJS on purpose: Electron preload scripts are not loaded as ES modules.

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  info: () => ipcRenderer.invoke("app:info"),
  detectSteam: (steamPath) => ipcRenderer.invoke("steam:detect", steamPath),
  pickFolder: (options) => ipcRenderer.invoke("dialog:pickFolder", options),
  reveal: (target) => ipcRenderer.invoke("shell:reveal", target),
  run: (opts) => ipcRenderer.invoke("run:start", opts),
  cancel: () => ipcRenderer.invoke("run:cancel"),
  listBackups: (args) => ipcRenderer.invoke("backups:list", args),
  restoreBackup: (args) => ipcRenderer.invoke("backups:restore", args),

  // Streamed log/progress events from the worker while a run is in flight.
  onRunEvent: (handler) => {
    const listener = (_event, msg) => handler(msg);
    ipcRenderer.on("run:event", listener);
    return () => ipcRenderer.removeListener("run:event", listener);
  },
});
