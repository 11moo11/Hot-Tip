// Converter chip wiring against a tiny fake DOM:  node tests/chip.test.js
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "hot-tip.uc.js"), "utf8");
const logic = src.slice(src.indexOf("// <logic>"), src.indexOf("// </logic>"));
const a = src.indexOf("  const HTML_NS");
const regionSrc = src.slice(a, src.indexOf("  function onClear(msg)")).replace(/  function summonText[\s\S]*$/, "");

class El {
  constructor(tag) { this.tag = tag; this.children = []; this.attrs = {}; this.className = ""; this.style = { setProperty() {} }; this.parent = null; this._text = ""; this.offsetWidth = 200; this.offsetHeight = 36; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  remove() { if (this.parent) { this.parent.children = this.parent.children.filter((x) => x !== this); this.parent = null; } }
  get isConnected() { return !!this.parent || this.tag === "root"; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  removeAttribute(k) { delete this.attrs[k]; }
  addEventListener() {}
  set textContent(v) { this._text = v; if (v === "") this.children.forEach((c) => (c.parent = null)), (this.children = []); }
  get textContent() { return this._text; }
  querySelector(sel) { const cls = sel.replace(/^\./, ""); const walk = (n) => { for (const c of n.children) { if ((" " + c.className + " ").includes(" " + cls + " ")) return c; const r = walk(c); if (r) return r; } return null; }; return walk(this); }
  chips() { return this.children.filter((c) => c.className.includes("hot-tip-conv")); }
  seps() { return this.children.filter((c) => c.className === "hot-tip-sep"); }
}

let failed = 0;
const ok = (l, c) => { console.log((c ? "PASS" : "FAIL") + "  " + l); if (!c) failed++; };
const tick = () => new Promise((r) => setTimeout(r, 0));

function setup({ prefs = {}, str = {}, fetchImpl, region = "en-US" } = {}) {
  const num = Object.assign({ convertMoney: true, convertUnits: true, unitSystem: 0, pinSearch: true, pinCopy: true }, prefs);
  const text = Object.assign({ targetCurrency: "EUR", ids: "" }, str);
  const root = new El("root");
  const logs = [];
  let fetches = 0;
  const env = {
    clamp: (v, lo, hi) => Math.min(hi, Math.max(lo, v)),
    document: { createElementNS: (ns, tag) => new El(tag), documentElement: root },
    pref: (n) => num[n],
    strPref: (n, d) => (n in text ? text[n] : d === undefined ? "" : d),
    log: (m, f) => logs.push(m),
    TEXT_ROOT: "t.", TIP_ID_UNUSED: 1,
    FLAG_ITEMS: { pinSearch: "context-searchselect", pinCopy: "context-copy" },
    Services: { locale: { regionalPrefsLocales: [region], appLocaleAsBCP47: region } },
    navigator: { language: region },
    fetch: async (...args) => { fetches++; return fetchImpl(...args); },
    AbortController, setTimeout, clearTimeout, Date,
    onTipClick: () => {},
  };
  const body = logic + "\n" + regionSrc + "\nreturn { ensureTip, showTip, getRates, getTip: () => tip, getCurrent: () => current };";
  const api = new Function(...Object.keys(env), body)(...Object.values(env));
  return { api, root, logs, fetches: () => fetches };
}
const okRates = async () => ({ json: async () => ({ result: "success", rates: { USD: 1, EUR: 0.9, GBP: 0.8 } }) });
const browser = { fullZoom: 1, getBoundingClientRect: () => ({ left: 0, top: 100, right: 1000, bottom: 800 }) };
const rect = { x: 400, y: 400, w: 100, h: 20 };

(async () => {
  // measurement: immediate chip
  let t = setup({ fetchImpl: okRates });
  t.api.showTip("a 5 km run", rect, browser);
  let tip = t.api.getTip();
  let chips = tip.chips();
  ok("a measurement adds a chip next to the pins", chips.length === 1);
  ok("the chip shows the converted value and carries a copy value", chips[0].querySelector("hot-tip-label").textContent === "≈ 3.11 mi" && chips[0].getAttribute("hot-tip-copy") === "3.11 mi");
  ok("it is separated from the pins and the tooltip is visible", tip.seps().length === 2 && tip.hasAttribute("hot-tip-visible"));
  ok("no network request for a measurement", t.fetches() === 0);

  // no conversion: no chip, no fetch
  t = setup({ fetchImpl: okRates });
  t.api.showTip("just some words", rect, browser);
  ok("plain text gets no chip", t.api.getTip().chips().length === 0 && t.fetches() === 0);

  // already in target system
  t = setup({ fetchImpl: okRates });
  t.api.showTip("5 miles", rect, browser);
  ok("a value already in your system gets no chip", t.api.getTip().chips().length === 0);

  // money: placeholder then result
  t = setup({ fetchImpl: okRates });
  t.api.showTip("It costs $25 total", rect, browser);
  tip = t.api.getTip();
  let chip = tip.chips()[0];
  ok("money shows a placeholder first", chip && chip.querySelector("hot-tip-label").textContent === "≈ …" && !chip.getAttribute("hot-tip-copy"));
  await tick(); await tick();
  ok("then the converted amount", chip.querySelector("hot-tip-label").textContent === "≈ €22.50" && chip.getAttribute("hot-tip-copy") === "€22.50");
  ok("exactly one rates request", t.fetches() === 1);
  t.api.showTip("again $40", rect, browser);
  await tick(); await tick();
  ok("rates are cached for the next selection", t.fetches() === 1 && t.api.getTip().chips()[0].querySelector("hot-tip-label").textContent === "≈ €36.00");

  // money in the target currency
  t = setup({ fetchImpl: okRates });
  t.api.showTip("€25", rect, browser);
  ok("money already in the target currency gets no chip", t.api.getTip().chips().length === 0 && t.fetches() === 0);

  // failure removes the chip and its separator
  t = setup({ fetchImpl: async () => { throw new Error("offline"); } });
  t.api.showTip("$25", rect, browser);
  tip = t.api.getTip();
  const sepsBefore = tip.seps().length;
  await tick(); await tick();
  ok("a failed rate lookup removes the chip and its separator", tip.chips().length === 0 && tip.seps().length === sepsBefore - 1);
  ok("the failure is logged", t.logs.some((l) => /unavailable/.test(l)));

  // unknown currency
  t = setup({ str: { targetCurrency: "XYZ" }, fetchImpl: okRates });
  t.api.showTip("$25", rect, browser);
  await tick(); await tick();
  ok("a currency the service doesn't know removes the chip", t.api.getTip().chips().length === 0);

  // stale rates for an older selection are ignored
  let release;
  t = setup({ fetchImpl: () => new Promise((r) => { release = () => r({ json: async () => ({ result: "success", rates: { USD: 1, EUR: 0.9 } }) }); }) });
  t.api.showTip("$25", rect, browser);
  const oldChip = t.api.getTip().chips()[0];
  t.api.showTip("plain text now", rect, browser);
  release(); await tick(); await tick();
  ok("late rates for an old selection don't touch the new tooltip", t.api.getTip().chips().length === 0 && oldChip.querySelector("hot-tip-label").textContent === "≈ …");

  // settings
  t = setup({ prefs: { convertMoney: false }, fetchImpl: okRates });
  t.api.showTip("$25", rect, browser);
  ok("money conversion can be turned off", t.api.getTip().chips().length === 0 && t.fetches() === 0);
  t = setup({ prefs: { convertUnits: false }, fetchImpl: okRates });
  t.api.showTip("5 km", rect, browser);
  ok("measurement conversion can be turned off", t.api.getTip().chips().length === 0);
  t = setup({ prefs: { unitSystem: 1 }, fetchImpl: okRates });
  t.api.showTip("5 miles", rect, browser);
  ok("choosing Metric converts miles", t.api.getTip().chips()[0].querySelector("hot-tip-label").textContent === "≈ 8.05 km");
  t = setup({ region: "de-DE", fetchImpl: okRates });
  t.api.showTip("5 miles", rect, browser);
  ok("Auto uses the system region (Germany: metric) and its number format", t.api.getTip().chips()[0].querySelector("hot-tip-label").textContent === "≈ 8,05 km");
  t = setup({ str: { targetCurrency: "Auto" }, region: "en-GB", fetchImpl: okRates });
  t.api.showTip("$100", rect, browser);
  await tick(); await tick();
  ok("Auto currency follows the region (UK: GBP)", /^≈ £80\.00$/.test(t.api.getTip().chips()[0].querySelector("hot-tip-label").textContent));

  // no pins: chip alone still shows; nothing at all returns null
  t = setup({ prefs: { pinSearch: false, pinCopy: false }, fetchImpl: okRates });
  t.api.showTip("5 km", rect, browser);
  ok("with every pin off, a conversion still shows on its own", t.api.getTip() && t.api.getTip().chips().length === 1 && t.api.getTip().seps().length === 0);
  t = setup({ prefs: { pinSearch: false, pinCopy: false }, fetchImpl: okRates });
  t.api.showTip("hello", rect, browser);
  ok("with every pin off and nothing to convert, nothing shows", t.api.getTip() === null || !t.api.getTip().hasAttribute("hot-tip-visible"));

  process.exit(failed ? 1 : 0);
})();
