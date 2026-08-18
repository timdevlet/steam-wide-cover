// Persist UI preferences next to the packaged app's userData. launchAtLogin is applied by
// the main process via app.setLoginItemSettings (see main.ts).

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { app } from "electron";

export interface AppSettings {
  steamPath: string;
  account: string;
  allAccounts: boolean;
  game: string;
  coversDir: string;
  skipExisting: boolean;
  apply: boolean;
  // When true, the app is registered as an OS login item (Windows/macOS) and starts at sign-in.
  launchAtLogin: boolean;
  // When true, Apply runs by itself as soon as the app opens (writes covers, no prompt).
  applyOnStartup: boolean;
}

const DEFAULTS: AppSettings = {
  steamPath: "",
  account: "",
  allAccounts: false,
  game: "",
  coversDir: "",
  skipExisting: false,
  apply: false,
  launchAtLogin: false,
  applyOnStartup: false,
};

function settingsPath(): string {
  return path.join(app.getPath("userData"), "settings.json");
}

function coerce(raw: unknown): AppSettings {
  const obj = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    steamPath: typeof obj.steamPath === "string" ? obj.steamPath : DEFAULTS.steamPath,
    account: typeof obj.account === "string" ? obj.account : DEFAULTS.account,
    allAccounts: typeof obj.allAccounts === "boolean" ? obj.allAccounts : DEFAULTS.allAccounts,
    game: typeof obj.game === "string" ? obj.game : DEFAULTS.game,
    coversDir: typeof obj.coversDir === "string" ? obj.coversDir : DEFAULTS.coversDir,
    skipExisting: typeof obj.skipExisting === "boolean" ? obj.skipExisting : DEFAULTS.skipExisting,
    apply: typeof obj.apply === "boolean" ? obj.apply : DEFAULTS.apply,
    launchAtLogin:
      typeof obj.launchAtLogin === "boolean" ? obj.launchAtLogin : DEFAULTS.launchAtLogin,
    applyOnStartup:
      typeof obj.applyOnStartup === "boolean" ? obj.applyOnStartup : DEFAULTS.applyOnStartup,
  };
}

export async function getSettings(): Promise<AppSettings> {
  try {
    return coerce(JSON.parse(await readFile(settingsPath(), "utf8")));
  } catch {
    return { ...DEFAULTS };
  }
}

export async function saveSettings(partial: Partial<AppSettings>): Promise<AppSettings> {
  const next = { ...(await getSettings()), ...partial };
  const coerced = coerce(next);
  await writeFile(settingsPath(), `${JSON.stringify(coerced, null, 2)}\n`);
  return coerced;
}
