// Runs the scan/copy off the UI thread. Launched with child_process.fork() from the main
// process (the Electron binary running as plain Node), so it talks back over process.send().

import { UserError, run, type RunOpts } from "../core.js";

function send(message: unknown): void {
  process.send?.(message);
}

process.on("message", (msg: { action?: string; opts?: RunOpts }) => {
  if (!msg || msg.action !== "run") return;
  try {
    const result = run(msg.opts ?? {}, {
      onLog: (message, level) => send({ type: "log", message, level }),
      onProgress: (p) => send({ type: "progress", ...p }),
    });
    send({ type: "done", result });
  } catch (err) {
    send({
      type: "error",
      message: err instanceof Error ? err.message : String(err),
      userError: err instanceof UserError,
    });
  }
});
