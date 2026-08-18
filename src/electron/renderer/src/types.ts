// Renderer-local aliases for the shared main-process types. Type-only re-exports — erased at
// build, so none of the node-side modules are ever loaded in the sandboxed renderer.

export type { AccountInfo, PlanItem, RestoreResult, RunResult } from "../../../core.js";
export type { AppSettings } from "../../settings.js";
export type { LogLevel } from "../../../core.js";

export interface LogEntry {
  id: number;
  level: import("../../../core.js").LogLevel;
  message: string;
}
