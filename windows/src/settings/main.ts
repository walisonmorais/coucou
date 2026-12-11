// The Coucou window (settings.html): Flow dictation, the Notetaker and, under
// Notch, every setting of the island — the place where anything that writes to
// disk is confirmed. The window's frame and the Flow pages live in ../hub; the
// island's settings are drawn here, one Notch page at a time.

import "./settings.css";
import { Bridge, onEvent, type HookPreview, type HookStatus, type ShortcutsReport, type SubscriptionStatus } from "../core/bridge";
import { CUSTOM_SERVER_KEY, providerDef, urlExposure } from "../core/providers";
import {
  ISLAND_SHORTCUTS, SHORTCUTS, SHORTCUT_TEXT, activeKeys, displayKeys, duplicates, effective,
  recordPress, type Binding,
} from "../core/shortcuts";
import { DEFAULT_SETTINGS, type Settings } from "../core/state";
import { closedIsland } from "../core/closed";
import { islandMove, islandStyle } from "../island/floating";
import type { UpdateStatus } from "../core/update";
import { SOUND_NAMES } from "../core/sound";
import {
  MAX_DECLARED, PILL_CATEGORIES, availablePills, chooseMainPill, isComingSoon, mainPillChoices,
  sanitizeDeclared, toggleDeclared, type PillDefinition,
} from "../core/pills";
import { h, clear } from "../views/dom";
import { drawWardrobeIcon } from "../mochi/skin-outfits";
import { loadUserSkins } from "../mochi/skin-loader";
import { isSkinSelection, onSkinsChange, skinLabel, skinSelections } from "../mochi/skins";
import {
  OUTFIT_KEYS, OUTFIT_SELECTIONS, WARDROBE_STRINGS, parseOutfit, seasonalOutfit, wardrobeHeader,
  type OutfitSelection,
} from "../mochi/wardrobe";
import { startHub, type PageId } from "../hub/shell";
import { FLOW_PAGE_RENDERERS } from "../hub/pages";
import { anchor, button as hubButton, card, divider, label, row } from "../hub/ui";
import { marketsSection } from "./markets";
import { portfolioSection } from "./portfolio";
import { claudeModelControl } from "./claude-models";
import { agentsSection } from "./agents";
import { phoneSection } from "./phone";
import { whatsappSection } from "./whatsapp";
import { WHATSAPP_ID } from "../core/whatsapp";
import { updateRows, updatesListener } from "./updates";
import { colorDot } from "./colors";
import { renderDiff, statusDot } from "./parts";
import {
  LANGUAGES, N_, isRtl, onLanguageChange, resolveLanguage, setLanguage, systemLanguages, t, tn,
} from "../i18n/i18n";

/** Where secrets.rs keeps the keys on this OS. */
const KEY_STORE = navigator.userAgent.includes("Windows")
  ? "Windows Credential Manager"
  : "Secret Service (GNOME Keyring, KWallet)";

let settings: Settings = { ...DEFAULT_SETTINGS };
let version = "";

const windowRoot = document.getElementById("hub")!;
/** Where the Notch page being shown draws its sections. */
let root: HTMLElement = windowRoot;
let hub: { redraw(): void; syncModules(next: { flowEnabled?: boolean; notchEnabled?: boolean; mailEnabled?: boolean }): void; current(): PageId } | null = null;

async function save() {
  await Bridge.saveSettings(settings);
}

/** A colour was picked for a pill's Mochi (see ./colors.ts): the island follows. */
function pickColor(next: Record<string, string>) {
  settings.pillColors = next;
  void save();
}

// ── Reusable bits ─────────────────────────────────────────────────────────────

function toggle(on: boolean, onChange: (v: boolean) => void): HTMLElement {
  const el = h("button", { class: on ? "switch on" : "switch", "aria-pressed": on });
  el.addEventListener("click", () => {
    const next = !el.classList.contains("on");
    el.classList.toggle("on", next);
    onChange(next);
  });
  return el;
}

/** Shows a switch made by toggle() as on or off, without calling its onChange. */
function setSwitch(el: HTMLElement, on: boolean) {
  el.classList.toggle("on", on);
  el.setAttribute("aria-pressed", String(on));
}

// ── Changes to Claude Code's settings.json ────────────────────────────────────

/** One kind of change to ~/.claude/settings.json, with the words that go with it. */
interface Change {
  preview: (install: boolean) => Promise<HookPreview | null>;
  apply: (install: boolean, fingerprint: string) => Promise<string | null>;
  installText: string;
  removeText: string;
  installButton: string;
  removeButton: string;
  /** The note once written; `backup` is "" when there was no file to back up. */
  done: (backup: string) => string;
}

const HOOKS_CHANGE: Change = {
  preview: Bridge.hooksPreview,
  apply: Bridge.hooksApply,
  get installText() { return t("This is exactly what will change in your settings.json. Your own hooks are left untouched."); },
  get removeText() { return t("This removes Coucou's entries only. Your own hooks are left untouched."); },
  get installButton() { return t("Back up and write"); },
  get removeButton() { return t("Back up and remove"); },
  done: (backup) => backup
    ? t("Done. Previous settings saved as {backup}. Open a new Claude Code session to pick the hooks up.", { backup })
    : t("Done. Open a new Claude Code session to pick the hooks up."),
};

const STATUS_LINE_CHANGE: Change = {
  preview: Bridge.statusLinePreview,
  apply: Bridge.statusLineApply,
  get installText() { return t("This is exactly what will change: only the status line. If you already have one it keeps working, Coucou's relay runs it for you."); },
  get removeText() { return t("This puts your previous status line back, or removes the entry if there was none."); },
  get installButton() { return t("Back up and write"); },
  get removeButton() { return t("Back up and remove"); },
  done: (backup) => backup
    ? t("Done. Previous settings saved as {backup}. The numbers appear after the next reply of a Claude Code session.", { backup })
    : t("Done. The numbers appear after the next reply of a Claude Code session."),
};

/**
 * Shows the diff of a change in `body` and writes it only after an explicit
 * click, and only if settings.json still matches the diff that was shown.
 * `back` redraws the section; `applied` runs a moment after a successful write.
 */
async function reviewChange(
  body: HTMLElement,
  change: Change,
  install: boolean,
  back: () => void,
  applied: () => void,
) {
  let preview;
  try {
    preview = await change.preview(install);
  } catch (err) {
    // An unreadable or invalid settings.json stops here rather than being
    // treated as empty and written over.
    clear(body);
    body.append(
      h("div", { class: "notice err", text: String(err).replace(/^Error:\s*/, "") }),
      h("div", { class: "row" }, h("button", { text: t("Back"), onclick: back })),
    );
    return;
  }
  if (!preview) return;
  clear(body);
  body.append(
    h("div", { class: "hint", text: install ? change.installText : change.removeText }),
    renderDiff(preview.diff),
    h("div", { class: "row" },
      h("span", {
        class: "path",
        text: preview.backup
          ? t("Backup → {path}", { path: preview.backup })
          : t("No settings.json yet — nothing to back up."),
      }),
    ),
  );
  const confirm = h("button", {
    class: install ? "primary" : "danger",
    text: install ? change.installButton : change.removeButton,
  });
  confirm.addEventListener("click", async () => {
    confirm.disabled = true;
    try {
      const backup = await change.apply(install, preview.fingerprint);
      clear(body);
      body.append(h("div", { class: "notice ok", text: change.done(backup ?? "") }));
      window.setTimeout(applied, 2600);
    } catch (err) {
      confirm.disabled = false;
      body.append(h("div", { class: "notice err", text: t("Could not write: {error}", { error: String(err) }) }));
    }
  });
  body.append(h("div", { class: "row" }, confirm, h("button", { text: t("Cancel"), onclick: back })));
}

// ── Claude Code section ───────────────────────────────────────────────────────

function claudeSection(status: HookStatus): HTMLElement[] {
  const container = h("div", { style: "display:flex;flex-direction:column;gap:18px" });

  const redraw = () => {
    clear(container);
    draw();
  };
  const rebuild = async () => {
    const fresh = await Bridge.hooksStatus();
    if (fresh) Object.assign(status, fresh);
    redraw();
  };

  function draw() {
    const actions = h("div", { style: "display:flex;align-items:center;gap:8px" });
    const install = h("button", {
      class: "primary",
      text: status.installed ? t("Reinstall hooks…") : t("Install hooks…"),
      onclick: () => void reviewChange(container, HOOKS_CHANGE, true, redraw, () => void rebuild()),
    });
    // Writing hook commands that point at a relay which isn't there would give
    // every Claude Code session a broken hook and nothing to show for it.
    if (!status.hookReady) {
      install.disabled = true;
      install.title = t("The relay isn't installed yet.");
    }
    actions.append(install);
    if (status.installed) {
      actions.append(h("button", {
        class: "danger",
        text: t("Uninstall hooks…"),
        onclick: () => void reviewChange(container, HOOKS_CHANGE, false, redraw, () => void rebuild()),
      }));
    }

    const titleEl = h("div", { style: "display:flex;align-items:center;gap:8px" },
      statusDot(status.installed),
      h("span", { text: "Claude Code" }),
    );
    const introText = status.installed
      ? t("Coucou is hooked into your Claude Code sessions. Tool calls, questions and permission requests show up in the island, and you can answer them there.")
      : t("Install the hooks to see your Claude Code sessions in the island and approve permissions without leaving what you are doing.");

    const claudeCard = anchor("agents.claude", card(
      row(titleEl, introText, actions),
      divider(),
      row("settings.json", status.settingsPath),
      divider(),
      row(t("Relay"), status.hookPath, statusDot(status.hookReady)),
      ...(!status.hookReady ? [
        divider(),
        h("div", {
          class: "notice warn",
          text: t("coucou-hook.exe is not in place yet. Restart Coucou; if it still fails, build it with `cargo build -p coucou-hook`."),
        }),
      ] : []),
      ...(status.relayError ? [
        divider(),
        h("div", {
          class: "notice warn",
          text: t("The hook relay could not start ({error}). Hooks will not reach Coucou.", { error: status.relayError }),
        }),
      ] : []),
    ));

    container.append(label("Claude Code"), claudeCard);
  }

  draw();
  void onEvent<string | null>("pipe-error", (err) => {
    if (!container.isConnected) return;
    status.relayError = err ?? null;
    redraw();
  });
  return [container];
}

// ── Plan usage section ────────────────────────────────────────────────────────

/**
 * The 5-hour and weekly limits in the island's header. They come from Claude
 * Code's status line, so the relay has to be the status line first: turning the
 * switch on without it starts the install, and the switch only stays on once
 * that has been confirmed. A status line the user had keeps working.
 */
const PLAN_SETTINGS_TEXT = {
  get claude() { return t("Shows your Claude plan usage (5-hour and weekly limits) in the island's header. Coucou adds a status line relay in ~/.claude/settings.json. If you already have a status line, it keeps working as before. Pro and Max plans only."); },
  get claudeCli() { return t("The numbers come from the Claude Code command-line tool. The Claude desktop app does not report them, so the gauge stays empty if you only use the desktop app."); },
  get showClaude() { return t("Show in notch"); },
  get showClaudeCompact() { return t("Show in compact island"); },
  get codex() { return t("Shows your Codex plan usage (weekly limit and free resets left) in the island's header. Coucou asks the Codex CLI (codex app-server) when the pill shows; nothing is installed. Codex must be signed in with ChatGPT."); },
  get showCodex() { return t("Show Codex plan in the notch"); },
  get kimi() { return t("Shows your Kimi Code plan usage in the island's header. Coucou asks Kimi Code's local server API when the pill shows; nothing is installed and no credentials are read. Kimi Code must be signed in."); },
  get showKimi() { return t("Show Kimi Code plan in the notch"); },
};

function planSection(status: HookStatus): HTMLElement[] {
  const container = h("div", { style: "display:flex;flex-direction:column;gap:18px" });

  const redraw = () => {
    clear(container);
    draw();
  };
  const rebuild = async () => {
    const fresh = await Bridge.hooksStatus();
    if (fresh) Object.assign(status, fresh);
    settings.planRelayInstalled = status.planRelayInstalled;
    // Cancelled or failed: a switch that was waiting for the install falls back.
    if (!status.planRelayInstalled) {
      settings.showPlanInNotch = false;
      settings.showPlanInCompactIsland = false;
    }
    redraw();
  };

  function draw() {
    // The switch shows "on" while the install it asked for is being reviewed.
    const sw = toggle(settings.showPlanInNotch, (on) => {
      if (!on) {
        settings.showPlanInNotch = false;
        void save();
      } else if (status.planRelayInstalled) {
        settings.showPlanInNotch = true;
        void save();
      } else {
        // Turned on before the relay is in: install it first; it stays on once confirmed.
        void reviewChange(container, STATUS_LINE_CHANGE, true, () => void rebuild(), () => {
          settings.planRelayInstalled = true;
          settings.showPlanInNotch = true;
          void save().then(rebuild);
        });
      }
    });
    const swCompact = toggle(settings.showPlanInCompactIsland, (on) => {
      if (!on) {
        settings.showPlanInCompactIsland = false;
        void save();
      } else if (status.planRelayInstalled) {
        settings.showPlanInCompactIsland = true;
        void save();
      } else {
        void reviewChange(container, STATUS_LINE_CHANGE, true, () => void rebuild(), () => {
          settings.planRelayInstalled = true;
          settings.showPlanInCompactIsland = true;
          void save().then(rebuild);
        });
      }
    });
    const swCodex = toggle(settings.showCodexPlanInNotch, (on) => {
      settings.showCodexPlanInNotch = on;
      void save();
    });
    const swKimi = toggle(settings.showKimiPlanInNotch, (on) => {
      settings.showKimiPlanInNotch = on;
      void save();
    });

    const relayActions = h("div", { style: "display:flex;align-items:center;gap:8px" });
    if (status.planRelayInstalled) {
      relayActions.append(
        statusDot(true),
        h("span", { class: "hub-note", text: t("installed") }),
        h("button", {
          class: "danger",
          text: t("Uninstall relay…"),
          onclick: () => void reviewChange(container, STATUS_LINE_CHANGE, false, redraw, () => void rebuild()),
        }),
      );
    } else {
      relayActions.append(
        statusDot(false),
        h("span", { class: "hub-note", text: t("not installed") }),
        h("button", {
          class: "primary",
          text: t("Install relay…"),
          onclick: () => void reviewChange(container, STATUS_LINE_CHANGE, true, redraw, () => void rebuild()),
        }),
      );
    }

    const planCard = anchor("agents.plan", card(
      row(PLAN_SETTINGS_TEXT.showClaude, `${PLAN_SETTINGS_TEXT.claude}\n${PLAN_SETTINGS_TEXT.claudeCli}`, sw),
      divider(),
      row(PLAN_SETTINGS_TEXT.showClaudeCompact, null, swCompact),
      divider(),
      row(t("Relay"), null, relayActions),
      divider(),
      row(PLAN_SETTINGS_TEXT.showCodex, PLAN_SETTINGS_TEXT.codex, swCodex),
      divider(),
      row(PLAN_SETTINGS_TEXT.showKimi, PLAN_SETTINGS_TEXT.kimi, swKimi),
    ));

    container.append(label(t("Plan usage")), planCard);
  }

  draw();
  return [container];
}

// ── Your AI subscriptions ─────────────────────────────────────────────────────

/** The plan people know, by provider. */
const SUBSCRIPTION_NAMES: Record<string, string> = {
  anthropic: "Claude", google: "Google Gemini", openai: "ChatGPT", cursor: "Cursor", copilot: "GitHub Copilot",
};

/**
 * One switch per provider (cli_relay.rs): on, the chat goes through its
 * official terminal tool, signed in with the user's own account; off, through
 * its API key. Says whether the tool is installed and how to sign in.
 */
function subscriptionsSection(): HTMLElement[] {
  const container = h("div", { style: "display:flex;flex-direction:column;gap:18px" });
  const draw = (rows: SubscriptionStatus[]) => {
    clear(container);
    const cardRows: HTMLElement[] = [
      h("div", {
        class: "hub-note",
        text: t("Chat on the plan you already pay for. Coucou asks your AI's official terminal tool, signed in with your own account: it never sees your password or your key."),
      }),
    ];
    for (const rowItem of rows) {
      const p = providerDef(rowItem.provider);
      const sw = toggle(rowItem.on, (on) => {
        void Bridge.subscriptionSet(rowItem.provider, on).then((next) => {
          if (next) draw(next);
        });
      });
      const lines: string[] = [];
      if (rowItem.installed) {
        lines.push(t("{tool} found ✓", { tool: rowItem.tool }));
        lines.push(t("Not signed in yet? Run this once in a terminal: {command}", { command: rowItem.signIn }));
      } else {
        lines.push(t("{tool} not found.", { tool: rowItem.tool }));
      }
      if (!rowItem.subscriptionOnly && !rowItem.on) {
        lines.push(t("Off: the chat uses your API key below."));
      }
      const titleEl = h("div", { style: "display:flex;align-items:center;gap:8px" },
        h("i", { class: "dot", style: `background:${p.accent}` }),
        h("span", { text: SUBSCRIPTION_NAMES[rowItem.provider] ?? p.name }),
      );
      const trailing = h("div", { style: "display:flex;align-items:center;gap:8px" });
      if (!rowItem.installed) {
        trailing.append(h("button", { text: t("Install it"), onclick: () => void Bridge.openUrl(rowItem.installUrl) }));
      }
      trailing.append(sw);
      cardRows.push(divider(), row(titleEl, lines.join("\n"), trailing));
    }
    const subCard = anchor("chat.subscriptions", card(...cardRows));
    container.append(label(t("Your AI subscriptions")), subCard);
  };
  void Bridge.subscriptionStatus().then((rows) => draw(rows ?? []));
  return [container];
}

// ── Claude API section ────────────────────────────────────────────────────────

/** The state line under Claude: the key, else Claude Code (switched on above), else what is missing. */
function apiState(hasKey: boolean, relay: boolean): string {
  if (hasKey) return t("Key saved in the {store}.", { store: KEY_STORE });
  return relay
    ? t("No key: the chat can go through your Claude subscription above.")
    : t("No key yet — the chat needs one.");
}

function apiSection(hasKey: boolean, relay: boolean): HTMLElement[] {
  const dot = statusDot(hasKey || relay);
  const state = h("div", { class: "detail", text: apiState(hasKey, relay) });

  const field = h("input", {
    type: "password",
    placeholder: hasKey ? `••••••••••••  ${t("(stored)")}` : "sk-ant-...",
    style: "width:220px",
    autocomplete: "off",
    spellcheck: "false",
  }) as HTMLInputElement;

  const saveBtn = h("button", { class: "primary", text: t("Save key") });
  const clearBtn = h("button", { class: "danger", text: t("Remove") });
  const feedback = h("div", { class: "hub-note" });

  async function refresh() {
    const present = (await Bridge.secretPresent("anthropic-api-key")) ?? false;
    const ready = (await Bridge.claudeReady()) ?? false;
    dot.style.background = ready ? "#22c55e" : "#f4505e";
    state.textContent = apiState(present, ready && !present);
    field.placeholder = present ? `••••••••••••  ${t("(stored)")}` : "sk-ant-...";
    clearBtn.style.display = present ? "" : "none";
    void model.reload(present);
  }

  saveBtn.addEventListener("click", async () => {
    const value = field.value.trim();
    if (!value) return;
    clear(feedback);
    try {
      await Bridge.secretSet("anthropic-api-key", value);
      field.value = "";
      feedback.textContent = t("Saved. It never touches disk.");
      feedback.style.color = "var(--hub-green)";
      await refresh();
    } catch (err) {
      feedback.textContent = t("Could not save: {error}", { error: String(err) });
      feedback.style.color = "var(--hub-red)";
    }
  });

  clearBtn.addEventListener("click", async () => {
    clear(feedback);
    try {
      await Bridge.secretClear("anthropic-api-key");
      feedback.textContent = t("Key removed.");
      feedback.style.color = "var(--hub-green)";
      await refresh();
    } catch (err) {
      feedback.textContent = t("Could not remove: {error}", { error: String(err) });
      feedback.style.color = "var(--hub-red)";
    }
  });

  const model = claudeModelControl(() => settings.model, async (value) => {
    await Bridge.saveSettings({ ...settings, model: value });
    settings.model = value;
  });
  void model.reload(hasKey);

  clearBtn.style.display = hasKey ? "" : "none";

  const keyRow = row(
    t("API key"),
    state,
    h("div", { style: "display:flex;align-items:center;gap:8px" }, field, saveBtn, clearBtn, dot),
  );

  const modelRow = row(t("Model"), null, model.element);

  const claudeCard = anchor("chat.anthropic", card(
    keyRow,
    divider(),
    modelRow,
    feedback,
  ));

  return [label("Claude"), claudeCard];
}

// ── Active pills section ──────────────────────────────────────────────────────

/**
 * The tools you use (Mac 0.1.1–0.1.2): pick the main workspace tool, which is
 * always on and takes no slot, and declare the agents and chat providers you
 * want as pills. Services are declared in Integrations below, next to their keys.
 */
function activePillsSection(connected: Record<string, boolean>): HTMLElement[] {
  const main = h("select", { class: "hub-select" }) as HTMLSelectElement;
  for (const def of mainPillChoices()) main.append(h("option", { value: def.id, text: def.name }));
  main.addEventListener("change", () => {
    const next = chooseMainPill(settings, main.value);
    if (!next) return;
    settings.mainPill = next.mainPill;
    settings.activeIntegrations = next.activeIntegrations;
    declaredChanged();
  });
  const container = h("div", { style: "display:flex;flex-direction:column;gap:18px" });

  /** Why a pill would show nothing yet, as on the Mac's row. */
  function hint(def: PillDefinition): string | null {
    if (isComingSoon(def.id)) return t("Coming soon");
    if (def.connect.kind === "hooks" && !connected[def.id]) return t("Hooks not installed");
    if (def.connect.kind === "key" && !connected[def.id]) return t("Key not configured");
    if (def.connect.kind === "server" && !settings[def.connect.field]) return t("Not connected");
    return null;
  }

  function pillRow(def: PillDefinition): HTMLElement {
    const isMain = def.id === settings.mainPill;
    const on = settings.activeIntegrations.includes(def.id);
    const full = !isMain && !on && settings.activeIntegrations.length >= MAX_ACTIVE;
    const dot = colorDot(def, "width:10px;height:10px;flex-shrink:0", () => settings.pillColors, pickColor);
    const titleEl = h("div", { style: "display:flex;align-items:center;gap:10px" },
      dot,
      h("span", { text: def.name }),
    );
    if (isMain) {
      return row(titleEl, null, h("span", { class: "hub-note", style: "color:var(--hub-muted);font-weight:500", text: t("Main") }));
    }
    const why = hint(def);
    const sw = h("button", { class: on ? "switch on" : "switch" }) as HTMLButtonElement;
    sw.disabled = full;
    sw.addEventListener("click", () => {
      const next = toggleDeclared(settings, def.id);
      if (!next) return;
      settings.activeIntegrations = next;
      declaredChanged();
    });
    return row(titleEl, why, sw);
  }

  function draw() {
    clear(container);
    const used = settings.activeIntegrations.length;
    const slotsText = t("{used}/{max} slots in use — the main tool doesn't take one.", { used, max: MAX_ACTIVE });
    main.value = settings.mainPill;

    const mainCard = anchor("pills.main", card(
      row(
        t("Main tool"),
        `${t("Choose the tools you use. Coucou only shows what you declare here.")}\n${slotsText}`,
        main,
      ),
    ));
    container.append(label(t("Main tool")), mainCard);

    for (const cat of PILL_CATEGORIES) {
      if (cat.id === "service") continue;
      const pills = availablePills().filter((p) => p.category === cat.id);
      if (pills.length === 0) continue;
      const rows: HTMLElement[] = [];
      pills.forEach((p, idx) => {
        if (idx > 0) rows.push(divider());
        rows.push(pillRow(p));
      });
      container.append(label(t(cat.title)), card(...rows));
    }
  }
  declaredViews.push(draw);
  draw();

  return [container];
}

// ── Chat providers section ────────────────────────────────────────────────────

const CHAT_STRINGS = {
  get providersTitle() { return t("Chat providers"); },
  get providersHint() { return t("Chat with Google AI, OpenAI or OpenRouter instead of Claude: add a key here, then click the model name above the chat box to switch provider and model. Keys stay in the system keychain. These providers get no web search and no tools: they can answer, never act on this computer."); },
  get stored() { return `••••••••  ${t("(stored)")}`; },
  get save() { return t("Save"); },
  get remove() { return t("Remove"); },
  get localTitle() { return t("Local models"); },
  get localHint() { return t("Chat with a model you run yourself: Ollama or LM Studio (leave the address empty for the usual one on this computer), or any server that speaks the OpenAI API, such as vLLM or llama.cpp. Once connected, pick it above the chat box."); },
  get connect() { return t("Connect"); },
  get connecting() { return t("Connecting…"); },
  get disconnect() { return t("Disconnect"); },
  get useInChat() { return t("Use in chat"); },
  get inUse() { return t("In use"); },
  get keyOptional() { return t("API key (optional)"); },
  get localOnly() { return t("Nothing leaves your PC: the server runs on this computer."); },
  get remote() { return t("This address is another machine: what you ask is sent to it."); },
  get remoteHttp() { return t("This address is another machine, over plain http: what you ask travels unencrypted."); },
  get keyOverHttp() { return t("Warning: the key would be sent unencrypted (http://) to another machine. Use https://, or a server on this computer."); },
  get invalid() { return t("Not a valid http:// or https:// address."); },
  noModels: (name: string) => t("No models yet. Download one in {name} first.", { name }),
  models: (n: number) => tn("{count} model", "{count} models", n),
};

interface CloudDef {
  id: "google" | "openai" | "openrouter";
  name: string;
  placeholder: string;
  where: string;
}

const CLOUD: CloudDef[] = [
  { id: "google", name: "Google AI", placeholder: "AIza…", where: "aistudio.google.com" },
  { id: "openai", name: "OpenAI", placeholder: "sk-…", where: "platform.openai.com" },
  { id: "openrouter", name: "OpenRouter", placeholder: "sk-or-…", where: "openrouter.ai/keys" },
];

function chatProvidersSection(
  present: Record<string, boolean>,
  keyChanged: (key: string, on: boolean) => void,
): HTMLElement[] {
  const cardRows: HTMLElement[] = [
    h("div", { class: "hub-note", text: CHAT_STRINGS.providersHint }),
  ];
  for (const def of CLOUD) {
    const p = providerDef(def.id);
    const key = p.key!;
    const input = h("input", {
      type: "password",
      placeholder: present[key] ? CHAT_STRINGS.stored : def.placeholder,
      autocomplete: "off",
      spellcheck: "false",
      style: "width:200px",
    }) as HTMLInputElement;
    const dotEl = statusDot(present[key] ?? false);
    const saveBtn = h("button", { text: CHAT_STRINGS.save });
    const removeBtn = h("button", { class: "danger", text: CHAT_STRINGS.remove });
    const refresh = () => {
      input.placeholder = present[key] ? CHAT_STRINGS.stored : def.placeholder;
      dotEl.style.background = present[key] ? "#22c55e" : "#f4505e";
      removeBtn.style.display = present[key] ? "" : "none";
    };
    saveBtn.addEventListener("click", async () => {
      const value = input.value.trim();
      if (!value) return;
      try {
        await Bridge.secretSet(key, value);
        present[key] = true;
        input.value = "";
        keyChanged(key, true);
      } catch {
        dotEl.style.background = "#f5a524";
        return;
      }
      refresh();
    });
    removeBtn.addEventListener("click", async () => {
      try {
        await Bridge.secretClear(key);
        present[key] = false;
        keyChanged(key, false);
      } catch {
        dotEl.style.background = "#f5a524";
        return;
      }
      refresh();
    });
    refresh();

    const titleEl = h("div", { style: "display:flex;align-items:center;gap:8px" },
      h("i", { class: "dot", style: `background:${p.accent}` }),
      h("span", { text: def.name }),
    );
    const controls = h("div", { style: "display:flex;align-items:center;gap:8px" },
      input, saveBtn, removeBtn, dotEl,
    );
    cardRows.push(
      divider(),
      row(titleEl, t("Key from {site}", { site: def.where }), controls),
    );
  }
  const providersCard = anchor("chat.others", card(...cardRows));
  return [label(CHAT_STRINGS.providersTitle), providersCard];
}

// ── Local models section ──────────────────────────────────────────────────────

type LocalId = "ollama" | "lmstudio" | "custom";

/** Redraws the local models section after a change made elsewhere (the island). */
let localRedraw: (() => void) | null = null;

const LOCAL: Record<LocalId, { name: string; usual: string }> = {
  ollama: { name: "Ollama", usual: "http://127.0.0.1:11434" },
  lmstudio: { name: "LM Studio", usual: "http://127.0.0.1:1234" },
  // No usual address: any server that speaks the OpenAI API.
  custom: { name: N_("OpenAI-compatible"), usual: "" },
};

/** What an address means for the user's data, as a hint line. */
function exposureNotice(url: string, withKey: boolean): HTMLElement | null {
  switch (urlExposure(url)) {
    case "local":
      return h("div", { class: "hint", text: CHAT_STRINGS.localOnly });
    case "remote":
      return h("div", { class: "hint", text: CHAT_STRINGS.remote });
    case "remote-http":
      return withKey
        ? h("div", { class: "notice warn", text: CHAT_STRINGS.keyOverHttp })
        : h("div", { class: "hint", text: CHAT_STRINGS.remoteHttp });
    case "invalid":
      return url.trim() ? h("div", { class: "notice err", text: CHAT_STRINGS.invalid }) : null;
  }
}

function localSection(customKey: boolean): HTMLElement[] {
  const container = h("div", { style: "display:flex;flex-direction:column;gap:18px" });

  const redraw = () => {
    clear(container);
    const cardRows: HTMLElement[] = [
      h("div", { class: "hub-note", text: CHAT_STRINGS.localHint }),
    ];
    for (const id of Object.keys(LOCAL) as LocalId[]) {
      cardRows.push(divider(), serverBlock(id));
    }
    const localCard = anchor("chat.local", card(...cardRows));
    container.append(label(CHAT_STRINGS.localTitle), localCard);
  };

  function serverBlock(id: LocalId): HTMLElement {
    const def = LOCAL[id];
    const p = providerDef(id);
    const field = p.urlField!;
    const connected = settings[field] !== "";
    const status = h("div", { class: "hub-note" });
    const exposure = h("div", {});
    const titleEl = h("div", { style: "display:flex;align-items:center;gap:8px" },
      h("i", { class: "dot", style: `background:${p.accent}` }),
      h("span", { text: t(def.name) }),
    );

    if (connected) {
      const inUse = settings.chatProvider === id;
      const use = h("button", { class: inUse ? "" : "primary", text: inUse ? CHAT_STRINGS.inUse : CHAT_STRINGS.useInChat });
      use.disabled = inUse;
      use.addEventListener("click", () => {
        settings.chatProvider = id;
        void save().then(redraw);
      });
      const disconnect = h("button", { class: "danger", text: CHAT_STRINGS.disconnect });
      disconnect.addEventListener("click", async () => {
        settings[field] = "";
        if (settings.chatProvider === id) settings.chatProvider = "anthropic";
        if (id === "custom") {
          await Bridge.secretClear(CUSTOM_SERVER_KEY).catch(() => {});
          customKey = false;
        }
        await save();
        redraw();
      });
      exposure.append(exposureNotice(settings[field], id === "custom" && customKey) ?? "");
      const detail = h("div", { style: "display:flex;flex-direction:column;gap:3px" },
        h("span", { class: "path", style: "font-size:12px;color:var(--hub-muted)", text: settings[field] }),
        exposure,
      );
      const trailing = h("div", { style: "display:flex;align-items:center;gap:8px" },
        statusDot(true),
        use,
        disconnect,
      );
      return row(titleEl, detail, trailing);
    }

    const input = h("input", {
      type: "text",
      placeholder: def.usual || "https://llm.example.com",
      style: "width:180px",
      spellcheck: "false",
      autocomplete: "off",
    }) as HTMLInputElement;

    const key = h("input", {
      type: "password",
      placeholder: customKey ? CHAT_STRINGS.stored : CHAT_STRINGS.keyOptional,
      style: "width:150px",
      autocomplete: "off",
      spellcheck: "false",
    }) as HTMLInputElement;

    const connect = h("button", { class: "primary", text: CHAT_STRINGS.connect });

    const showExposure = () => {
      clear(exposure);
      const withKey = id === "custom" && (customKey || key.value.trim() !== "");
      const notice = exposureNotice(input.value || def.usual, withKey);
      if (notice) exposure.append(notice);
    };
    input.addEventListener("input", showExposure);
    key.addEventListener("input", showExposure);

    connect.addEventListener("click", async () => {
      connect.disabled = true;
      clear(status);
      status.append(h("div", { class: "hub-note", text: CHAT_STRINGS.connecting }));
      try {
        if (id === "custom" && key.value.trim()) {
          await Bridge.localSetKey(input.value || def.usual, key.value.trim());
          key.value = "";
          customKey = true;
        }
        const server = await Bridge.localConnect(id, input.value);
        if (!server.models.length) {
          clear(status);
          status.append(h("div", { class: "notice err", text: CHAT_STRINGS.noModels(t(def.name)) }));
        } else {
          settings[field] = server.url;
          if (!server.models.includes(settings.chatModels[id] ?? "")) {
            settings.chatModels = { ...settings.chatModels, [id]: server.models[0] };
          }
          await save();
          redraw();
          return;
        }
      } catch (err) {
        clear(status);
        status.append(h("div", { class: "notice err", text: String(err).replace(/^Error:\s*/, "") }));
      }
      connect.disabled = false;
    });

    const trailing = h("div", { style: "display:flex;align-items:center;gap:8px" },
      input,
      ...(id === "custom" ? [key] : []),
      connect,
    );
    const detail = h("div", { style: "display:flex;flex-direction:column;gap:3px" },
      exposure,
      status,
    );
    showExposure();
    return row(titleEl, detail, trailing);
  }

  redraw();
  localRedraw = redraw;
  return [container];
}

// ── Integrations section ──────────────────────────────────────────────────────

interface IntegrationDef {
  id: string;
  name: string;
  color: string;
  /** Credential Manager keys, in the order they are shown. */
  fields: { key: string; label: string; placeholder: string; secret: boolean }[];
  /** What the key needs, shown under its field. */
  hint?: string;
}

const INTEGRATIONS: IntegrationDef[] = [
  { id: "integration_stripe", name: "Stripe", color: "#0570DE",
    fields: [{ key: "stripe-api-key", label: N_("Secret key"), placeholder: "sk_live_…", secret: true }] },
  { id: "integration_github", name: "GitHub", color: "#F4505E",
    fields: [{ key: "github-token", label: N_("Token"), placeholder: "ghp_…", secret: true }],
    hint: N_("Classic token with the repo scope, or fine-grained with read access to Pull requests, Commit statuses and Actions.") },
  { id: "integration_gitlab", name: "GitLab", color: "#FC6D26",
    fields: [
      { key: "gitlab-url", label: N_("Instance URL"), placeholder: "https://gitlab.com", secret: false },
      { key: "gitlab-token", label: N_("Token"), placeholder: "glpat-…", secret: true },
    ],
    hint: N_("Personal access token with read_api and read_user scopes.") },
  { id: "integration_gitea", name: "Gitea", color: "#609926",
    fields: [
      { key: "gitea-url", label: N_("Instance URL"), placeholder: "https://gitea.example.com", secret: false },
      { key: "gitea-token", label: N_("Token"), placeholder: "…", secret: true },
    ] },
  { id: "integration_vercel", name: "Vercel", color: "#7C5CFF",
    fields: [{ key: "vercel-token", label: N_("Token"), placeholder: "…", secret: true }] },
  { id: "integration_n8n", name: "n8n", color: "#F29B38",
    fields: [
      { key: "n8n-url", label: N_("Instance URL"), placeholder: "https://n8n.example.com", secret: false },
      { key: "n8n-api-key", label: N_("API key"), placeholder: "…", secret: true },
    ] },
  { id: "integration_resend", name: "Resend", color: "#22C55E",
    fields: [{ key: "resend-api-key", label: N_("API key"), placeholder: "re_…", secret: true }] },
  { id: "integration_notion", name: "Notion", color: "#8C8C8C",
    fields: [{ key: "notion-api-key", label: N_("Integration token"), placeholder: "ntn_…", secret: true }] },
  { id: "integration_calcom", name: "Cal.com", color: "#C9956A",
    fields: [{ key: "calcom-api-key", label: N_("API key"), placeholder: "cal_…", secret: true }] },
  // Nothing to enter: Spotify is read from the OS (src-tauri/src/spotify.rs).
  { id: "integration_spotify", name: "Spotify", color: "#1DB954", fields: [] },
  // Nothing to enter either: any app in the Windows media controls.
  { id: "integration_nowplaying", name: "Now Playing", color: "#22D3EE", fields: [],
    hint: N_("Music and videos from any app in the Windows media controls, such as YouTube in your browser or Apple Music.") },
  // Nothing to enter: the timer runs in the island.
  { id: "integration_focus", name: "Focus timer", color: "#FB7185", fields: [],
    hint: N_("A focus timer in the island: 25 minutes of focus, then a 5-minute break (15 after every fourth round). Mochi naps on breaks.") },
  { id: "integration_crypto", name: "Crypto", color: "#F7931A", fields: [] },
  { id: "integration_portfolio", name: "Portfolio", color: "#FFD700", fields: [] },
  // Nothing to enter: Yandex Music is read from the OS (src-tauri/src/yandex_music.rs).
  { id: "integration_yandex_music", name: N_("Yandex Music"), color: "#FFEE00", fields: [] },
];

const MAX_ACTIVE = MAX_DECLARED;

/** Everything that shows the declared pills, redrawn when any of them changes. */
const declaredViews: (() => void)[] = [];

function declaredChanged() {
  for (const redraw of declaredViews) redraw();
  void save();
}

function integrationsSection(present: Record<string, boolean>): HTMLElement[] {
  const note = h("div", { class: "hub-note" });
  function updateNote() {
    const used = settings.activeIntegrations.length;
    note.textContent = t("Pick up to {max} pills to show next to Mochi — {used}/{max} in use. Keys are stored in the {store}, never on disk.", { max: MAX_ACTIVE, used, store: KEY_STORE });
  }
  declaredViews.push(updateNote);

  const cardRows: HTMLElement[] = [note];
  const offered = new Set(availablePills().map((p) => p.id));
  for (const def of INTEGRATIONS.filter((d) => offered.has(d.id))) {
    const active = settings.activeIntegrations.includes(def.id);
    const sw = h("button", { class: active ? "switch on" : "switch" });
    sw.addEventListener("click", () => {
      const on = settings.activeIntegrations.includes(def.id);
      if (on) {
        settings.activeIntegrations = settings.activeIntegrations.filter((x) => x !== def.id);
      } else {
        if (settings.activeIntegrations.length >= MAX_ACTIVE) return;
        settings.activeIntegrations = [...settings.activeIntegrations, def.id];
      }
      sw.classList.toggle("on", !on);
      declaredChanged();
    });

    const rows = h("div", { style: "display:flex;flex-direction:column;gap:6px;align-items:flex-end" });
    for (const field of def.fields) {
      const input = h("input", {
        type: field.secret ? "password" : "text",
        placeholder: present[field.key] ? CHAT_STRINGS.stored : field.placeholder,
        autocomplete: "off",
        spellcheck: "false",
        style: "width:180px",
      }) as HTMLInputElement;
      const saveBtn = h("button", { text: t("Save") });
      const dotEl = statusDot(present[field.key] ?? false);
      saveBtn.addEventListener("click", async () => {
        const value = input.value.trim();
        try {
          await Bridge.secretSet(field.key, value);
          present[field.key] = value.length > 0;
          input.value = "";
          input.placeholder = value ? CHAT_STRINGS.stored : field.placeholder;
          dotEl.style.background = value ? "#22c55e" : "#f4505e";
        } catch {
          dotEl.style.background = "#f5a524";
        }
      });
      rows.append(
        h("div", { style: "display:flex;align-items:center;gap:8px" },
          h("span", { class: "hub-note", text: t(field.label) }),
          input, saveBtn, dotEl,
        ),
      );
    }

    let spotifyNote: HTMLElement | null = null;
    if (def.id === "integration_spotify") {
      spotifyNote = h("div", { class: "hub-note" });
      void Bridge.spotifyInstalled().then((ok) => {
        if (spotifyNote) spotifyNote.textContent = ok === false ? t("Not installed") : "";
      });
    }
    if (def.id === "integration_yandex_music") {
      // Same as Spotify's row: said only when there is no Yandex Music to launch.
      const hint = h("div", { class: "hint", style: "padding-top:5px" });
      rows.append(hint);
      void Bridge.yandexMusicInstalled().then((ok) => {
        hint.textContent = ok === false ? t("Not installed") : "";
      });
    }

    const detailText = def.hint ? t(def.hint) : null;
    const detailEl = h("div", { style: "display:flex;flex-direction:column;gap:2px" });
    if (detailText) detailEl.append(h("span", { text: detailText }));
    if (spotifyNote) detailEl.append(spotifyNote);

    const titleEl = h("div", { style: "display:flex;align-items:center;gap:10px" },
      colorDot(def, "width:10px;height:10px;flex-shrink:0", () => settings.pillColors, pickColor),
      h("span", { text: def.name }),
    );

    const trailing = h("div", { style: "display:flex;align-items:center;gap:10px" },
      rows,
      sw,
    );

    cardRows.push(divider(), row(titleEl, detailEl, trailing));
  }

  updateNote();
  const integrationsCard = anchor("integrations.all", card(...cardRows));
  return [label(t("Integrations")), integrationsCard];
}

/** WhatsApp (experimental), under the other integrations: its pill is turned on from its own switch. */
function whatsappSections(): HTMLElement[] {
  if (!availablePills().some((p) => p.id === WHATSAPP_ID)) return [];
  return whatsappSection({
    toggle,
    maxPills: MAX_ACTIVE,
    pillActive: () => settings.activeIntegrations.includes(WHATSAPP_ID),
    setPill: (on) => {
      const has = settings.activeIntegrations.includes(WHATSAPP_ID);
      if (on && !has && settings.activeIntegrations.length < MAX_ACTIVE) {
        settings.activeIntegrations = [...settings.activeIntegrations, WHATSAPP_ID];
      } else if (!on && has) {
        settings.activeIntegrations = settings.activeIntegrations.filter((x) => x !== WHATSAPP_ID);
      } else {
        return;
      }
      declaredChanged();
    },
  });
}

// ── General section ───────────────────────────────────────────────────────────

/**
 * Puts the General fields back in line with the settings after a change made
 * elsewhere (the island's own settings change sound, volume and auto-close).
 */
let generalSync: (() => void) | null = null;

function generalSection(): HTMLElement[] {
  const volume = h("input", {
    type: "range", min: "0", max: "0.2", step: "0.005",
    value: String(settings.soundVolume),
  }) as HTMLInputElement;
  volume.addEventListener("input", () => {
    settings.soundVolume = Number(volume.value);
    void save();
  });

  // Your own sounds: the folder, a reload, and how many are replaced.
  const customCount = h("span", { class: "hub-note" });
  const countCustom = () =>
    void Bridge.customSounds(SOUND_NAMES).then((own) => {
      const n = own?.length ?? 0;
      customCount.textContent = n > 0 ? t("{0} custom", { 0: n }) : "";
    });
  countCustom();
  const soundsFolder = hubButton(t("Open sounds folder"), () => void Bridge.revealSoundsFolder());
  const reloadSounds = hubButton(
    t("Reload sounds"),
    () => void Bridge.reloadSounds().then(() => window.setTimeout(countCustom, 300)),
  );

  const autoClose = h("input", {
    class: "hub-input",
    type: "number", min: "5", max: "120", step: "1",
    value: String(Math.round(settings.autoCloseInterval)),
    style: "width:64px;text-align:center",
  }) as HTMLInputElement;
  autoClose.addEventListener("change", () => {
    settings.autoCloseInterval = Math.max(5, Math.min(120, Number(autoClose.value) || 15));
    autoClose.value = String(settings.autoCloseInterval);
    void save();
  });
  const autoCloseBox = h("div", { style: "display:flex;align-items:center;gap:6px" },
    autoClose,
    h("span", { class: "hub-note", text: "s" }),
  );

  // The closed island (core/closed.ts): what stays at the top of the screen.
  const closed = h("select", { class: "hub-select" }) as HTMLSelectElement;
  closed.append(
    h("option", { value: "mochi", text: t("Mochi, as on a Mac without a notch") }),
    h("option", { value: "time", text: t("The time") }),
    h("option", { value: "datetime", text: t("The date and the time") }),
    h("option", { value: "claude", text: t("Claude usage") }),
    h("option", { value: "music", text: t("What's playing") }),
    h("option", { value: "empty", text: t("Nothing, just the island") }),
    h("option", { value: "hidden", text: t("Hide the island") }),
  );
  closed.value = closedIsland(settings.closedIsland);
  closed.addEventListener("change", () => {
    settings.closedIsland = closed.value;
    void save();
  });

  const screen = h("select", { class: "hub-select" }) as HTMLSelectElement;
  screen.append(
    h("option", { value: "primary", text: t("Main display") }),
    h("option", { value: "cursor", text: t("Display under the cursor") }),
  );
  screen.value = settings.screen;
  void Bridge.listMonitors().then((list) => {
    for (const m of list ?? []) screen.append(h("option", { value: m.key, text: m.label }));
    const saved = settings.screen;
    const [place, name] = saved.split("|");
    const keys = (list ?? []).map((m) => m.key);
    screen.value =
      keys.find((k) => k === saved) ??
      (saved.startsWith("at:") ? keys.find((k) => k.split("|")[0] === place) : undefined) ??
      (name ? keys.find((k) => k.split("|")[1] === name) : undefined) ??
      saved;
    if (!screen.value) screen.value = "primary";
  });
  screen.addEventListener("change", () => {
    settings.screen = screen.value;
    void save();
  });

  const sound = toggle(settings.soundEnabled, (v) => { settings.soundEnabled = v; void save(); });
  const openOnHover = toggle(settings.openOnHover, (v) => { settings.openOnHover = v; void save(); });
  const autostart = toggle(settings.autostart, (v) => { settings.autostart = v; void save(); });
  generalSync = () => {
    setSwitch(sound, settings.soundEnabled);
    setSwitch(openOnHover, settings.openOnHover);
    setSwitch(autostart, settings.autostart);
    // A field being edited keeps what is in it; it catches up when it is left.
    if (document.activeElement !== volume) volume.value = String(settings.soundVolume);
    if (document.activeElement !== autoClose) {
      autoClose.value = String(Math.round(settings.autoCloseInterval));
    }
  };
  volume.addEventListener("blur", () => generalSync?.());
  autoClose.addEventListener("blur", () => generalSync?.());

  const canFloat = navigator.userAgent.includes("Windows");
  const style = h("select", { class: "hub-select" }) as HTMLSelectElement;
  style.append(
    h("option", { value: "top", text: t("At the top of the screen") }),
    h("option", { value: "floating", text: t("Floating pill, anywhere") }),
  );
  style.value = islandStyle(settings.islandStyle);
  const move = h("select", { class: "hub-select" }) as HTMLSelectElement;
  move.append(
    h("option", { value: "drag", text: t("Press and drag it") }),
    h("option", { value: "modifier", text: t("Ctrl + drag") }),
    h("option", { value: "menu", text: t("Only from the tray menu") }),
  );
  move.value = islandMove(settings.islandMove);

  // Position: nine points of the display, as a 3×3 grid; the pill's own one lit.
  const cellNames = [
    t("Top left"), t("Top center"), t("Top right"),
    t("Middle left"), t("Center"), t("Middle right"),
    t("Bottom left"), t("Bottom center"), t("Bottom right"),
  ];
  const cells = cellNames.map((name, cell) =>
    h("button", {
      class: "pos-cell",
      title: name,
      "aria-label": name,
      onclick: () =>
        void Bridge.islandSnap(cell).then((ok) => {
          if (ok) showCell(cell);
        }),
    }),
  );
  const grid = h("div", { class: "pos-grid", role: "group", "aria-label": t("Position") }, ...cells);
  const showCell = (cell: number | null) =>
    cells.forEach((c, i) => c.classList.toggle("on", i === cell));
  const refreshCell = () => {
    if (style.value === "floating") void Bridge.islandGridCell().then((c) => showCell(c ?? null));
  };
  window.addEventListener("focus", refreshCell);
  const posRow = row(t("Position"), t("Pick the pill's spot on the screen, on a grid"), grid);
  const moveRow = row(t("Move the island"), t("The pill stays where you drop it. Low on the screen it opens upwards. Dragging Mochi still puts him on the desktop; Ctrl + drag moves the pill from anywhere. From the tray: Move the island."), move);
  const divPos = divider();
  const divMove = divider();

  const showMove = () => {
    const on = style.value === "floating";
    for (const el of [posRow, divPos, moveRow, divMove]) el.style.display = on ? "" : "none";
    refreshCell();
  };
  showMove();
  style.addEventListener("change", () => {
    settings.islandStyle = style.value;
    showMove();
    void save();
  });
  move.addEventListener("change", () => {
    settings.islandMove = move.value;
    void save();
  });

  const soundCard = anchor("general.sound", card(
    row(t("Sound"), null, h("div", { style: "display:flex;align-items:center;gap:12px" }, sound, volume)),
    divider(),
    row(t("Open sounds folder"), t("Drop a file named like one of Mochi's sounds (finish.wav, approval.mp3, greet.m4a…) in the sounds folder to replace it, then Reload."), h("div", { style: "display:flex;align-items:center;gap:8px" }, soundsFolder, reloadSounds, customCount)),
    divider(),
    row(t("Headphones while music plays"), t("Mochi puts on headphones while he dances to Spotify or Now Playing, then goes back to his outfit."), toggle(settings.headphonesWithMusic, (v) => { settings.headphonesWithMusic = v; void save(); })),
  ));

  const islandCard = anchor("general.behavior", card(
    row(t("Open on hover"), t("Hovering the island opens it; it folds again shortly after the pointer leaves. Click inside to keep it open."), openOnHover),
    divider(),
    row(t("Show clock in the island"), t("The date and the time in the middle of the island when it is compact."), toggle(settings.showClock, (v) => { settings.showClock = v; void save(); })),
    divider(),
    row(t("Closed island shows"), t("A PC has no notch: once closed, a small island stays at the top of the screen. Hover it to bring Coucou back. Hidden, move the pointer to the very top of the screen."), closed),
    divider(),
    row(t("Open for every pill’s alerts"), t("When a pill other than the one shown finishes or hits an error, the notch shows it for a moment, then the pill you had comes back."), toggle(settings.alertsFromAllPills, (v) => { settings.alertsFromAllPills = v; void save(); })),
    divider(),
    row(t("Clicking an agent opens its window"), t("A click on a session's pill brings its terminal or editor forward, as Open terminal does."), toggle(settings.clickOpensWindow, (v) => { settings.clickOpensWindow = v; void save(); })),
    divider(),
    row(t("Show synced lyrics"), t("The line being sung on the Spotify and Now Playing cards. Looks the song up on LRCLIB (lrclib.net), a free lyrics database: only its title, artist, album and length are sent."), toggle(settings.lyricsEnabled, (v) => { settings.lyricsEnabled = v; void save(); })),
    divider(),
    row(t("Auto-close"), t("seconds after you leave the island"), autoCloseBox),
    divider(),
    row(t("Island lives on"), t("Main display"), screen),
    ...(canFloat ? [
      divider(),
      row(t("Island style"), null, style),
      divPos,
      posRow,
      divMove,
      moveRow,
    ] : []),
  ));

  const systemCard = anchor("general.startup", card(
    row(t("Launch at startup"), null, autostart),
    divider(),
    languageRow(),
    divider(),
    ...recapRows(),
    divider(),
    ...updateRows(toggle, version),
  ));

  return [
    label(t("Sound")),
    soundCard,
    label(t("Notch")),
    islandCard,
    label(t("General")),
    systemCard,
  ];
}

/**
 * Settings → Wardrobe: what Mochi wears. The built-in outfits and every skin (the
 * shipped ones and the user's folder), a click keeps one. The island learns of it
 * through the saved settings, like any other preference.
 */
let wardrobeOff: (() => void) | null = null;

/**
 * Paints an icon on `canvas` so that it is whole and inside it, `margin` pixels from
 * every edge. The icon is first drawn on a canvas twice as large (a tall hat, wide
 * wings, a scarf's tail, or a body the icon code itself would cut at its own edge all
 * come out complete), then scaled down and moved only as far as needed.
 */
function paintFitted(canvas: HTMLCanvasElement, dpr: number, margin: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { width: W, height: H } = canvas;
  const big = document.createElement("canvas");
  big.width = W * 2;
  big.height = H * 2;
  const bctx = big.getContext("2d", { willReadFrequently: true });
  if (!bctx) return;
  // The icon's own origin lands half a canvas inside the large one, so it can overflow on every side.
  bctx.setTransform(dpr, 0, 0, dpr, W / 2, H / 2);
  paint(bctx);
  const px = bctx.getImageData(0, 0, W * 2, H * 2).data;
  let [x0, y0, x1, y1] = [W * 2, H * 2, -1, -1];
  for (let y = 0; y < H * 2; y++) {
    for (let x = 0; x < W * 2; x++) {
      if (px[(y * W * 2 + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, W, H);
  if (x1 < 0) return;
  // The picture's edges in the icon's own coordinates, then after shrinking about the middle.
  const [l, r, t, b] = [x0 - W / 2, x1 + 1 - W / 2, y0 - H / 2, y1 + 1 - H / 2];
  const s = Math.min(1, (W - 2 * margin) / (r - l), (H - 2 * margin) / (b - t));
  const [sl, sr] = [W / 2 + (l - W / 2) * s, W / 2 + (r - W / 2) * s];
  const [st, sb] = [H / 2 + (t - H / 2) * s, H / 2 + (b - H / 2) * s];
  const dx = sl < margin ? margin - sl : sr > W - margin ? W - margin - sr : 0;
  const dy = st < margin ? margin - st : sb > H - margin ? H - margin - sb : 0;
  ctx.setTransform(s, 0, 0, s, W / 2 - s * W + dx, H / 2 - s * H + dy);
  ctx.drawImage(big, 0, 0);
}

function wardrobeSection(): HTMLElement {
  const ICON = 72;
  const note = h("span", { class: "hint" });
  const grid = h("div", { class: "wardrobe-set" });
  const buttons = new Map<OutfitSelection, HTMLButtonElement>();

  const nameOf = (sel: OutfitSelection) => (isSkinSelection(sel) ? skinLabel(sel) : t(OUTFIT_KEYS[sel]));
  const refresh = () => {
    const current = parseOutfit(settings.mochiOutfit);
    for (const [sel, button] of buttons) button.classList.toggle("on", sel === current);
    note.textContent = wardrobeHeader(null, current, new Date());
  };
  const draw = () => {
    clear(grid);
    buttons.clear();
    const season = seasonalOutfit(new Date());
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const all = [...new Set<OutfitSelection>([...OUTFIT_SELECTIONS, ...(skinSelections() as OutfitSelection[])])];
    for (const sel of all) {
      const canvas = h("canvas") as HTMLCanvasElement;
      canvas.width = canvas.height = Math.round(ICON * dpr);
      paintFitted(canvas, dpr, Math.round(3 * dpr), (ctx) => {
        drawWardrobeIcon(ctx, ICON, sel, season, WARDROBE_STRINGS.autoBadge);
      });
      const button = h("button", { class: "wardrobe-pick", title: nameOf(sel), "aria-label": nameOf(sel) },
        canvas, h("span", { text: nameOf(sel) }));
      button.addEventListener("click", () => {
        settings.mochiOutfit = sel;
        void save();
        refresh();
      });
      buttons.set(sel, button);
      grid.append(button);
    }
    refresh();
  };

  wardrobeOff?.();
  wardrobeOff = onSkinsChange(draw);
  void loadUserSkins();
  declaredViews.push(refresh);
  draw();
  const folder = h("div", { class: "row" },
    h("label", { text: t("Your own skins") }),
    h("button", { text: t("Open skins folder"), onclick: () => void Bridge.openSkinsFolder() }),
    h("span", { class: "hint", text: t("Drop a skin file (.json) in it: it shows up here by itself.") }),
  );
  return h("section", {}, h("h2", {}, h("span", { text: t("Wardrobe") }), note), grid, folder);
}

/**
 * Settings → General → Language, as on the Mac: "System" follows the
 * system's language when Coucou has it (else English), or one of the ten.
 * Both windows and the tray switch in place, without a restart.
 */
function languageRow(): HTMLElement {
  const selectEl = h("select", { class: "hub-select" }) as HTMLSelectElement;
  selectEl.append(h("option", { value: "", text: t("System") }));
  for (const { code, name } of LANGUAGES) selectEl.append(h("option", { value: code, text: name, lang: code }));
  selectEl.value = LANGUAGES.some((l) => l.code === settings.language) ? settings.language : "";
  selectEl.addEventListener("change", () => {
    settings.language = selectEl.value;
    void save();
    applyLanguage();
  });
  return row(t("Language"), null, selectEl);
}

// ── Shortcuts section ─────────────────────────────────────────────────────────

const SHORTCUTS_UI = {
  get title() { return t("Shortcuts"); },
  get hint() { return t("Work from any app. Click a shortcut to change it, then press the new keys — Esc cancels, Backspace removes it."); },
  get global() { return t("From anywhere"); },
  get island() { return t("In the open island"); },
  get recording() { return t("Press keys…"); },
  get none() { return t("None"); },
  get reset() { return t("Reset to defaults"); },
  get inUse() { return t("In use by another app"); },
  get duplicate() { return t("Used twice"); },
  get invalid() { return t("Not a valid shortcut"); },
  get unavailable() { return t("Not available"); },
  types: (ch: string) => t("Types “{char}”", { char: ch }),
  typesNote: (keys: string, ch: string) =>
    t("{keys} types “{char}” on your keyboard, so it can't be a shortcut. Pick another key.", { keys, char: ch }),
  get needsModifier() { return t("Hold Ctrl, Alt or the Windows key with it."); },
  get unsupportedKey() { return t("That key can't be used in a shortcut."); },
  get wayland() {
    return t("Your Wayland desktop doesn't let apps listen for keys outside their own windows. Add the shortcuts in your system's keyboard settings instead, with these commands:");
  },
  get noDisplay() { return t("No display server was found, so global shortcuts are off."); },
  get portalPending() {
    return t("Asking your desktop to register the shortcuts. It may show its own window to confirm them.");
  },
  get portalActive() {
    return t("These shortcuts are registered with your desktop. It may ask you to confirm them or to pick other keys; when it says which keys it uses, they show next to each shortcut.");
  },
  get portalFallback() {
    return t("If one doesn't work, you can also add it in your system's keyboard settings with these commands:");
  },
  desktopKeys: (keys: string) => t("Desktop: {keys}", { keys }),
  get refused() { return t("Not set by your desktop"); },
};

function shortcutsSection(initial: ShortcutsReport | null): HTMLElement[] {
  let report = initial;
  const container = h("div", { style: "display:flex;flex-direction:column;gap:18px" });
  const globalCardBody = h("div", { style: "display:flex;flex-direction:column;gap:14px" });
  const feedback = h("div", { class: "hub-note" });
  const blockedNote = h("div", {});

  let stopRecording: (() => void) | null = null;

  function store(id: string, binding: Binding) {
    settings.shortcuts = { ...settings.shortcuts, [id]: binding };
    void save();
  }

  function tagFor(id: string, dups: Set<string>): HTMLElement | null {
    if (dups.has(id)) return h("span", { class: "tag err", text: SHORTCUTS_UI.duplicate });
    const st = report?.actions.find((a) => a.id === id);
    switch (st?.status) {
      case "inUse": return h("span", { class: "tag warn", text: SHORTCUTS_UI.inUse });
      case "duplicate": return h("span", { class: "tag err", text: SHORTCUTS_UI.duplicate });
      case "invalid": return h("span", { class: "tag err", text: SHORTCUTS_UI.invalid });
      case "typesCharacter": return h("span", { class: "tag warn", text: SHORTCUTS_UI.types(st.typed ?? "?") });
      case "unsupported": return h("span", { class: "tag", text: SHORTCUTS_UI.unavailable });
      case "refused": return h("span", { class: "tag warn", text: SHORTCUTS_UI.refused });
      // Wayland: the desktop may run it on other keys than the ones asked for.
      case "active": return st.trigger ? h("span", { class: "tag", text: SHORTCUTS_UI.desktopKeys(st.trigger) }) : null;
      default: return null;
    }
  }

  function record(id: string, binding: Binding, button: HTMLButtonElement) {
    stopRecording?.();
    clear(feedback);
    button.classList.add("recording");
    button.textContent = SHORTCUTS_UI.recording;
    void Bridge.shortcutsSuspend(true);

    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const result = recordPress(e);
      switch (result.kind) {
        case "pending":
          return;
        case "keys":
          finish();
          store(id, { keys: result.keys, enabled: true });
          return;
        case "clear":
          finish();
          store(id, { keys: "", enabled: binding.enabled });
          return;
        case "typesCharacter":
          finish();
          feedback.append(h("div", {
            class: "notice warn",
            text: SHORTCUTS_UI.typesNote(displayKeys(result.keys), result.typed),
          }));
          return;
        case "needsModifier":
          feedback.replaceChildren(h("div", { class: "notice warn", text: SHORTCUTS_UI.needsModifier }));
          return;
        case "unsupported":
          feedback.replaceChildren(h("div", { class: "notice warn", text: SHORTCUTS_UI.unsupportedKey }));
          return;
        case "cancel":
          finish();
          return;
      }
    };
    const onBlur = () => finish();

    function finish() {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
      stopRecording = null;
      // Takes the global shortcuts back, from what is saved by now.
      void Bridge.shortcutsSuspend(false);
      draw();
    }
    stopRecording = finish;
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
  }

  const reset = h("button", {
    class: "danger",
    text: SHORTCUTS_UI.reset,
    onclick: () => {
      stopRecording?.();
      settings.shortcuts = {};
      clear(feedback);
      void save();
      draw();
    },
  });

  function draw() {
    clear(globalCardBody);
    const dups = duplicates(activeKeys(settings.shortcuts));
    const rows: HTMLElement[] = [
      h("div", { class: "hub-note", text: SHORTCUTS_UI.hint }),
    ];
    for (const d of SHORTCUTS) {
      if (!d.ported) continue;
      const binding = effective(d, settings.shortcuts);
      const keycap = h("button", {
        class: "keycap",
        text: binding.keys ? displayKeys(binding.keys) : SHORTCUTS_UI.none,
      }) as HTMLButtonElement;
      keycap.disabled = !binding.enabled;
      keycap.addEventListener("click", () => record(d.id, binding, keycap));
      const sw = toggle(binding.enabled, (on) => store(d.id, { keys: binding.keys, enabled: on }));
      const tag = binding.enabled ? tagFor(d.id, dups) : null;
      const trailing = h("div", { style: "display:flex;align-items:center;gap:10px" },
        ...(tag ? [tag] : []),
        sw,
        keycap,
      );
      rows.push(divider(), row(t(SHORTCUT_TEXT[d.id]), null, trailing));
    }

    clear(blockedNote);
    const commands = (command: string) => {
      const list = h("div", { class: "diff" });
      for (const d of SHORTCUTS) {
        if (d.ported) list.append(h("div", { class: "ctx", text: `${command} ${d.id}` }));
      }
      return list;
    };
    if (report?.portal) {
      // Wayland, through the desktop's GlobalShortcuts portal; the commands
      // stay as a way around a shortcut the desktop didn't take.
      const active = report.portal === "active";
      blockedNote.append(
        h("div", {
          class: active ? "notice ok" : "notice",
          text: active ? SHORTCUTS_UI.portalActive : SHORTCUTS_UI.portalPending,
        }),
        h("div", { class: "hint", text: SHORTCUTS_UI.portalFallback }),
        commands(report.command),
      );
    } else if (report?.blocked === "wayland") {
      blockedNote.append(h("div", { class: "notice warn", text: SHORTCUTS_UI.wayland }), commands(report.command));
    } else if (report?.blocked) {
      blockedNote.append(h("div", { class: "notice warn", text: SHORTCUTS_UI.noDisplay }));
    }

    rows.push(
      blockedNote,
      feedback,
      divider(),
      row(SHORTCUTS_UI.reset, null, reset),
    );
    globalCardBody.append(...rows);
  }

  const islandRows: HTMLElement[] = [];
  ISLAND_SHORTCUTS.forEach((r, idx) => {
    if (idx > 0) islandRows.push(divider());
    islandRows.push(row(t(r.description), null, h("span", { class: "keycap static", text: r.keys })));
  });
  const islandCard = anchor("shortcuts.island", card(...islandRows));

  const globalCard = anchor("shortcuts.global", card(globalCardBody));
  container.append(
    label(SHORTCUTS_UI.global),
    globalCard,
    label(SHORTCUTS_UI.island),
    islandCard,
  );

  // The events are listened to once (see main); only the section on screen redraws.
  shortcutsListener = {
    report(fresh) {
      report = fresh;
      if (!stopRecording) draw();
    },
    settingsChanged() {
      if (!stopRecording) draw();
    },
  };

  draw();
  return [container];
}

/** Settings → General → Weekly recap. The prefs live with the history in Rust. */
function recapRows(): HTMLElement[] {
  const T = {
    label: t("Weekly recap"),
    keep: t("Keep a history of my coding sessions"),
    clear: t("Clear history"),
    cleared: t("History cleared."),
    about: t("Counts and project names only — never commands, files or prompts. Kept on this computer for 12 weeks."),
  };
  const feedback = h("span", { class: "hub-note", style: "color:var(--hub-accent)" });
  const sw = toggle(true, (v) => { void Bridge.recapSetEnabled(v); });
  void Bridge.recapPrefs().then((prefs) => {
    if (prefs) sw.classList.toggle("on", prefs.enabled);
  });
  const clearBtn = h("button", {
    class: "danger",
    text: T.clear,
    onclick: async () => {
      clearBtn.disabled = true;
      await Bridge.recapClear();
      feedback.textContent = T.cleared;
      window.setTimeout(() => {
        clearBtn.disabled = false;
        feedback.textContent = "";
      }, 2400);
    },
  }) as HTMLButtonElement;
  return [
    row(
      T.label,
      `${T.keep}. ${T.about}`,
      h("div", { style: "display:flex;align-items:center;gap:10px" }, feedback, clearBtn, sw),
    ),
  ];
}

// ── Language ──────────────────────────────────────────────────────────────────

/** The shortcuts section on screen, told about the events listened to once in main. */
let shortcutsListener: { report(fresh: ShortcutsReport): void; settingsChanged(): void } | null = null;

/**
 * Shows the language Settings asks for. A change redraws the window in place,
 * where it was scrolled to: nothing reloads, nothing is written.
 */
function applyLanguage() {
  setLanguage(resolveLanguage(settings.language, systemLanguages()));
}

function applyDirection() {
  document.documentElement.dir = isRtl() ? "rtl" : "ltr";
  document.title = "Coucou";
}

// ── Boot ──────────────────────────────────────────────────────────────────────

async function main() {
  const boot = await Bridge.boot();
  if (boot) {
    settings = { ...settings, ...boot.settings };
    version = boot.version;
  }
  setLanguage(resolveLanguage(settings.language, systemLanguages()));
  applyDirection();
  hub = await startHub(windowRoot, {
    version,
    flowPages: FLOW_PAGE_RENDERERS,
    modules: {
      flowEnabled: settings.flowEnabled ?? true,
      notchEnabled: settings.notchEnabled ?? true,
      mailEnabled: settings.mailEnabled ?? true,
    },
    onModuleToggle: (mod, enabled) => {
      if (mod === "flow") settings.flowEnabled = enabled;
      else if (mod === "notch") settings.notchEnabled = enabled;
      else settings.mailEnabled = enabled;
      void save();
    },
    renderNotch: async (page, container) => {
      notchPage = page;
      root = container;
      await render();
    },
  });
  onLanguageChange(() => {
    applyDirection();
    hub?.redraw();
  });

  void onEvent<ShortcutsReport>("shortcuts-status", (fresh) => shortcutsListener?.report(fresh));
  void onEvent<UpdateStatus>("update-status", (fresh) => updatesListener?.(fresh));
  void onEvent<Settings>("settings-changed", (s) => {
    const before = `${settings.chatProvider}|${settings.ollamaUrl}|${settings.lmstudioUrl}|${settings.customUrl}`;
    settings = { ...settings, ...s };
    hub?.syncModules({
      flowEnabled: settings.flowEnabled ?? true,
      notchEnabled: settings.notchEnabled ?? true,
      mailEnabled: settings.mailEnabled ?? true,
    });
    shortcutsListener?.settingsChanged();
    generalSync?.();
    for (const redraw of declaredViews) redraw();
    const after = `${settings.chatProvider}|${settings.ollamaUrl}|${settings.lmstudioUrl}|${settings.customUrl}`;
    if (before !== after) localRedraw?.();
    applyLanguage();
  });
}

/** The Notch page being shown. */
let notchPage: PageId = "general";

/** Reads what the sections of the Notch page show and draws them. */
async function render() {
  const status = (await Bridge.hooksStatus()) ?? {
    installed: false, planRelayInstalled: false, settingsPath: "", hookPath: "", hookReady: false,
  };
  const agents = await Bridge.agentHooksList();

  const hasKey = (await Bridge.secretPresent("anthropic-api-key")) ?? false;
  const claudeRelay = !hasKey && ((await Bridge.claudeReady()) ?? false);
  const shortcutReport = await Bridge.shortcutsStatus();

  const keys = [
    "stripe-api-key", "github-token", "gitlab-url", "gitlab-token", "gitea-url", "gitea-token", "vercel-token",
    "n8n-url", "n8n-api-key", "resend-api-key", "notion-api-key", "calcom-api-key",
  ];
  const present: Record<string, boolean> = {};
  for (const k of keys) present[k] = (await Bridge.secretPresent(k)) ?? false;

  // A main pill this build can run, and no pill declared twice.
  settings = { ...settings, ...sanitizeDeclared(settings) };
  const connected: Record<string, boolean> = { ...((await Bridge.agentHooksStatus()) ?? {}) };
  for (const def of availablePills()) {
    if (def.connect.kind === "key") {
      connected[def.id] = present[def.connect.key] ?? (await Bridge.keyReady(def.connect.key)) ?? false;
    }
  }
  /** A chat provider's key was saved or removed: its pill's row says so at once. */
  const keyChanged = (key: string, on: boolean) => {
    for (const def of availablePills()) {
      if (def.connect.kind === "key" && def.connect.key === key) connected[def.id] = on;
    }
    for (const redraw of declaredViews) redraw();
  };
  const chatKeys: Record<string, boolean> = {};
  for (const def of CLOUD) {
    const key = providerDef(def.id).key!;
    chatKeys[key] = (await Bridge.secretPresent(key)) ?? false;
  }
  const customKey = (await Bridge.secretPresent(CUSTOM_SERVER_KEY)) ?? false;

  declaredViews.length = 0;
  localRedraw = null;
  shortcutsListener = null;
  generalSync = null;
  clear(root);
  const sections: Partial<Record<PageId, () => HTMLElement[]>> = {
    general: () => generalSection(),
    wardrobe: () => [wardrobeSection()],
    pills: () => activePillsSection(connected),
    agents: () => [...claudeSection(status), ...agentsSection(agents), ...planSection(status)],
    chat: () => [...subscriptionsSection(), ...apiSection(hasKey, claudeRelay), ...chatProvidersSection(chatKeys, keyChanged), ...localSection(customKey)],
    integrations: () => [...integrationsSection(present), ...marketsSection(), ...portfolioSection(), ...whatsappSections()],
    phone: () => phoneSection(settings.phoneLink ?? false, toggle, settings),
    shortcuts: () => shortcutsSection(shortcutReport),
  };
  root.append(...(sections[notchPage]?.() ?? []));
  if (notchPage === "general") {
    root.append(h("div", {
      class: "hub-note",
      text: t("No telemetry. Network requests only go to the services you configure yourself."),
    }));
  }
}

void main();
