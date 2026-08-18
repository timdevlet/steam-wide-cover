import { useCallback, useEffect, useRef, useState } from "react";
import { AppHeader } from "./components/AppHeader";
import { Badge } from "./components/Badge";
import { IconButton } from "./components/IconButton";
import { TrashIcon } from "./components/icons";
import { SegmentedControl } from "./components/SegmentedControl";
import { LogFooter } from "./features/log/LogFooter";
import { LogView } from "./features/log/LogView";
import { MainView } from "./features/main/MainView";
import { SettingsView } from "./features/settings/SettingsView";
import { api } from "./stores/api";
import type { AccountInfo, AppSettings, LogEntry, RestoreResult, RunResult } from "./types";
import "./App.scss";

type View = "main" | "settings" | "logs";

const TABS = [
  { value: "main", label: "Main" },
  { value: "settings", label: "Settings" },
  { value: "logs", label: "Logs" },
] as const;

// Survives React Strict Mode's remount, which would otherwise auto-apply twice in dev.
let startupApplyStarted = false;

export default function App() {
  const [view, setView] = useState<View>("main");
  const [version, setVersion] = useState("");
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [steamRoot, setSteamRoot] = useState<string | null>(null);
  const [steamHint, setSteamHint] = useState("Looking for Steam…");
  const [steamOk, setSteamOk] = useState(false);
  const [accounts, setAccounts] = useState<AccountInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("Ready");
  const [statusKind, setStatusKind] = useState("");
  const [runResult, setRunResult] = useState<RunResult | null>(null);
  const [restoreResult, setRestoreResult] = useState<{
    result: RestoreResult;
    name: string;
    applied: boolean;
  } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [autoScroll, setAutoScroll] = useState(true);
  const logId = useRef(0);
  const cancelled = useRef(false);

  const appendLog = useCallback((message: string, level: LogEntry["level"] = "info") => {
    const id = ++logId.current;
    setLogs((prev) => [...prev, { id, message, level }]);
  }, []);

  const detect = useCallback(async (steamPath: string, preferredAccount?: string) => {
    setStatus("Looking for Steam…");
    setStatusKind("busy");
    const res = await api.detectSteam(steamPath.trim() || null);
    if (!res.ok) {
      setSteamRoot(null);
      setAccounts([]);
      setSteamHint(res.error);
      setSteamOk(false);
      setStatus("Steam not found");
      setStatusKind("bad");
      return null;
    }
    setSteamRoot(res.steamRoot);
    setAccounts(res.accounts);
    setSteamHint(res.autoDetected ? `Auto-detected: ${res.steamRoot}` : res.steamRoot);
    setSteamOk(true);
    const wanted =
      res.accounts.find((a) => a.id === preferredAccount)?.id ?? res.accounts[0]?.id ?? "";
    if (wanted && wanted !== preferredAccount) {
      const next = await api.saveSettings({ account: wanted });
      if (next.ok) setSettings((s) => (s ? { ...s, account: wanted } : s));
    }
    setStatus(res.accounts.length <= 1 ? "Ready" : `Ready — ${res.accounts.length} accounts found`);
    setStatusKind("");
    return wanted || null;
  }, []);

  const runWith = useCallback(
    async (s: AppSettings, apply: boolean) => {
      cancelled.current = false;
      setBusy(true);
      setRunResult(null);
      setRestoreResult(null);
      setProgress(apply ? { done: 0, total: 1 } : null);
      setLogs([]);
      logId.current = 0;
      setView("logs");
      setStatus(apply ? "Applying…" : "Scanning your library…");
      setStatusKind("busy");

      const res = await api.run({
        apply,
        steam: s.steamPath.trim() || null,
        account: s.allAccounts ? null : s.account || null,
        allAccounts: s.allAccounts,
        game: s.game.trim() || null,
        skipExisting: s.skipExisting,
        coversDir: s.coversDir.trim() || null,
      });

      if (cancelled.current) return;
      setBusy(false);
      setProgress(null);

      if (!res.ok) {
        setStatus(res.error.split("\n")[0] ?? res.error);
        setStatusKind("bad");
        appendLog(res.error, "error");
        return;
      }

      setRunResult(res.result);
      setView("main");
      const totals = res.result.totals;
      const failed = res.result.errors.length;
      if (failed) {
        setStatus(`Finished with ${failed} failure(s) — see the Logs tab.`);
        setStatusKind("bad");
      } else if (apply) {
        setStatus(`Done. Wrote ${totals.written} wide cover(s). Fully restart Steam to see them.`);
        setStatusKind("good");
        await detect(s.steamPath, s.account);
      } else {
        setStatus(`Preview complete — ${totals.written} new, see the plan below.`);
        setStatusKind("");
      }
    },
    [appendLog, detect],
  );

  useEffect(() => {
    void (async () => {
      const [ver, saved] = await Promise.all([api.getAppVersion(), api.getSettings()]);
      setVersion(ver);
      setSettings(saved);
      const account = await detect(saved.steamPath, saved.account);
      if (!saved.applyOnStartup || startupApplyStarted) return;
      if (!saved.allAccounts && !account) {
        setStatus("Auto-apply skipped — no Steam account found.");
        setStatusKind("bad");
        return;
      }
      startupApplyStarted = true;
      appendLog("Auto-apply on startup is enabled — writing covers.", "warn");
      await runWith({ ...saved, account: account ?? saved.account }, true);
    })();
  }, [appendLog, detect, runWith]);

  useEffect(() => {
    return api.onRunEvent((msg) => {
      if (msg.type === "log") {
        appendLog(msg.message, (msg.level as LogEntry["level"]) || "info");
      } else if (msg.type === "progress" && msg.total) {
        setProgress({ done: msg.done, total: msg.total });
        setStatus(`Applying… ${msg.done}/${msg.total}`);
        setStatusKind("busy");
      }
    });
  }, [appendLog]);

  const patchSettings = async (partial: Partial<AppSettings>) => {
    const res = await api.saveSettings(partial);
    if (!res.ok) return;
    setSettings((s) => (s ? { ...s, ...partial } : s));
  };

  const onRun = async () => {
    if (!settings || busy) return;
    await runWith(settings, settings.apply);
  };

  const onCancel = async () => {
    cancelled.current = true;
    await api.cancel();
    setBusy(false);
    setProgress(null);
    appendLog("\nCancelled.", "warn");
    setStatus("Cancelled");
    setStatusKind("bad");
  };

  const onRestore = async (name: string, apply: boolean) => {
    if (!settings || !steamRoot) return;
    setBusy(true);
    setStatus(apply ? "Restoring…" : "Previewing restore…");
    setStatusKind("busy");
    const res = await api.restoreBackup({
      steamRoot,
      accountId: settings.account,
      name,
      apply,
    });
    setBusy(false);
    if (!res.ok) {
      setStatus(res.error);
      setStatusKind("bad");
      appendLog(`Restore failed: ${res.error}`, "error");
      return;
    }
    setRestoreResult({ result: res.result, name, applied: apply });
    setRunResult(null);
    if (apply) {
      setStatus(`Restored ${res.result.restored} file(s). Restart Steam to see them.`);
      setStatusKind("good");
      await detect(settings.steamPath, settings.account);
    } else {
      setStatus(`${res.result.items.length} file(s) would be restored — confirm to proceed.`);
      setStatusKind("busy");
    }
  };

  if (!settings) return null;

  return (
    <>
      <AppHeader
        title="Steam Wide Cover"
        tabs={
          <SegmentedControl
            className="segmented--pill"
            ariaLabel="View"
            value={view}
            options={TABS}
            onChange={setView}
          />
        }
        actions={
          <>
            {version && <Badge>v{version}</Badge>}
            {view === "logs" && (
              <IconButton aria-label="Clear log" title="Clear log" onClick={() => setLogs([])}>
                <TrashIcon />
              </IconButton>
            )}
          </>
        }
      />

      {view === "main" && (
        <MainView
          settings={settings}
          steamRoot={steamRoot}
          steamHint={steamHint}
          steamOk={steamOk}
          accounts={accounts}
          busy={busy}
          status={status}
          statusKind={statusKind}
          progress={progress}
          runResult={runResult}
          restoreResult={restoreResult}
          onMode={(apply) => void patchSettings({ apply })}
          onRun={() => void onRun()}
          onCancel={() => void onCancel()}
          onRestore={(name, apply) => void onRestore(name, apply)}
          onRevealGrid={() => {
            const acc = accounts.find((a) => a.id === settings.account);
            if (acc) void api.reveal(acc.gridDir);
          }}
        />
      )}

      {view === "settings" && (
        <SettingsView
          settings={settings}
          steamHint={steamHint}
          steamOk={steamOk}
          accounts={accounts}
          busy={busy}
          onPatch={(partial) => void patchSettings(partial)}
          onDetect={() => void detect(settings.steamPath, settings.account)}
          onBrowseSteam={async () => {
            const res = await api.pickFolder({
              title: "Choose your Steam folder",
              defaultPath: steamRoot ?? undefined,
            });
            if (res.ok && res.path) {
              await patchSettings({ steamPath: res.path });
              await detect(res.path, settings.account);
            }
          }}
          onClearSteam={async () => {
            await patchSettings({ steamPath: "" });
            await detect("", settings.account);
          }}
          onBrowseCovers={async () => {
            const res = await api.pickFolder({
              title: "Choose a folder of wide backgrounds",
              defaultPath: settings.coversDir || undefined,
            });
            if (res.ok && res.path) await patchSettings({ coversDir: res.path });
          }}
        />
      )}

      {view === "logs" && (
        <>
          <LogView entries={logs} autoScroll={autoScroll} />
          <LogFooter
            autoScroll={autoScroll}
            onAutoScrollChange={setAutoScroll}
            count={logs.length}
          />
        </>
      )}
    </>
  );
}
