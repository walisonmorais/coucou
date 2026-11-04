import { Bridge } from "../core/bridge";
import { EXCHANGE_NAMES, type PortfolioSettings } from "../core/portfolio";
import { h, clear } from "../views/dom";
import { t } from "../i18n/i18n";
import { card, divider, label as uiLabel, row } from "../hub/ui";

export function portfolioSection(): HTMLElement[] {
  const container = h("div", { style: "display:flex;flex-direction:column;gap:18px" });
  const body = h("div", { class: "hub-note", text: t("Loading…") });
  const intro = h("div", {
    class: "hub-note",
    text: t("Read-only balances. Use keys with read permission only. Wallet addresses show native coins only."),
  });
  const portfolioCard = card(intro, divider(), body);
  container.append(uiLabel("Portfolio"), portfolioCard);

  void Bridge.portfolioSettings().then((settings) => {
    clear(body);
    if (!settings) { body.textContent = t("Error"); return; }
    render(settings);
  });

  function render(settings: PortfolioSettings) {
    const exchange = h("select", { class: "hub-select", "aria-label": t("Exchange") }, ...Object.entries(EXCHANGE_NAMES).map(([value, name]) =>
      h("option", { value, text: `${name}${settings.exchanges[value] ? " ✓" : ""}` })));
    const key = h("input", { class: "hub-input", type: "password", autocomplete: "off", spellcheck: "false", "aria-label": t("API key"), placeholder: t("API key"), style: "width:180px" });
    const secret = h("input", { class: "hub-input", type: "password", autocomplete: "new-password", spellcheck: "false", "aria-label": t("Secret key"), placeholder: t("Secret key"), style: "width:180px" });
    const privateKey = h("textarea", { class: "hub-textarea", autocomplete: "off", spellcheck: "false", rows: 3, "aria-label": t("Private key"), placeholder: t("Private key"), style: "width:100%" });
    const passphrase = h("input", { class: "hub-input", type: "password", autocomplete: "new-password", "aria-label": t("Passphrase"), placeholder: t("Passphrase"), style: "width:140px" });
    const status = h("span", { class: "hub-note", role: "status" });
    const connect = h("button", { class: "primary", text: t("Connect") });
    const disconnect = h("button", { class: "danger", text: t("Disconnect") });

    const run = async (operation: () => Promise<unknown>) => {
      for (const el of [exchange, key, secret, privateKey, passphrase, connect, disconnect]) el.disabled = true;
      status.textContent = t("Connecting…");
      try {
        await operation();
        key.value = secret.value = privateKey.value = passphrase.value = "";
        const next = await Bridge.portfolioSettings();
        if (next) render(next); else status.textContent = t("Error");
      } catch (error) { status.textContent = String(error); }
      finally { for (const el of [exchange, key, secret, privateKey, passphrase, connect, disconnect]) el.disabled = false; }
    };
    connect.addEventListener("click", () => void run(() => Bridge.portfolioConnect(exchange.value, { key: key.value.trim(), secret: (exchange.value === "coinbase" ? privateKey.value : secret.value).trim(), passphrase: passphrase.value.trim() })));
    disconnect.addEventListener("click", () => void run(() => Bridge.portfolioDisconnect(exchange.value)));

    const updateFields = () => {
      key.value = secret.value = privateKey.value = passphrase.value = "";
      key.placeholder = exchange.value === "coinbase" ? t("Key name") : t("API key");
      privateKey.hidden = exchange.value !== "coinbase";
      secret.hidden = exchange.value === "coinbase";
      key.setAttribute("aria-label", key.placeholder); secret.setAttribute("aria-label", secret.placeholder);
      passphrase.hidden = exchange.value !== "okx";
      disconnect.hidden = !settings.exchanges[exchange.value];
      status.textContent = settings.exchanges[exchange.value] ? t("Connected") : t("Not connected");
    };
    exchange.addEventListener("change", updateFields);
    updateFields();

    const exchangeControls = h("div", { style: "display:flex;align-items:center;gap:8px" },
      exchange, key, secret, passphrase, connect, disconnect, status,
    );

    const walletRows: HTMLElement[] = [];
    let saving = false;
    const walletRun = async (wallets: PortfolioSettings["wallets"]) => {
      if (saving) return; saving = true;
      try { await Bridge.portfolioSaveWallets(wallets); const next = await Bridge.portfolioSettings(); if (next) render(next); }
      catch (error) { walletStatus.textContent = String(error); }
      finally { saving = false; }
    };
    for (const wallet of settings.wallets) {
      walletRows.push(
        divider(),
        row(
          `${settings.networks[wallet.kind]}`,
          wallet.label ? `${wallet.label} · ${wallet.address}` : wallet.address,
          h("button", { class: "danger", text: t("Remove"), onclick: () => void walletRun(settings.wallets.filter((w) => w.kind !== wallet.kind || w.address !== wallet.address)) }),
        ),
      );
    }
    const network = h("select", { class: "hub-select", "aria-label": t("Network") }, ...Object.entries(settings.networks).map(([value, text]) => h("option", { value, text })));
    const address = h("input", { class: "hub-input", autocomplete: "off", spellcheck: "false", maxlength: 128, placeholder: t("Public address"), "aria-label": t("Public address"), style: "width:180px" });
    const labelInput = h("input", { class: "hub-input", maxlength: 120, placeholder: t("Label (optional)"), "aria-label": t("Label (optional)"), style: "width:140px" });
    const walletStatus = h("span", { class: "hub-note", role: "status" });
    const addWalletBtn = h("button", { class: "primary", text: t("Add"), onclick: () => void walletRun([...settings.wallets, { kind: network.value, address: address.value.trim(), label: labelInput.value.trim() }]) });

    clear(portfolioCard);
    portfolioCard.append(
      intro,
      divider(),
      row(t("Exchange"), null, exchangeControls),
      ...(privateKey.hidden ? [] : [divider(), privateKey]),
      divider(),
      row(
        t("My wallet"),
        walletStatus,
        h("div", { style: "display:flex;align-items:center;gap:8px" }, network, address, labelInput, addWalletBtn),
      ),
      ...walletRows,
    );
  }
  return [container];
}
