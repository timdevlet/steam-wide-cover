// electron/worker.js — runs the scan/copy off the UI thread.
//
// Launched with child_process.fork() from the main process (the Electron binary
// running as plain Node), so it talks back over process.send().

import { UserError, run } from "../src/core.js";

function send(message) {
  process.send?.(message);
}

process.on("message", (msg) => {
  if (!msg || msg.action !== "run") return;
  try {
    const result = run(msg.opts, {
      onLog: (message, level) => send({ type: "log", message, level }),
      onProgress: (p) => send({ type: "progress", ...p }),
    });
    send({ type: "done", result });
  } catch (err) {
    send({ type: "error", message: err.message, userError: err instanceof UserError });
  }
});
