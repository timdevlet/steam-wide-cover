// ui/renderer.js — all of the single-page behaviour. Talks to Node only through
// the `api` bridge exposed by electron/preload.cjs.

const $ = (id) => document.getElementById(id);

const el = {
  main: document.querySelector("main"),
  settingsSlot: $("settingsSlot"),
  settings: $("settings"),
  runbar: $("runbar"),
  version: $("version"),
  steamPath: $("steamPath"),
  steamHint: $("steamHint"),
  browseSteam: $("browseSteam"),
  clearSteam: $("clearSteam"),
  redetect: $("redetect"),
  account: $("account"),
  allAccounts: $("allAccounts"),
  game: $("game"),
  coversDir: $("coversDir"),
  browseCovers: $("browseCovers"),
  clearCovers: $("clearCovers"),
  skipExisting: $("skipExisting"),
  modeDry: $("modeDry"),
  modeApply: $("modeApply"),
  run: $("run"),
  cancel: $("cancel"),
  tabPlan: $("tabPlan"),
  tabLog: $("tabLog"),
  planPane: $("planPane"),
  logPane: $("logPane"),
  planEmpty: $("planEmpty"),
  tableWrap: $("tableWrap"),
  planBody: $("planBody"),
  log: $("log"),
  summary: $("summary"),
  progress: $("progress"),
  progressBar: $("progressBar"),
  backup: $("backup"),
  restore: $("restore"),
  status: $("status"),
  openGrid: $("openGrid"),
};

const SETTINGS_KEY = "steam-widecover-settings";

const state = {
  steamRoot: null,
  accounts: [],
  apply: false,
  busy: false,
  cancelled: false,
  restoreArmed: null, // backup name awaiting a confirming second click
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function setStatus(text, kind = "") {
  el.status.textContent = text;
  el.status.className = kind;
}

function appendLog(message, level = "info") {
  const span = document.createElement("span");
  if (level !== "info" && level !== "item") span.className = level;
  span.textContent = message + "\n";
  el.log.appendChild(span);
  el.logPane.scrollTop = el.logPane.scrollHeight;
}

function clearLog() {
  el.log.textContent = "";
}

function showTab(which) {
  const plan = which === "plan";
  el.tabPlan.classList.toggle("active", plan);
  el.tabLog.classList.toggle("active", !plan);
  el.planPane.hidden = !plan;
  el.logPane.hidden = plan;
}

// ---------------------------------------------------------------------------
// Smart scroll: first hide Settings until Preview/Apply is at the top, then
// scroll the visible Plan/Log pane so the table can use ~90% of the window.
// ---------------------------------------------------------------------------

const MAIN_GAP = 12;

const smartScroll = {
  collapse: 0,
  cardH: 0,
};

function visiblePane() {
  return el.planPane.hidden ? el.logPane : el.planPane;
}

function settingsCardHeight() {
  if (smartScroll.collapse <= 0 || !smartScroll.cardH) {
    smartScroll.cardH = el.settings.offsetHeight;
  }
  return smartScroll.cardH;
}

function maxCollapse() {
  return settingsCardHeight() + MAIN_GAP;
}

function applySmartScroll() {
  const cardH = settingsCardHeight();
  const max = cardH + MAIN_GAP;
  smartScroll.collapse = Math.min(Math.max(0, smartScroll.collapse), max);
  const hideCard = Math.min(smartScroll.collapse, cardH);
  const hideGap = Math.max(0, smartScroll.collapse - cardH);

  if (smartScroll.collapse <= 0) {
    el.settingsSlot.style.height = "";
    el.settings.style.transform = "";
    el.runbar.style.marginTop = "";
    el.runbar.classList.remove("pinned");
    return;
  }

  el.settingsSlot.style.height = `${cardH - hideCard}px`;
  el.settings.style.transform = hideCard ? `translateY(${-hideCard}px)` : "";
  el.runbar.style.marginTop = `${MAIN_GAP - hideGap}px`;
  el.runbar.classList.toggle("pinned", hideGap >= MAIN_GAP);
}

function remeasureSettings() {
  const saved = smartScroll.collapse;
  el.settingsSlot.style.height = "";
  el.settings.style.transform = "";
  smartScroll.collapse = 0;
  smartScroll.cardH = el.settings.offsetHeight;
  smartScroll.collapse = Math.min(saved, smartScroll.cardH + MAIN_GAP);
  applySmartScroll();
}

function wheelDeltaY(e) {
  if (e.deltaMode === 1) return e.deltaY * 16;
  if (e.deltaMode === 2) return e.deltaY * el.main.clientHeight;
  return e.deltaY;
}

function onSmartWheel(e) {
  if (e.ctrlKey || e.altKey) return;
  if (e.target.closest("select")) return;

  const delta = wheelDeltaY(e);
  if (!delta) return;

  const pane = visiblePane();
  const max = maxCollapse();
  const onPane = pane.contains(e.target);

  if (delta > 0) {
    if (smartScroll.collapse < max) {
      e.preventDefault();
      const next = Math.min(max, smartScroll.collapse + delta);
      const leftover = delta - (next - smartScroll.collapse);
      smartScroll.collapse = next;
      applySmartScroll();
      if (leftover > 0) pane.scrollTop += leftover;
    } else if (!onPane) {
      e.preventDefault();
      pane.scrollTop += delta;
    }
    return;
  }

  if (pane.scrollTop > 0) {
    if (!onPane) {
      e.preventDefault();
      pane.scrollTop += delta;
    }
    return;
  }

  if (smartScroll.collapse > 0) {
    e.preventDefault();
    smartScroll.collapse = Math.max(0, smartScroll.collapse + delta);
    applySmartScroll();
  }
}

function baseName(p) {
  return p ? p.split(/[\\/]/).pop() : "";
}

// ---------------------------------------------------------------------------
// Settings persistence
// ---------------------------------------------------------------------------

function saveSettings() {
  const data = {
    steamPath: el.steamPath.value.trim(),
    account: el.account.value,
    allAccounts: el.allAccounts.checked,
    game: el.game.value.trim(),
    coversDir: el.coversDir.value.trim(),
    skipExisting: el.skipExisting.checked,
    apply: state.apply,
  };
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(data)); } catch { /* not fatal */ }
}

function loadSettings() {
  let data;
  try { data = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"); } catch { return {}; }
  el.steamPath.value = data.steamPath || "";
  el.allAccounts.checked = !!data.allAccounts;
  el.game.value = data.game || "";
  el.coversDir.value = data.coversDir || "";
  el.skipExisting.checked = !!data.skipExisting;
  setMode(!!data.apply);
  return data;
}

// ---------------------------------------------------------------------------
// Mode toggle
// ---------------------------------------------------------------------------

function setMode(apply) {
  state.apply = apply;
  el.modeDry.classList.toggle("active", !apply);
  el.modeApply.classList.toggle("active", apply);
  el.modeDry.setAttribute("aria-checked", String(!apply));
  el.modeApply.setAttribute("aria-checked", String(apply));
  el.run.textContent = apply ? "Apply covers" : "Run preview";
  saveSettings();
}

// ---------------------------------------------------------------------------
// Steam detection
// ---------------------------------------------------------------------------

async function detect(preferredAccount) {
  const override = el.steamPath.value.trim();
  setStatus("Looking for Steam…", "busy");
  const res = await window.api.detectSteam(override || null);

  if (!res.ok) {
    state.steamRoot = null;
    state.accounts = [];
    el.steamHint.textContent = res.error;
    el.steamHint.className = "hint bad";
    el.account.innerHTML = "";
    el.run.disabled = true;
    el.openGrid.hidden = true;
    refreshBackups();
    setStatus("Steam not found", "bad");
    return;
  }

  state.steamRoot = res.steamRoot;
  state.accounts = res.accounts;
  el.steamHint.textContent = res.autoDetected ? `Auto-detected: ${res.steamRoot}` : res.steamRoot;
  el.steamHint.className = "hint good";
  el.run.disabled = false;

  el.account.innerHTML = "";
  for (const acc of res.accounts) {
    const opt = document.createElement("option");
    opt.value = acc.id;
    opt.textContent = acc.label ? `${acc.label} — ${acc.id}` : acc.id;
    el.account.appendChild(opt);
  }
  if (res.accounts.length === 0) {
    const opt = document.createElement("option");
    opt.textContent = "No accounts found";
    el.account.appendChild(opt);
    el.account.disabled = true;
    el.run.disabled = true;
  } else {
    el.account.disabled = el.allAccounts.checked;
    const wanted = res.accounts.some((a) => a.id === preferredAccount) ? preferredAccount : res.accounts[0].id;
    el.account.value = wanted;
  }

  syncAccountControls();
  refreshBackups();
  setStatus(
    res.accounts.length === 1
      ? "Ready"
      : `Ready — ${res.accounts.length} accounts found`,
    "",
  );
}

function syncAccountControls() {
  el.account.disabled = el.allAccounts.checked || state.accounts.length === 0;
  el.openGrid.hidden = !currentAccount();
}

function currentAccount() {
  return state.accounts.find((a) => a.id === el.account.value) || null;
}

// ---------------------------------------------------------------------------
// Backups / restore
// ---------------------------------------------------------------------------

function disarmRestore() {
  state.restoreArmed = null;
  el.restore.textContent = "Restore";
  el.restore.classList.remove("danger");
}

function refreshBackups() {
  disarmRestore();
  el.backup.innerHTML = "";
  const acc = currentAccount();
  const backups = acc ? acc.backups : [];

  if (backups.length === 0) {
    const opt = document.createElement("option");
    opt.textContent = "No backups to restore";
    el.backup.appendChild(opt);
    el.backup.disabled = true;
    el.restore.disabled = true;
    return;
  }

  for (const b of backups) {
    const opt = document.createElement("option");
    opt.value = b.name;
    // _widecover_backup_20260529-124825 -> "2026-05-29 12:48:25"
    opt.textContent = `${prettyBackup(b.name)} · ${b.fileCount} file(s)`;
    el.backup.appendChild(opt);
  }
  el.backup.disabled = state.busy;
  el.restore.disabled = state.busy;
}

function prettyBackup(name) {
  const m = name.match(/(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}` : name;
}

async function onRestore() {
  const acc = currentAccount();
  const name = el.backup.value;
  if (!acc || !name) return;

  const apply = state.restoreArmed === name;
  setBusy(true);
  setStatus(apply ? "Restoring…" : "Previewing restore…", "busy");

  const res = await window.api.restoreBackup({
    steamRoot: state.steamRoot,
    accountId: acc.id,
    name,
    apply,
  });
  setBusy(false);

  if (!res.ok) {
    disarmRestore();
    setStatus(res.error, "bad");
    appendLog(`Restore failed: ${res.error}`, "error");
    return;
  }

  renderRestore(res.result, name, apply);

  if (apply) {
    disarmRestore();
    setStatus(`Restored ${res.result.restored} file(s). Restart Steam to see them.`, "good");
    await detect(acc.id);
  } else {
    state.restoreArmed = name;
    el.restore.textContent = "Confirm restore";
    el.restore.classList.add("danger");
    setStatus(`${res.result.items.length} file(s) would be restored — press Confirm restore to proceed.`, "busy");
  }
}

function renderRestore(result, name, applied) {
  el.summary.hidden = false;
  el.summary.innerHTML = "";
  addChip(applied ? "restored" : "would restore", result.restored || result.items.length, "over");
  if (result.removed) addChip("replaced covers removed", result.removed, "skip");
  if (result.errors.length) addChip("failed", result.errors.length, "bad");

  el.planBody.innerHTML = "";
  addGroupRow(`${applied ? "Restored" : "Restore preview"} — ${prettyBackup(name)}`);
  for (const item of result.items) {
    addRow({
      action: applied ? "write" : "overwrite",
      actionText: applied ? "restored" : "restore",
      appid: item.appid,
      name: "—",
      source: item.file,
      dest: item.replaces.length ? `replaces ${item.replaces.join(", ")}` : "—",
    });
  }
  el.planEmpty.hidden = true;
  el.tableWrap.hidden = false;
  showTab("plan");

  clearLog();
  appendLog(`${applied ? "Restored" : "Preview of"} ${name}`, applied ? "success" : "info");
  for (const e of result.errors) appendLog(`FAILED  ${e}`, "error");
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

const INPUTS = () => [
  el.steamPath, el.browseSteam, el.clearSteam, el.redetect, el.account, el.allAccounts,
  el.game, el.coversDir, el.browseCovers, el.clearCovers, el.skipExisting,
  el.modeDry, el.modeApply, el.backup, el.restore,
];

function setBusy(busy) {
  state.busy = busy;
  for (const node of INPUTS()) node.disabled = busy;
  if (!busy) {
    syncAccountControls();
    el.backup.disabled = el.backup.options.length === 0 || !el.backup.value;
    el.restore.disabled = el.backup.disabled;
  }
  el.run.hidden = busy;
  el.cancel.hidden = !busy;
  el.run.disabled = busy || !state.steamRoot;
}

async function onRun() {
  if (state.busy) return;
  disarmRestore();
  saveSettings();
  state.cancelled = false;

  const opts = {
    apply: state.apply,
    steam: el.steamPath.value.trim() || null,
    account: el.allAccounts.checked ? null : (el.account.value || null),
    allAccounts: el.allAccounts.checked,
    game: el.game.value.trim() || null,
    skipExisting: el.skipExisting.checked,
    coversDir: el.coversDir.value.trim() || null,
  };

  clearLog();
  el.summary.hidden = true;
  el.summary.innerHTML = "";
  el.planBody.innerHTML = "";
  el.tableWrap.hidden = true;
  el.planEmpty.hidden = false;
  el.planEmpty.textContent = "Scanning your library…";
  el.progress.hidden = !state.apply;
  el.progressBar.style.width = "0%";
  showTab("log");
  setBusy(true);
  setStatus(state.apply ? "Applying…" : "Scanning your library…", "busy");

  const res = await window.api.run(opts);
  // Killing the worker rejects the run, but the Cancel handler already reported it.
  if (state.cancelled) return;
  setBusy(false);
  el.progress.hidden = true;

  if (!res.ok) {
    setStatus(res.error.split("\n")[0], "bad");
    appendLog(res.error, "error");
    el.planEmpty.textContent = "Nothing to show — see the Log tab.";
    return;
  }

  renderResult(res.result, opts.apply);
  if (opts.apply) await detect(el.account.value);
}

function renderResult(result, applied) {
  const totals = { write: 0, overwrite: 0, skipped: 0, failed: result.errors.length };
  el.planBody.innerHTML = "";

  for (const plan of result.plans) {
    if (result.plans.length > 1) addGroupRow(`Account ${plan.accountId}`);
    const failed = new Set((plan.result?.errors || []).map((e) => e.appid));

    for (const item of plan.items) {
      if (item.action === "write") totals.write++;
      else if (item.action === "overwrite") totals.overwrite++;
      else totals.skipped++;

      const isFail = failed.has(item.appid);
      addRow({
        action: isFail ? "fail" : item.action,
        actionText: isFail ? "failed" : item.action,
        appid: item.appid,
        name: item.name || "(unknown)",
        source: item.src.kind === "folder-cover" ? baseName(item.src.file) : item.src.kind,
        dest: baseName(item.dest),
      });
    }
  }

  el.summary.hidden = false;
  el.summary.innerHTML = "";
  addChip(applied ? "written" : "new", totals.write, "new");
  addChip(applied ? "replaced" : "to overwrite", totals.overwrite, "over");
  addChip("skipped", totals.skipped, "skip");
  if (totals.failed) addChip("failed", totals.failed, "bad");

  const any = totals.write + totals.overwrite + totals.skipped > 0;
  el.tableWrap.hidden = !any;
  el.planEmpty.hidden = any;
  el.planEmpty.textContent = "No games with a background image were found.";
  showTab("plan");

  if (totals.failed) {
    setStatus(`Finished with ${totals.failed} failure(s) — see the Log tab.`, "bad");
  } else if (applied) {
    setStatus(`Done. Wrote ${result.totals.written} wide cover(s). Fully restart Steam to see them.`, "good");
  } else {
    setStatus(`Preview: ${totals.write} new, ${totals.overwrite} to overwrite, ${totals.skipped} skipped.`, "");
  }
}

function addChip(label, value, kind) {
  const chip = document.createElement("span");
  chip.className = `chip ${kind}`;
  const b = document.createElement("b");
  b.textContent = String(value);
  chip.append(b, document.createTextNode(label));
  el.summary.appendChild(chip);
}

function addGroupRow(text) {
  const tr = document.createElement("tr");
  tr.className = "group";
  const td = document.createElement("td");
  td.colSpan = 5;
  td.textContent = text;
  tr.appendChild(td);
  el.planBody.appendChild(tr);
}

function addRow({ action, actionText, appid, name, source, dest }) {
  const tr = document.createElement("tr");

  const actTd = document.createElement("td");
  const badge = document.createElement("span");
  badge.className = `act ${action.startsWith("skip") ? "skip" : action}`;
  badge.textContent = actionText;
  actTd.appendChild(badge);

  const cells = [
    actTd,
    cell(appid, "mono"),
    cell(name, "name"),
    cell(source),
    cell(dest, "mono"),
  ];
  for (const c of cells) tr.appendChild(c);
  el.planBody.appendChild(tr);
}

function cell(text, className = "") {
  const td = document.createElement("td");
  td.textContent = text;
  if (className) td.className = className;
  td.title = text;
  return td;
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

window.api.onRunEvent((msg) => {
  if (msg.type === "log") appendLog(msg.message, msg.level);
  else if (msg.type === "progress" && msg.total) {
    el.progressBar.style.width = `${Math.round((msg.done / msg.total) * 100)}%`;
    setStatus(`Applying… ${msg.done}/${msg.total}`, "busy");
  }
});

el.modeDry.addEventListener("click", () => setMode(false));
el.modeApply.addEventListener("click", () => setMode(true));
el.run.addEventListener("click", onRun);

el.cancel.addEventListener("click", async () => {
  state.cancelled = true;
  await window.api.cancel();
  setBusy(false);
  el.progress.hidden = true;
  appendLog("\nCancelled.", "warn");
  setStatus("Cancelled", "bad");
});

el.redetect.addEventListener("click", () => detect(el.account.value));

el.browseSteam.addEventListener("click", async () => {
  const res = await window.api.pickFolder({ title: "Choose your Steam folder", defaultPath: state.steamRoot });
  if (res.ok && res.path) {
    el.steamPath.value = res.path;
    saveSettings();
    await detect();
  }
});

el.clearSteam.addEventListener("click", async () => {
  el.steamPath.value = "";
  saveSettings();
  await detect(el.account.value);
});

el.steamPath.addEventListener("change", () => { saveSettings(); detect(); });

el.browseCovers.addEventListener("click", async () => {
  const res = await window.api.pickFolder({
    title: "Choose a folder of wide backgrounds",
    defaultPath: el.coversDir.value || undefined,
  });
  if (res.ok && res.path) {
    el.coversDir.value = res.path;
    saveSettings();
  }
});

el.clearCovers.addEventListener("click", () => { el.coversDir.value = ""; saveSettings(); });

el.allAccounts.addEventListener("change", () => { syncAccountControls(); refreshBackups(); saveSettings(); });
el.account.addEventListener("change", () => { syncAccountControls(); refreshBackups(); saveSettings(); });
el.backup.addEventListener("change", disarmRestore);
el.restore.addEventListener("click", onRestore);

el.game.addEventListener("change", saveSettings);
el.coversDir.addEventListener("change", saveSettings);
el.skipExisting.addEventListener("change", saveSettings);

el.tabPlan.addEventListener("click", () => showTab("plan"));
el.tabLog.addEventListener("click", () => showTab("log"));

el.main.addEventListener("wheel", onSmartWheel, { passive: false, capture: true });
window.addEventListener("resize", remeasureSettings);

el.openGrid.addEventListener("click", () => {
  const acc = currentAccount();
  if (acc) window.api.reveal(acc.gridDir);
});

// Enter anywhere in the form starts a run rather than doing nothing.
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !state.busy && e.target.tagName !== "BUTTON" && e.target.id !== "steamPath") onRun();
});

(async function init() {
  const info = await window.api.info();
  if (info.ok) {
    document.body.classList.add(`platform-${info.platform}`);
    el.version.textContent = `v${info.version}`;
  }
  const saved = loadSettings();
  await detect(saved.account);
})();
