import { Bridge } from "../core/bridge";
import { h, clear } from "../views/dom";
import { t } from "../i18n/i18n";
import { card, divider, label, row } from "../hub/ui";

export function marketsSection(): HTMLElement[] {
  const container = h("div", { style: "display:flex;flex-direction:column;gap:18px" });
  const body = h("div", { class: "hub-note", text: t("Loading…") });
  const intro = h("div", {
    class: "hub-note",
    text: t("Public prices from the exchange: no account, no key. Read every minute, only while the pill is on."),
  });
  const marketsCard = card(intro, divider(), body);
  container.append(label("Crypto"), marketsCard);

  void Bridge.marketPrefs().then((prefs) => {
    clear(body);
    if (!prefs) { body.textContent = t("Error"); return; }
    const exchange = h("select", { class: "hub-select", "aria-label": t("Exchange") },
      h("option", { value: "coinbase", text: "Coinbase", selected: prefs.exchange === "coinbase" }),
      h("option", { value: "okx", text: "OKX", selected: prefs.exchange === "okx" }));
    const currency = h("select", { class: "hub-select", "aria-label": t("Currency") }, ...["EUR", "USD"].map((value) => h("option", { value, text: value, selected: prefs.currency === value })));
    const coins = h("input", { class: "hub-input", value: prefs.coins.join(", "), "aria-label": t("Coins (BTC, ETH, SOL…)"), maxlength: 128, spellcheck: "false", style: "width:220px" });
    const alerts = h("input", { type: "checkbox", checked: prefs.alerts });
    const percent = h("input", { class: "hub-input", type: "number", value: String(prefs.alertPercent), min: "0.1", max: "100", step: "0.1", style: "width:75px", "aria-label": "%" });
    const status = h("span", { class: "hub-note", role: "status" });
    const save = h("button", { class: "primary", text: t("Save"), onclick: async () => {
      save.disabled = true; status.textContent = "";
      try {
        await Bridge.marketSave({ exchange: exchange.value as "coinbase" | "okx", currency: currency.value as "EUR" | "USD",
          coins: coins.value.split(/[\s,;]+/).filter(Boolean), alerts: alerts.checked, alertPercent: Number(percent.value) });
        status.textContent = t("Done");
      } catch (error) { status.textContent = String(error); }
      finally { save.disabled = false; }
    } });

    clear(marketsCard);
    marketsCard.append(
      intro,
      divider(),
      row(t("Exchange"), null, h("div", { style: "display:flex;align-items:center;gap:12px" }, exchange, h("span", { class: "hub-note", text: t("Currency") }), currency)),
      divider(),
      row(t("Coins (BTC, ETH, SOL…)"), null, coins),
      divider(),
      row(t("Alert me when a coin moves {0} %", { 0: "" }), null, h("div", { style: "display:flex;align-items:center;gap:8px" }, alerts, percent)),
      divider(),
      row("", null, h("div", { style: "display:flex;align-items:center;gap:10px" }, status, save)),
    );
  });
  return [container];
}
