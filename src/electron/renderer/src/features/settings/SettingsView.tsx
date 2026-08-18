import { Button } from "../../components/Button";
import { ConfirmPopover } from "../../components/ConfirmPopover";
import { DangerZone } from "../../components/DangerZone";
import { Field } from "../../components/Field";
import { ScrollArea } from "../../components/ScrollArea";
import { SelectMenu } from "../../components/SelectMenu";
import { SettingsGroup } from "../../components/SettingsGroup";
import { SwitchField } from "../../components/SwitchField";
import { TextInput } from "../../components/TextInput";
import type { AccountInfo, AppSettings } from "../../types";
import "./SettingsView.scss";

export function SettingsView({
  settings,
  steamHint,
  steamOk,
  accounts,
  busy,
  onPatch,
  onDetect,
  onBrowseSteam,
  onClearSteam,
  onBrowseCovers,
}: {
  settings: AppSettings;
  steamHint: string;
  steamOk: boolean;
  accounts: AccountInfo[];
  busy: boolean;
  onPatch: (partial: Partial<AppSettings>) => void;
  onDetect: () => void;
  onBrowseSteam: () => void;
  onClearSteam: () => void;
  onBrowseCovers: () => void;
}) {
  const accountOptions =
    accounts.length === 0
      ? [{ value: "", label: "No accounts found" }]
      : accounts.map((a) => ({
          value: a.id,
          label: a.label ? `${a.label} — ${a.id}` : a.id,
        }));

  return (
    <ScrollArea className="settings-view">
      <SettingsGroup title="Steam">
        <Field label="Steam folder" htmlFor="steamPath">
          <div className="input-row">
            <TextInput
              id="steamPath"
              value={settings.steamPath}
              placeholder="Auto-detected"
              disabled={busy}
              onValueChange={(steamPath) => onPatch({ steamPath })}
              onBlur={onDetect}
            />
            <Button disabled={busy} onClick={onBrowseSteam}>
              Browse…
            </Button>
            <Button disabled={busy} onClick={onClearSteam}>
              Auto
            </Button>
          </div>
          <p className={steamOk ? "hint" : "hint bad"}>{steamHint}</p>
        </Field>
        <Field label="Steam account" htmlFor="account">
          <SelectMenu
            ariaLabel="Steam account"
            value={settings.account}
            options={accountOptions}
            disabled={busy || settings.allAccounts || accounts.length === 0}
            onValueChange={(account) => onPatch({ account })}
          />
        </Field>
        <SwitchField
          id="allAccounts"
          label="Apply to every account found"
          checked={settings.allAccounts}
          onChange={(allAccounts) => onPatch({ allAccounts })}
        />
      </SettingsGroup>

      <SettingsGroup title="Covers">
        <Field label="Only this game (optional)" htmlFor="game">
          <TextInput
            id="game"
            inputMode="numeric"
            placeholder="appid, e.g. 620"
            value={settings.game}
            disabled={busy}
            onValueChange={(game) => onPatch({ game })}
          />
          <p className="hint">Leave empty to process the whole library.</p>
        </Field>
        <Field label="Wide-background folder (optional)" htmlFor="coversDir">
          <div className="input-row">
            <TextInput
              id="coversDir"
              value={settings.coversDir}
              placeholder="Use Steam's own hero art"
              disabled={busy}
              onValueChange={(coversDir) => onPatch({ coversDir })}
            />
            <Button disabled={busy} onClick={onBrowseCovers}>
              Browse…
            </Button>
            <Button disabled={busy} onClick={() => onPatch({ coversDir: "" })}>
              Clear
            </Button>
          </div>
          <p className="hint">
            Your own images. The game's appid must appear in each filename, e.g.
            portal2-1222140.jpg. These override Steam's hero art.
          </p>
        </Field>
        <SwitchField
          id="skipExisting"
          label="Skip games that already have a wide cover"
          checked={settings.skipExisting}
          onChange={(skipExisting) => onPatch({ skipExisting })}
        />
      </SettingsGroup>

      <SettingsGroup title="Startup">
        <SwitchField
          id="launchAtLogin"
          label="Start automatically when you sign in to this PC"
          checked={settings.launchAtLogin}
          onChange={(launchAtLogin) => onPatch({ launchAtLogin })}
        />
        <p className="hint">
          Registers the installed app as a login item on Windows and macOS. Has no effect while
          running from source (`npm start`).
        </p>
        <DangerZone description="Writes wide covers for your library as soon as the app opens — no Preview, no extra click. Existing covers are backed up first. Combined with “Start automatically” this runs at every sign-in.">
          {settings.applyOnStartup ? (
            <SwitchField
              id="applyOnStartup"
              label="Apply covers automatically on startup"
              checked={settings.applyOnStartup}
              onChange={(applyOnStartup) => onPatch({ applyOnStartup })}
            />
          ) : (
            <ConfirmPopover
              trigger="Enable auto-apply on startup"
              triggerVariant="danger"
              disabled={busy}
              title="Apply covers every time the app starts?"
              description="This writes files without asking. Existing wide covers are backed up, but you will not get a preview first."
              confirmLabel="Enable"
              confirmVariant="danger"
              align="start"
              onConfirm={() => onPatch({ applyOnStartup: true })}
            />
          )}
        </DangerZone>
      </SettingsGroup>
    </ScrollArea>
  );
}
