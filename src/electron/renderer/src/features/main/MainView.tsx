import { useEffect, useState } from "react";
import { ConfirmPopover } from "../../components/ConfirmPopover";
import { SegmentedControl } from "../../components/SegmentedControl";
import { SelectMenu } from "../../components/SelectMenu";
import { StatusPill } from "../../components/StatusPill";
import { Truncate } from "../../components/Truncate";
import type { AccountInfo, AppSettings, RestoreResult, RunResult } from "../../types";
import "./MainView.scss";

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() ?? "";
}

function prettyBackup(name: string): string {
  const m = name.match(/(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}` : name;
}

const MODE_OPTIONS = [
  { value: "preview", label: "Preview" },
  { value: "apply", label: "Apply" },
] as const;

export function MainView({
  settings,
  steamRoot,
  steamHint,
  steamOk,
  accounts,
  busy,
  status,
  statusKind,
  progress,
  runResult,
  restoreResult,
  onMode,
  onRun,
  onCancel,
  onRestore,
  onRevealGrid,
}: {
  settings: AppSettings;
  steamRoot: string | null;
  steamHint: string;
  steamOk: boolean;
  accounts: AccountInfo[];
  busy: boolean;
  status: string;
  statusKind: string;
  progress: { done: number; total: number } | null;
  runResult: RunResult | null;
  restoreResult: { result: RestoreResult; name: string; applied: boolean } | null;
  onMode: (apply: boolean) => void;
  onRun: () => void;
  onCancel: () => void;
  onRestore: (name: string, apply: boolean) => void;
  onRevealGrid: () => void;
}) {
  const account = accounts.find((a) => a.id === settings.account);
  const backups = account?.backups ?? [];
  const [backupValue, setBackupValue] = useState(backups[0]?.name ?? "");
  useEffect(() => {
    if (!backups.some((b) => b.name === backupValue)) setBackupValue(backups[0]?.name ?? "");
  }, [backups, backupValue]);

  return (
    <div className="main-view">
      <section className="run-card">
        <div className="run-status">
          <StatusPill state={steamOk ? "ok" : "off"}>{steamHint}</StatusPill>
          {steamRoot && account && !settings.allAccounts && (
            <button type="button" className="linkish" onClick={onRevealGrid}>
              Open grid folder
            </button>
          )}
        </div>
        <div className="run-bar">
          <SegmentedControl
            ariaLabel="Mode"
            value={settings.apply ? "apply" : "preview"}
            options={MODE_OPTIONS}
            onChange={(v) => onMode(v === "apply")}
          />
          {busy ? (
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={!steamRoot || accounts.length === 0}
              onClick={onRun}
            >
              {settings.apply ? "Apply covers" : "Run preview"}
            </button>
          )}
        </div>
        {progress && (
          <div className="progress">
            <div
              className="progress-bar"
              style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
            />
          </div>
        )}
      </section>

      <section className="results-card">
        <div className="results-head">
          <h3>Plan</h3>
          <div className="restore">
            <SelectMenu
              ariaLabel="Backup to restore"
              value={backupValue}
              options={
                backups.length === 0
                  ? [{ value: "", label: "No backups to restore" }]
                  : backups.map((b) => ({
                      value: b.name,
                      label: `${prettyBackup(b.name)} · ${b.fileCount} file(s)`,
                    }))
              }
              onValueChange={setBackupValue}
              disabled={busy || backups.length === 0}
            />
            <ConfirmPopover
              trigger="Restore"
              disabled={busy || backups.length === 0}
              title={`Restore ${prettyBackup(backupValue)}?`}
              description="Existing wide covers for those games will be replaced. This cannot be undone except by running again."
              confirmLabel="Restore"
              confirmVariant="danger"
              onConfirm={() => onRestore(backupValue, true)}
            />
          </div>
        </div>

        {restoreResult ? (
          <RestoreTable restore={restoreResult} />
        ) : runResult ? (
          <PlanTable result={runResult} applied={settings.apply} />
        ) : (
          <p className="empty">Press Run preview to see what would change.</p>
        )}
      </section>

      <footer className={`status-bar ${statusKind}`}>
        <span>{status}</span>
      </footer>
    </div>
  );
}

function PlanTable({ result, applied }: { result: RunResult; applied: boolean }) {
  const totals = { write: 0, overwrite: 0, skipped: 0, failed: result.errors.length };
  for (const plan of result.plans) {
    for (const item of plan.items) {
      if (item.action === "write") totals.write++;
      else if (item.action === "overwrite") totals.overwrite++;
      else totals.skipped++;
    }
  }

  return (
    <>
      <div className="chips">
        <span className="chip new">
          <b>{totals.write}</b> {applied ? "written" : "new"}
        </span>
        <span className="chip over">
          <b>{totals.overwrite}</b> {applied ? "replaced" : "to overwrite"}
        </span>
        <span className="chip skip">
          <b>{totals.skipped}</b> skipped
        </span>
        {totals.failed > 0 && (
          <span className="chip bad">
            <b>{totals.failed}</b> failed
          </span>
        )}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Action</th>
              <th>App ID</th>
              <th>Game</th>
              <th>Source</th>
              <th>Wide cover</th>
            </tr>
          </thead>
          <tbody>
            {result.plans.map((plan) => {
              const failed = new Set(plan.result.errors.map((e) => e.appid));
              return [
                result.plans.length > 1 ? (
                  <tr key={`g-${plan.accountId}`} className="group">
                    <td colSpan={5}>Account {plan.accountId}</td>
                  </tr>
                ) : null,
                ...plan.items.map((item) => {
                  const isFail = failed.has(item.appid);
                  const action = isFail ? "fail" : item.action;
                  return (
                    <tr key={`${plan.accountId}-${item.appid}`}>
                      <td>
                        <span className={`act ${action.startsWith("skip") ? "skip" : action}`}>
                          {isFail ? "failed" : item.action}
                        </span>
                      </td>
                      <td className="mono">{item.appid}</td>
                      <td>
                        <Truncate text={item.name || "(unknown)"} />
                      </td>
                      <td>
                        {item.src.kind === "folder-cover" ? baseName(item.src.file) : item.src.kind}
                      </td>
                      <td className="mono">{baseName(item.dest)}</td>
                    </tr>
                  );
                }),
              ];
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function RestoreTable({
  restore,
}: {
  restore: { result: RestoreResult; name: string; applied: boolean };
}) {
  return (
    <>
      <div className="chips">
        <span className="chip over">
          <b>{restore.result.restored || restore.result.items.length}</b>{" "}
          {restore.applied ? "restored" : "would restore"}
        </span>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Action</th>
              <th>App ID</th>
              <th>File</th>
              <th>Replaces</th>
            </tr>
          </thead>
          <tbody>
            <tr className="group">
              <td colSpan={4}>
                {restore.applied ? "Restored" : "Restore preview"} — {prettyBackup(restore.name)}
              </td>
            </tr>
            {restore.result.items.map((item) => (
              <tr key={item.appid}>
                <td>
                  <span className="act overwrite">{restore.applied ? "restored" : "restore"}</span>
                </td>
                <td className="mono">{item.appid}</td>
                <td>{item.file}</td>
                <td className="mono">{item.replaces.join(", ") || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
