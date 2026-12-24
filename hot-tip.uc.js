// ==UserScript==
// @name         Hot Tip
// @description  Select text and a small tooltip offers Search (default engine, in Glance) and Copy.
// @include      main
// ==/UserScript==

(function () {
  "use strict";

  // ---- Settings -------------------------------------------------------------------------------
  // Every setting lives in about:config under zen.hottip.<name> and on the Sine settings page
  // (preferences.json). Prefs are read at the moment of use, so changes apply live.
  const PREF_ROOT = "zen.hottip.";
  const DEFAULTS = {
    debug: false,       // verbose logging to the Browser Console and a log file on the Desktop
    logToFile: true,    // with debug on: also write HotTip_log.txt on the Desktop
    minLength: 2,       // characters; shorter selections get no tooltip
    maxLength: 500,     // characters; longer selections get no tooltip
    fallbackToTab: true, // open a normal tab if Glance can't be used
    // Hot Tips: the buttons on the tooltip. Each maps to a right-click menu item id in FLAG_ITEMS below.
    pinSearch: true,
    pinCopy: true,
    pinSelectAll: false,
    pinTranslate: false,
    pinLookUp: false,
    pinPrint: false,
    pinPrivateSearch: false,
    pinCut: false,
    pinPaste: false,
    pinViewSource: false,
    pinScreenshot: false,
    // Converters: a chip next to the Hot Tips, only when the selection contains money or a measurement.
    convertMoney: true,
    convertUnits: true,
    sumNumbers: true,   // add up a selection of several plain numbers
    unitSystem: 0,      // 0 = Auto (from the system region), 1 = Metric, 2 = Imperial
  };
  const FLAG_ITEMS = {
    pinSearch: "context-searchselect",
    pinCopy: "context-copy",
    pinSelectAll: "context-selectall",
    pinTranslate: "context-translate-selection",
    pinLookUp: "context-look-up",
    pinPrint: "context-print-selection",
    pinPrivateSearch: "context-searchselect-private",
    pinCut: "context-cut",
    pinPaste: "context-paste",
    pinViewSource: "context-viewpartialsource-selection",
    pinScreenshot: "context-take-screenshot",
  };

  // Text settings live in their own namespaces (the settings validator only knows booleans and integers under
  // PREF_ROOT). zen.hottip-pins.ids: comma-separated right-click menu item ids typed on the settings page.
  // zen.hottip-text.holdKey ("Summon key"): the key(s) to hold while selecting, empty = always show.
  // zen.hottip-text.targetCurrency: currency to convert money into; "Auto" = the system region's currency.
  // zen.hottip-text.recallKey ("Re-summon key"): key(s) that bring the tooltip back for a selection that is still
  // there (e.g. after closing Glance); "Same as summon" (the default) means use the summon key.
  const PINS_ROOT = "zen.hottip-pins.";
  const TEXT_ROOT = "zen.hottip-text.";

  const P = Services.prefs;

  // Give every setting a default so the settings page and about:config show the real values.
  (function registerDefaults() {
    const branch = P.getDefaultBranch("");
    for (const [name, def] of Object.entries(DEFAULTS)) {
      try {
        if (typeof def === "boolean") branch.setBoolPref(PREF_ROOT + name, def);
        else branch.setIntPref(PREF_ROOT + name, def);
      } catch (e) {}
    }
  })();

  (function registerPinDefaults() {
    const branch = P.getDefaultBranch("");
    try { branch.setStringPref(PINS_ROOT + "ids", ""); } catch (e) {}
    try { branch.setStringPref(TEXT_ROOT + "holdKey", ""); } catch (e) {}
    try { branch.setStringPref(TEXT_ROOT + "recallKey", "Same as summon"); } catch (e) {}
    try { branch.setStringPref(TEXT_ROOT + "targetCurrency", "Auto"); } catch (e) {}
  })();
  function strPref(name, def, root) {
    try {
      if (P.getPrefType((root || PINS_ROOT) + name) === P.PREF_STRING) return P.getStringPref((root || PINS_ROOT) + name);
    } catch (e) {}
    return def === undefined ? "" : def;
  }

  // Read a setting; tolerant of the pref having been stored as another type; falls back to the default.
  function pref(name) {
    const def = DEFAULTS[name];
    const full = PREF_ROOT + name;
    try {
      const type = P.getPrefType(full);
      if (typeof def === "boolean") {
        if (type === P.PREF_BOOL) return P.getBoolPref(full);
        if (type === P.PREF_STRING) return P.getStringPref(full) === "true";
        if (type === P.PREF_INT) return P.getIntPref(full) !== 0;
      } else {
        let v = NaN;
        if (type === P.PREF_INT) v = P.getIntPref(full);
        else if (type === P.PREF_STRING) v = parseInt(P.getStringPref(full), 10);
        if (Number.isFinite(v)) return v;
      }
    } catch (e) {}
    return def;
  }

  // ---- Logging --------------------------------------------------------------------------------
  // force = true also logs to the console when debug is off (startup and error lines). The Desktop log file
  // is only written while debug is on.
  let logCount = 0;
  const LOG_FILE = (() => {
    try {
      return PathUtils.join(Services.dirsvc.get("Desk", Ci.nsIFile).path, "HotTip_log.txt");
    } catch (e) {
      return null;
    }
  })();
  function log(msg, force) {
    const debug = pref("debug");
    if (!force && !debug) return;
    if (++logCount > 5000) return; // keep it readable
    const line = "[Hot Tip] " + msg;
    try { console.log(line); } catch (e) {}
    if (LOG_FILE && debug && pref("logToFile")) {
      try {
        IOUtils.writeUTF8(LOG_FILE, new Date().toISOString() + " " + line + "\n", { mode: "appendOrCreate" });
      } catch (e) {}
    }
  }

  // ---- Logic you can test without the browser ---------------------------------------------------
  // Keep pure functions inside these markers; tests/logic.test.js runs them in node.
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // <logic>
  // Collapse whitespace ("foo\n  bar" -> "foo bar"). Used for the search query and the length check only;
  // Copy puts the raw selection on the clipboard.
  function cleanQuery(raw) {
    return String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
  }

  // Should a selection of this text get a tooltip?
  function isShowable(raw, minLength, maxLength) {
    const q = cleanQuery(raw);
    return q.length >= Math.max(1, minLength) && q.length <= maxLength;
  }

  // Where to put the tooltip. anchor = selection rect, tip = tooltip size, view = visible web content area
  // (all in the same coordinate space). Prefers above the selection, flips below if there is no room.
  function computePlacement(anchor, tip, view, gap, margin) {
    const top0 = clamp(anchor.y, view.top, view.bottom);
    const bottom0 = clamp(anchor.y + anchor.h, view.top, view.bottom);
    const cx = anchor.x + anchor.w / 2;
    const maxLeft = Math.max(view.left + margin, view.right - tip.w - margin);
    const left = clamp(cx - tip.w / 2, view.left + margin, maxLeft);
    let top = top0 - gap - tip.h;
    let below = false;
    if (top < view.top + margin) {
      below = true;
      top = bottom0 + gap;
    }
    const maxTop = Math.max(view.top + margin, view.bottom - tip.h - margin);
    top = clamp(top, view.top + margin, maxTop);
    const arrowX = clamp(cx - left, 16, Math.max(16, tip.w - 16));
    return { left, top, below, arrowX };
  }

  // Data for gZenGlanceManager.openGlance. Zen measures the origin point in the content viewport (the browser
  // element's own origin), so subtract the browser's top-left from the selection's centre. Width and height are
  // deliberately 0: with a size Zen takes a snapshot of that rect (built for link elements), and if that fails the
  // Glance never opens. With 0 it just animates out of the point, like Zen's own "search in Glance".
  function buildGlanceData(url, anchor, browserRect, principal) {
    return {
      url,
      clientX: anchor.x + anchor.w / 2 - browserRect.left,
      clientY: anchor.y + anchor.h / 2 - browserRect.top,
      width: 0,
      height: 0,
      triggeringPrincipal: principal
    };
  }

  // ---- Pinned right-click items ----
  // Search and Copy are just the first two Hot Tips (on by default); the rest come from the same list.
  const KNOWN_LABELS = {
    "context-searchselect": "Search",
    "context-copy": "Copy",
    "context-selectall": "Select All",
    "context-translate-selection": "Translate",
    "context-look-up": "Look Up",
    "context-print-selection": "Print Selection",
    "context-searchselect-private": "Search Private",
    "context-cut": "Cut",
    "context-paste": "Paste",
    "context-take-screenshot": "Screenshot",
    "context-viewpartialsource-selection": "View Selection Source"
  };

  // Ids typed by a person: separated by commas, spaces, semicolons or new lines; junk is dropped.
  function parseIds(text) {
    return String(text == null ? "" : text)
      .split(/[\s,;]+/)
      .filter((x) => /^[A-Za-z0-9_.:-]+$/.test(x));
  }

  // Quick-pick ids first, then typed ones; no duplicates.
  function pinnedList(flagIds, text) {
    const out = [];
    for (const id of [...flagIds, ...parseIds(text)]) {
      if (!out.includes(id)) out.push(id);
    }
    return out;
  }

  // Put the shown Hot Tips in the user's order. `text` is a comma-separated list of names ("search, select all") or
  // right-click item ids; `aliases` maps a normalised name (lower case, letters and digits only) to an item id.
  // Listed items that are on come first in the listed order; everything else keeps its place after them.
  function orderPins(ids, text, aliases) {
    const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");
    const wanted = [];
    for (const tok of String(text == null ? "" : text).split(/[,;\n]+/)) {
      const t = tok.trim();
      if (!t) continue;
      const id = ids.includes(t) ? t : ids.find((i) => norm(i) === norm(t)) || (aliases && aliases[norm(t)]);
      if (id && ids.includes(id) && !wanted.includes(id)) wanted.push(id);
    }
    return [...wanted, ...ids.filter((i) => !wanted.includes(i))];
  }

  // "alt", "ctrl+shift", "cmd", "alt+z" ... -> { mods: {alt, ctrl, meta, shift}, keys: [other keys] }.
  function parseBinding(text) {
    const mods = { alt: false, ctrl: false, meta: false, shift: false };
    const keys = [];
    for (const t of String(text == null ? "" : text).toLowerCase().split(/[\s+,]+/)) {
      if (!t) continue;
      if (["alt", "option", "opt"].includes(t)) mods.alt = true;
      else if (["ctrl", "control"].includes(t)) mods.ctrl = true;
      else if (["meta", "cmd", "command", "super", "win", "windows"].includes(t)) mods.meta = true;
      else if (t === "shift") mods.shift = true;
      else keys.push(t === "space" ? " " : t);
    }
    return { mods, keys };
  }

  // Is everything the binding asks for held? Extra keys being held don't matter; an empty binding always matches.
  function bindingMatches(binding, state) {
    const m = (state && state.mods) || {};
    const k = (state && state.keys) || [];
    for (const name of Object.keys(binding.mods)) if (binding.mods[name] && !m[name]) return false;
    for (const key of binding.keys) if (!k.includes(key)) return false;
    return true;
  }

  function isEmptyBinding(b) {
    return !b.keys.length && !Object.values(b.mods).some(Boolean);
  }

  // The re-summon setting: empty or anything starting with "same" ("Same as summon") means the summon key.
  function resolveRecall(recallText, summonText) {
    const t = String(recallText == null ? "" : recallText).trim();
    if (!t || /^same\b/i.test(t)) return String(summonText == null ? "" : summonText);
    return t;
  }

  // The toggle key works on a *tap*: pressed and let go again quickly, with nothing else in between. That way it can
  // be the same key as the summon key (which is held while dragging), and Cmd+C or Alt+Tab never flip anything.
  // Self-contained because it is also copied into the page's frame script.
  function makeTapDetector(now) {
    const MOD_NAMES = { alt: "alt", control: "ctrl", meta: "meta", os: "meta", shift: "shift" };
    let chord = null;
    let pointerDown = false;
    return {
      down(e) {
        if (e.repeat) return;
        const key = String(e.key).toLowerCase();
        if (!chord || now() - chord.at > 500) {
          chord = { mods: { alt: false, ctrl: false, meta: false, shift: false }, keys: [], at: now(), spoiled: pointerDown };
        }
        chord.mods.alt = chord.mods.alt || !!e.altKey;
        chord.mods.ctrl = chord.mods.ctrl || !!e.ctrlKey;
        chord.mods.meta = chord.mods.meta || !!e.metaKey;
        chord.mods.shift = chord.mods.shift || !!e.shiftKey;
        if (MOD_NAMES[key]) chord.mods[MOD_NAMES[key]] = true;
        else if (!chord.keys.includes(key)) chord.keys.push(key);
      },
      // The first release ends the tap; returns { mods, keys, since } if it was a clean one, else null.
      up() {
        const c = chord;
        chord = null;
        if (!c || c.spoiled || now() - c.at > 500) return null;
        return { mods: c.mods, keys: c.keys, since: now() - c.at };
      },
      press() { pointerDown = true; if (chord) chord.spoiled = true; },
      release() { pointerDown = false; if (chord) chord.spoiled = true; },
      spoil() { if (chord) chord.spoiled = true; },
      reset() { chord = null; pointerDown = false; }
    };
  }

  // Unlike the summon key, a tap has to be exactly the binding: nothing missing and nothing extra.
  function tapMatches(binding, chord) {
    for (const name of Object.keys(binding.mods)) if (binding.mods[name] !== !!chord.mods[name]) return false;
    return binding.keys.length === chord.keys.length && binding.keys.every((k) => chord.keys.includes(k));
  }

  // What a tap of the toggle key does. off: Hot Tip is switched off; up: the tooltip is on screen (or was until this
  // very key press); hasSelection: the page has text selected.
  function toggleAction(off, up, hasSelection) {
    if (off) return "on";
    if (up) return "off";
    return hasSelection ? "show" : "off";
  }

  // Button text for a pinned id: a label saved at pin time, else a known name, else made from the id.
  function labelFor(id, saved) {
    let l = (saved && saved[id]) || KNOWN_LABELS[id];
    if (!l) {
      l = id.replace(/^context-/, "").replace(/[-_.:]+/g, " ").trim();
      l = l.charAt(0).toUpperCase() + l.slice(1);
    }
    return l.length > 24 ? l.slice(0, 23) + "\u2026" : l;
  }

  // ---- Converters: money and measurements ----
  const CURRENCY_SYMBOLS = {
    "US$": "USD", "CA$": "CAD", "C$": "CAD", "AU$": "AUD", "A$": "AUD", "NZ$": "NZD", "HK$": "HKD", "S$": "SGD",
    "MX$": "MXN", "R$": "BRL", "$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "￥": "JPY",
    "₹": "INR", "₩": "KRW", "₽": "RUB", "₺": "TRY", "₪": "ILS", "฿": "THB",
    "₫": "VND", "₴": "UAH", "₱": "PHP", "zł": "PLN", "Kč": "CZK"
  };
  const CURRENCY_WORDS = { euro: "EUR", euros: "EUR", dollar: "USD", dollars: "USD", yen: "JPY" };
  const CURRENCY_CODES = ("USD EUR GBP JPY CNY CAD AUD NZD CHF SEK NOK DKK PLN CZK HUF TRY RUB INR KRW BRL MXN ZAR " +
    "SGD HKD THB IDR MYR PHP ILS AED SAR VND UAH TWD ARS CLP COP EGP NGN PKR BDT RON BGN ISK KES MAD QAR KWD").split(" ");
  const REGION_CURRENCY = {
    US: "USD", GB: "GBP", CA: "CAD", AU: "AUD", NZ: "NZD", JP: "JPY", CN: "CNY", IN: "INR", KR: "KRW", BR: "BRL",
    MX: "MXN", CH: "CHF", SE: "SEK", NO: "NOK", DK: "DKK", PL: "PLN", CZ: "CZK", HU: "HUF", TR: "TRY", RU: "RUB",
    ZA: "ZAR", SG: "SGD", HK: "HKD", TH: "THB", ID: "IDR", MY: "MYR", PH: "PHP", IL: "ILS", AE: "AED", SA: "SAR",
    VN: "VND", UA: "UAH", TW: "TWD", AR: "ARS", CL: "CLP", CO: "COP", EG: "EGP", NG: "NGN", PK: "PKR", BD: "BDT",
    RO: "RON", BG: "BGN", IS: "ISK", KE: "KES", MA: "MAD", QA: "QAR", KW: "KWD",
    DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR", BE: "EUR", AT: "EUR", PT: "EUR", IE: "EUR", FI: "EUR",
    GR: "EUR", SK: "EUR", SI: "EUR", LT: "EUR", LV: "EUR", EE: "EUR", LU: "EUR", MT: "EUR", CY: "EUR", HR: "EUR"
  };
  const IMPERIAL_REGIONS = ["US", "LR", "MM"];

  function regionOf(tag) {
    try {
      return new Intl.Locale(tag).maximize().region || "US";
    } catch (e) {
      return "US";
    }
  }
  // "Auto" (or empty or junk) -> the currency of the user's region; otherwise a 3-letter code.
  function resolveTargetCurrency(setting, region) {
    const t = String(setting == null ? "" : setting).trim();
    if (/^[A-Za-z]{3}$/.test(t) && !/^auto$/i.test(t)) return t.toUpperCase();
    return REGION_CURRENCY[region] || "USD";
  }
  // 0 = Auto (from the region), 1 = Metric, 2 = Imperial.
  function resolveSystem(setting, region) {
    if (setting === 1) return "metric";
    if (setting === 2) return "imperial";
    return IMPERIAL_REGIONS.includes(region) ? "imperial" : "metric";
  }

  // "1,234.56", "1.234,56", "1 234,56" (nbsp), "1,5", "25" -> a number (NaN if it isn't one).
  function parseNumber(raw) {
    let s = String(raw).replace(/[  \s]/g, "");
    const hasC = s.includes(",");
    const hasD = s.includes(".");
    if (hasC && hasD) {
      const dec = s.lastIndexOf(",") > s.lastIndexOf(".") ? "," : ".";
      const grp = dec === "," ? "." : ",";
      s = s.split(grp).join("").replace(dec, ".");
    } else if (hasC) {
      s = /^-?\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, "") : s.replace(",", ".");
    } else if (hasD && /^-?\d{1,3}(\.\d{3}){2,}$/.test(s)) {
      s = s.replace(/\./g, "");
    }
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : NaN;
  }

  const MONEY_NUM = "(?:\\d{1,3}(?:[,\\u00a0\\u202f]\\d{3})+(?:\\.\\d+)?|\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+(?:[.,]\\d+)?)";
  const MONEY_MULT = "(?:\\s?(thousand|million|billion|bn|[kKmMB])(?![A-Za-z]))?";
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const SYM_RE = Object.keys(CURRENCY_SYMBOLS).sort((a, b) => b.length - a.length).map(esc).join("|");
  const CODE_RE = CURRENCY_CODES.join("|");
  const MONEY_PREFIX = new RegExp("(" + SYM_RE + "|\\b(?:" + CODE_RE + "))\\s?(" + MONEY_NUM + ")" + MONEY_MULT, "g");
  const MONEY_SUFFIX = new RegExp(
    "(?<![\\w.,])(" + MONEY_NUM + ")" + MONEY_MULT + "[ \\u00a0]?(" + SYM_RE + "|(?:" + CODE_RE + ")\\b|[Ee]uros?\\b|[Dd]ollars?\\b|[Yy]en\\b)", "g");
  const MULT = { k: 1e3, K: 1e3, thousand: 1e3, m: 1e6, M: 1e6, million: 1e6, bn: 1e9, B: 1e9, billion: 1e9 };

  function codeFor(token) {
    return CURRENCY_SYMBOLS[token] || (CURRENCY_CODES.includes(token) ? token : CURRENCY_WORDS[token.toLowerCase()]);
  }

  // First money amount in the text: { index, amount, code } or null. "$" means US dollars.
  // Every money amount in the text, in order: [{ index, end, amount, code }]. A number matched by both a leading and
  // a trailing currency ("£14.00 GBP") is counted once.
  function findAllMoney(text) {
    const s = String(text == null ? "" : text);
    const found = [];
    for (const [re, sym, num, mult] of [[MONEY_PREFIX, 1, 2, 3], [MONEY_SUFFIX, 3, 1, 2]]) {
      re.lastIndex = 0;
      for (const m of s.matchAll(re)) {
        const code = codeFor(m[sym]);
        let amount = parseNumber(m[num]);
        if (!code || !Number.isFinite(amount)) continue;
        if (m[mult]) amount *= MULT[m[mult]];
        found.push({ index: m.index, end: m.index + m[0].length, amount, code });
      }
    }
    found.sort((x, y) => x.index - y.index || y.end - x.end);
    const out = [];
    let lastEnd = -1;
    for (const f of found) {
      if (f.index >= lastEnd) {
        out.push(f);
        lastEnd = f.end;
      }
    }
    return out;
  }
  function findMoney(text) {
    return findAllMoney(text)[0] || null;
  }

  // Plain numbers in the text (not parts of words, times, dates or fractions): [{ value, decimals }].
  const NUM_TOKEN = /(?<![\w.:/]|\d-)-?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:[.,]\d+)?)(?![\w:/]|[.,]\d|-\d)/g;
  function findNumbers(text) {
    const out = [];
    for (const m of String(text == null ? "" : text).matchAll(NUM_TOKEN)) {
      const value = parseNumber(m[0]);
      if (!Number.isFinite(value)) continue;
      const str = String(value);
      out.push({ value, decimals: str.includes(".") ? str.split(".")[1].length : 0 });
    }
    return out;
  }
  // Is the selection essentially a list of numbers (a column, or numbers separated by spaces, commas, "+")? Words,
  // brackets and other punctuation mean the numbers are something else: a rating with its review count "4.9 (9)",
  // "page 3 of 12", "4.9 out of 5", "100 - 25". Summing those would give a meaningless total.
  function isNumberList(text) {
    return /^[\s,;+|\u2022\u00b7]*$/.test(String(text == null ? "" : text).replace(NUM_TOKEN, " "));
  }
  // Sum without floating-point dust (19.9 + 14 + 33.9 is 67.80000000000001 in JS): rounded to the most decimals any
  // of the inputs had.
  function sumValues(values, decimalsList) {
    const d = Math.min(8, Math.max(0, ...decimalsList));
    const f = Math.pow(10, d);
    return { total: Math.round(values.reduce((a, v) => a + v, 0) * f) / f, decimals: d };
  }
  function formatPlain(n, decimals, locale) {
    try {
      return new Intl.NumberFormat(locale || "en-US", { minimumFractionDigits: 0, maximumFractionDigits: decimals }).format(n);
    } catch (e) {
      return String(n);
    }
  }

  // rates: units of each currency per 1 USD (the shape the rate service returns).
  function convertMoney(amount, from, to, rates) {
    if (!rates || !rates[from] || !rates[to]) return null;
    return (amount / rates[from]) * rates[to];
  }

  function formatMoney(amount, code, locale) {
    try {
      const digits = ["JPY", "KRW", "VND", "CLP", "ISK"].includes(code) ? 0 : 2;
      return new Intl.NumberFormat(locale || "en-US", {
        style: "currency", currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits
      }).format(amount);
    } catch (e) {
      return amount.toFixed(2) + " " + code;
    }
  }

  // Units: kind, system, and the size of one unit in the kind's base (m, kg, L, m/s).
  const UNITS = {
    mm: ["length", "metric", 0.001], cm: ["length", "metric", 0.01], m: ["length", "metric", 1], km: ["length", "metric", 1000],
    in: ["length", "imperial", 0.0254], ft: ["length", "imperial", 0.3048], yd: ["length", "imperial", 0.9144],
    mi: ["length", "imperial", 1609.344],
    mg: ["mass", "metric", 1e-6], g: ["mass", "metric", 0.001], kg: ["mass", "metric", 1],
    oz: ["mass", "imperial", 0.028349523125], lb: ["mass", "imperial", 0.45359237],
    ml: ["volume", "metric", 0.001], l: ["volume", "metric", 1],
    floz: ["volume", "imperial", 0.0295735295625], qt: ["volume", "imperial", 0.946352946], gal: ["volume", "imperial", 3.785411784],
    kmh: ["speed", "metric", 1 / 3.6], ms: ["speed", "metric", 1], mph: ["speed", "imperial", 0.44704],
    c: ["temp", "metric"], f: ["temp", "imperial"]
  };
  // Spelled-out and symbol forms -> unit key. Symbols are case-sensitive ("5G" must not be grams).
  const UNIT_TOKENS = {
    mm: "mm", millimeter: "mm", millimeters: "mm", millimetre: "mm", millimetres: "mm",
    cm: "cm", centimeter: "cm", centimeters: "cm", centimetre: "cm", centimetres: "cm",
    m: "m", meter: "m", meters: "m", metre: "m", metres: "m", km: "km", kilometer: "km", kilometers: "km", kilometre: "km", kilometres: "km",
    inch: "in", inches: "in", ft: "ft", foot: "ft", feet: "ft", yd: "yd", yard: "yd", yards: "yd", mi: "mi", mile: "mi", miles: "mi",
    mg: "mg", g: "g", gram: "g", grams: "g", kg: "kg", kilogram: "kg", kilograms: "kg", kilo: "kg", kilos: "kg",
    oz: "oz", ounce: "oz", ounces: "oz", lb: "lb", lbs: "lb", pound: "lb", pounds: "lb",
    ml: "ml", mL: "ml", milliliter: "ml", milliliters: "ml", millilitre: "ml", millilitres: "ml",
    L: "l", liter: "l", liters: "l", litre: "l", litres: "l",
    "fl oz": "floz", "fl. oz": "floz", "fl.oz": "floz", gal: "gal", gallon: "gal", gallons: "gal", qt: "qt", quart: "qt", quarts: "qt",
    "km/h": "kmh", kph: "kmh", kmh: "kmh", mph: "mph", "m/s": "ms"
  };
  const MEAS_NUM = "-?(?:\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:[.,]\\d+)?)";
  const UNIT_RE = Object.keys(UNIT_TOKENS).sort((a, b) => b.length - a.length).map((t) => {
    const e = esc(t);
    // spelled-out words may start with a capital letter
    return /^[a-z]{4,}$/.test(t) ? "[" + t[0].toUpperCase() + t[0] + "]" + e.slice(1) : e.replace(/ /g, "\\s?");
  }).join("|");
  const MEAS_GENERIC = new RegExp("(?<![\\w.])(" + MEAS_NUM + ")\\s?(" + UNIT_RE + ")(?![A-Za-z0-9/\\u00b0])", "g");
  const MEAS_TEMP = new RegExp("(?<![\\w.])(" + MEAS_NUM + ")\\s?(?:[\\u00b0\\u00ba\\u02da]\\s?([CF])(?![A-Za-z])|(?:degrees?|deg\\.?)\\s?(Celsius|Fahrenheit|C|F)(?![A-Za-z]))", "gi");
  const MEAS_FTIN = /(?<![\w.])(\d{1,2})\s?(?:'|′|ft\.?|feet|foot)\s?(\d{1,2}(?:\.\d+)?)\s?(?:"|″|”|in\b|inch(?:es)?\b)?/g;

  // First measurement in the text: { index, value, unit } (value in that unit) or null.
  function findMeasurement(text) {
    const s = String(text == null ? "" : text);
    const found = [];
    MEAS_FTIN.lastIndex = 0;
    let m = MEAS_FTIN.exec(s);
    if (m) found.push({ index: m.index, value: Number(m[1]) * 12 + Number(m[2]), unit: "in" });
    for (const t of s.matchAll(MEAS_TEMP)) {
      const v = parseNumber(t[1]);
      const u = (t[2] || t[3] || "").toLowerCase()[0];
      if (Number.isFinite(v) && (u === "c" || u === "f")) { found.push({ index: t.index, value: v, unit: u }); break; }
    }
    for (const g of s.matchAll(MEAS_GENERIC)) {
      const v = parseNumber(g[1]);
      const tok = g[2].replace(/\s+/g, " ");
      const unit = UNIT_TOKENS[tok] || UNIT_TOKENS[tok.toLowerCase()] || UNIT_TOKENS[tok.replace(/ /g, "")];
      if (Number.isFinite(v) && unit) {
        // "1h 56m" and "2m 30s" are durations, not metres.
        if (unit === "m" && (/\d\s?(?:h|hr|hrs|hours?)\s?$/i.test(s.slice(0, g.index)) || /^\s?\d+\s?(?:s|secs?|seconds?)(?![A-Za-z])/i.test(s.slice(g.index + g[0].length)))) continue;
        found.push({ index: g.index, value: v, unit }); break;
      }
    }
    if (!found.length) return null;
    found.sort((a, b) => a.index - b.index);
    return found[0];
  }

  function formatNumber(n, locale) {
    const a = Math.abs(n);
    const digits = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3;
    return Number(n.toFixed(digits)).toLocaleString(locale || "en-US", { maximumFractionDigits: digits });
  }

  // Convert into the target system when the value is in the other one; null if it already is in the target system.
  // Returns { text } such as "3.1 mi" or "22.2°C".
  function convertMeasurement(meas, system, locale) {
    const u = UNITS[meas.unit];
    if (!u || u[1] === system) return null;
    if (u[0] === "temp") {
      const out = meas.unit === "c" ? meas.value * 9 / 5 + 32 : (meas.value - 32) * 5 / 9;
      return { text: Number(out.toFixed(1)).toLocaleString(locale || "en-US", { maximumFractionDigits: 1 }) + (meas.unit === "c" ? "°F" : "°C") };
    }
    const base = meas.value * u[2];
    let value, label;
    const kind = u[0];
    if (system === "imperial") {
      if (kind === "length") [value, label] = base >= 1000 ? [base / 1609.344, "mi"] : base >= 0.6 ? [base / 0.3048, "ft"] : [base / 0.0254, "in"];
      else if (kind === "mass") [value, label] = base >= 0.45 ? [base / 0.45359237, "lb"] : [base / 0.028349523125, "oz"];
      else if (kind === "volume") [value, label] = base >= 3.785 ? [base / 3.785411784, "gal"] : [base / 0.0295735295625, "fl oz"];
      else [value, label] = [base / 0.44704, "mph"];
    } else {
      if (kind === "length") [value, label] = base >= 1000 ? [base / 1000, "km"] : base >= 1 ? [base, "m"] : base >= 0.01 ? [base * 100, "cm"] : [base * 1000, "mm"];
      else if (kind === "mass") [value, label] = base >= 1 ? [base, "kg"] : [base * 1000, "g"];
      else if (kind === "volume") [value, label] = base >= 1 ? [base, "L"] : [base * 1000, "mL"];
      else [value, label] = [base * 3.6, "km/h"];
    }
    return { text: formatNumber(value, locale) + " " + label };
  }

  // What to show for a selection: a list of chips, possibly empty.
  //   { type: "static", text, copy }                 -> ready now
  //   { type: "money", items: [{ amount, code }], to, prefix }  -> needs exchange rates (see moneyResult)
  // Money wins over a measurement when it comes first. Several amounts in one currency are added up (and the total
  // converted); amounts in different currencies are never added together. With no money or measurement, a selection
  // that is just a list of numbers is added up.
  // opts: { money, units, sums, currency (target code), system ("metric"|"imperial"), locale }
  function pickConversions(text, opts) {
    const moneyAll = opts.money ? findAllMoney(text) : [];
    const meas = opts.units ? findMeasurement(text) : null;
    const money = moneyAll[0];
    if (money && (!meas || money.index <= meas.index)) {
      // Amounts are only ever added within one currency. Adding across currencies would be a guess, and it double
      // counts the common case of one price shown twice ("£67.80 ($84.75)"). So: group by currency, give each group of
      // two or more its total, and convert each group's total on its own. At most three currencies are shown.
      const groups = new Map();
      for (const m of moneyAll) {
        if (!groups.has(m.code)) groups.set(m.code, []);
        groups.get(m.code).push(m.amount);
      }
      const chips = [];
      for (const [code, amounts] of Array.from(groups).slice(0, 3)) {
        const { total } = sumValues(amounts, [2]);
        if (amounts.length > 1) {
          const shown = formatMoney(total, code, opts.locale);
          chips.push({ type: "static", text: "\u03a3 " + shown, copy: shown });
        }
        if (code !== opts.currency) {
          chips.push({ type: "money", items: [{ amount: total, code }], to: opts.currency, prefix: "\u2248" });
        }
      }
      return chips;
    }
    if (meas) {
      const r = convertMeasurement(meas, opts.system, opts.locale);
      return r ? [{ type: "static", text: "\u2248 " + r.text, copy: r.text }] : [];
    }
    if (opts.sums && isNumberList(text)) {
      const nums = findNumbers(text);
      if (nums.length >= 2) {
        const { total, decimals } = sumValues(nums.map((n) => n.value), nums.map((n) => n.decimals));
        const shown = formatPlain(total, decimals, opts.locale);
        return [{ type: "static", text: "\u03a3 " + shown, copy: shown }];
      }
    }
    return [];
  }

  // Finish a money chip once rates are known: { text, copy } or null. (An item list is supported but the picker only
  // ever sends one amount per chip, since amounts are never added across currencies.)
  function moneyResult(det, rates, locale) {
    let total = 0;
    for (const it of det.items) {
      const v = convertMoney(it.amount, it.code, det.to, rates);
      if (v == null || !Number.isFinite(v)) return null;
      total += v;
    }
    const out = formatMoney(total, det.to, locale);
    return { text: det.prefix + " " + out, copy: out };
  }
  // </logic>

  // ---- Content side -----------------------------------------------------------------------------
  // Page events (mouseup, keyup, scroll) are not visible to chrome code, so a small frame script runs inside each
  // tab's content process and reports the selection back. This function is stringified, so it must not use
  // anything from the surrounding scope. `content`, `addEventListener` and `sendAsyncMessage` are frame-script globals.
  function frameScript(createTap) {
    const MSG_SEL = "hottip:selection";
    const MSG_CLEAR = "hottip:clear";
    let shown = false;
    let timer = null;
    const held = new Set(); // keys currently down (lower-case e.key), for the "hold a key" setting
    let ctx = null; // the last reported selection: { win, el, x, y } so a context menu can be opened on it

    // The frame the event happened in (so selections inside same-process iframes work too).
    function winOf(e) {
      try {
        return (e && e.target && (e.target.ownerGlobal || (e.target.ownerDocument && e.target.ownerDocument.defaultView))) || content;
      } catch (err) {
        return content;
      }
    }

    // Where the tooltip should point: horizontally the mean of the selected text's own boxes (weighted by area), and
    // vertically spanning them. The range's bounding box alone can be far wider than what is highlighted (a selection
    // that starts in a neighbouring table cell, say), which would aim the tooltip at empty space.
    function selectionRect(win, sel) {
      const doc = win.document;
      const rects = [];
      try {
        for (let i = 0; i < sel.rangeCount; i++) {
          const range = sel.getRangeAt(i);
          const root = range.commonAncestorContainer;
          const nodes = [];
          if (root.nodeType === 3) {
            nodes.push(root);
          } else {
            const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */);
            let n;
            let guard = 0;
            while ((n = walker.nextNode()) && guard++ < 3000) {
              if (n.nodeValue && n.nodeValue.trim() && range.intersectsNode(n)) nodes.push(n);
            }
          }
          for (const n of nodes) {
            const r = doc.createRange();
            r.selectNodeContents(n);
            if (n === range.startContainer) r.setStart(n, range.startOffset);
            if (n === range.endContainer) r.setEnd(n, range.endOffset);
            for (const cr of r.getClientRects()) {
              if (cr.width > 0 && cr.height > 0) rects.push({ r: cr, el: n.parentElement });
            }
          }
        }
      } catch (err) {
        rects.length = 0;
      }
      if (!rects.length) {
        const r = sel.getRangeAt(0).getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      }
      // A range can run on through text that is not on screen (clipped, collapsed, off to the side), and that text
      // still has boxes. Prefer boxes that really are visible: their centre lies in the viewport and hits their own
      // element. If none qualify, fall back to the in-viewport ones, then to everything.
      const vw = win.innerWidth || Infinity;
      const vh = win.innerHeight || Infinity;
      const inView = (x) => {
        const cx = x.r.left + x.r.width / 2;
        const cy = x.r.top + x.r.height / 2;
        return cx >= 0 && cy >= 0 && cx <= vw && cy <= vh;
      };
      const painted = (x) => {
        try {
          const cx = x.r.left + x.r.width / 2;
          const cy = x.r.top + x.r.height / 2;
          const hit = doc.elementFromPoint(cx, cy);
          return !!(hit && x.el && (hit === x.el || x.el.contains(hit)));
        } catch (err) {
          return false;
        }
      };
      let use = rects.filter(inView);
      if (!use.length) use = rects;
      if (typeof doc.elementFromPoint === "function") {
        const seen = use.filter(painted);
        if (seen.length) use = seen;
      }
      let area = 0;
      let sx = 0;
      let top = Infinity;
      let bottom = -Infinity;
      for (const { r } of use) {
        const a = r.width * r.height;
        area += a;
        sx += a * (r.left + r.width / 2);
        top = Math.min(top, r.top);
        bottom = Math.max(bottom, r.top + r.height);
      }
      return { x: sx / area, y: top, w: 0, h: bottom - top };
    }

    function read(win) {
      let text = "";
      let rect = null;
      let el2 = null;
      const doc = win.document;
      const el = doc && doc.activeElement;
      // Text fields keep their selection outside the normal Selection API.
      if (el && (el.localName === "textarea" || el.localName === "input")) {
        try {
          if (el.type === "password") return null;
          if (typeof el.selectionStart === "number" && el.selectionStart !== el.selectionEnd) {
            text = el.value.substring(el.selectionStart, el.selectionEnd);
            const r = el.getBoundingClientRect();
            rect = { x: r.left, y: r.top, w: r.width, h: r.height };
            el2 = el;
          }
        } catch (err) {}
      }
      if (!text) {
        const sel = win.getSelection && win.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
        text = sel.toString();
        rect = selectionRect(win, sel);
        const node = sel.focusNode;
        el2 = node && (node.nodeType === 1 ? node : node.parentElement);
      }
      if (!text || !text.trim() || !rect) return null;
      ctx = { win, el: el2, x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
      // Convert from the iframe's viewport to the top-level viewport.
      try {
        let w = win;
        while (w !== w.top && w.frameElement) {
          const fr = w.frameElement.getBoundingClientRect();
          rect.x += fr.left;
          rect.y += fr.top;
          w = w.parent;
        }
      } catch (err) {}
      return { text, rect };
    }

    // extra: { mods, delay } for a gesture that ended later than this event (keyboard selection).
    function report(e, extra) {
      if (timer) content.clearTimeout(timer);
      const mods = (extra && extra.mods) || { alt: !!e.altKey, ctrl: !!e.ctrlKey, meta: !!e.metaKey, shift: !!e.shiftKey };
      const keys = Array.from(held);
      // Let the browser finish updating the selection (double and triple clicks) before reading it.
      timer = content.setTimeout(() => {
        timer = null;
        let info = null;
        try {
          info = read(winOf(e));
        } catch (err) {}
        if (info) {
          shown = true;
          info.mods = mods;
          info.keys = keys;
          sendAsyncMessage(MSG_SEL, info);
        } else if (shown) {
          shown = false;
          sendAsyncMessage(MSG_CLEAR);
        }
      }, (extra && extra.delay) || 20);
    }

    function clear() {
      kbMods = null;
      if (timer) {
        content.clearTimeout(timer);
        timer = null;
      }
      if (shown) {
        shown = false;
        sendAsyncMessage(MSG_CLEAR);
      }
    }

    // Parent asks for the page's real context menu on the selection, so one of its items can be run.
    addMessageListener("hottip:contextmenu", () => {
      try {
        if (!ctx || !ctx.el || !ctx.el.isConnected) {
          sendAsyncMessage("hottip:ctxfail", { why: "no selection target" });
          return;
        }
        const w = ctx.win;
        const x = Math.round(ctx.x);
        const y = Math.round(ctx.y);
        ctx.el.dispatchEvent(new w.MouseEvent("contextmenu", {
          bubbles: true, cancelable: true, composed: true, view: w, button: 2, buttons: 0,
          clientX: x, clientY: y,
          screenX: Math.round((w.mozInnerScreenX || 0) + x), screenY: Math.round((w.mozInnerScreenY || 0) + y)
        }));
      } catch (err) {
        sendAsyncMessage("hottip:ctxfail", { why: String(err) });
      }
    });

    addEventListener("keydown", (e) => { held.add(String(e.key).toLowerCase()); }, true);
    addEventListener("keyup", (e) => { held.delete(String(e.key).toLowerCase()); }, true);
    addEventListener("blur", () => held.clear(), true);

    // Toggle key taps. The browser window decides whether the tap is the toggle key; it just needs to know what was
    // tapped and what is selected.
    const tap = createTap(() => Date.now());
    function sendTap(chord, editable, win) {
      let info = null;
      try { if (win) info = read(win); } catch (err) {}
      if (!info) { try { info = read(content); } catch (err) {} }
      if (info) shown = true;
      sendAsyncMessage("hottip:tap", { chord, editable: !!editable, sel: info });
    }
    function isEditable(e) {
      const el = e.composedTarget || e.originalTarget || e.target;
      return !!el && (el.localName === "input" || el.localName === "textarea" || !!el.isContentEditable);
    }
    // The key was tapped while focus is in the browser window (right after Glance closes, for instance).
    addMessageListener("hottip:recall", (msg) => {
      try {
        const d = msg.data || {};
        sendTap(d.chord, d.editable, ctx && ctx.win);
      } catch (err) {}
    });
    addEventListener("keydown", (e) => { tap.down(e); }, true);
    addEventListener("keyup", (e) => {
      const chord = tap.up();
      if (chord) sendTap(chord, isEditable(e), winOf(e));
    }, true);
    addEventListener("mousedown", () => tap.press(), true);
    addEventListener("mouseup", () => tap.release(), true);
    addEventListener("wheel", () => tap.spoil(), { capture: true, passive: true });
    addEventListener("blur", () => tap.reset(), true);

    const KB_SETTLE_MS = 250;
    const MODS = ["Shift", "Control", "Alt", "Meta", "OS", "CapsLock"];
    addEventListener("mouseup", (e) => { if (e.button === 0) report(e); }, true);
    // Selecting or extending a selection with the keyboard (shift+arrows, ctrl+shift+arrows, ...) means a modifier is
    // held and many keys follow. The tooltip stays hidden through all of it and appears once the last modifier is
    // let go, plus a short settle delay. The modifiers seen during the gesture are remembered for the summon key.
    let kbMods = null;
    const MOD_KEYS = ["shift", "control", "alt", "meta", "os"];
    addEventListener("keyup", (e) => {
      const k = String(e.key);
      if (MODS.includes(k)) {
        if (kbMods && !MOD_KEYS.some((m) => held.has(m))) {
          const mods = kbMods;
          kbMods = null;
          report(e, { mods, delay: KB_SETTLE_MS });
        }
        return;
      }
      if (e.shiftKey) {
        kbMods = kbMods || { alt: false, ctrl: false, meta: false, shift: false };
        kbMods.alt = kbMods.alt || !!e.altKey;
        kbMods.ctrl = kbMods.ctrl || !!e.ctrlKey;
        kbMods.meta = kbMods.meta || !!e.metaKey;
        kbMods.shift = true;
        if (timer) { content.clearTimeout(timer); timer = null; }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (k === "a" || k === "A")) report(e);
    }, true);
    addEventListener("mousedown", clear, true);
    // A real key (not a lone modifier) hides the tooltip: typing, and each step of a keyboard selection.
    addEventListener("keydown", (e) => { if (!MODS.includes(e.key)) { const km = kbMods; clear(); kbMods = km && e.shiftKey ? km : null; } }, true);
    addEventListener("scroll", clear, true);
    addEventListener("wheel", clear, { capture: true, passive: true });
    addEventListener("pagehide", clear, true);
  }

  // ---- The mod ----------------------------------------------------------------------------------
  const HTML_NS = "http://www.w3.org/1999/xhtml";
  const TIP_ID = "hot-tip-tooltip";
  let tip = null;           // the tooltip element, built lazily
  let current = null;       // { text, anchor } for the tooltip that is showing (anchor in chrome px)
  let hideTimer = null;

  function h(tag, cls, attrs) {
    const el = document.createElementNS(HTML_NS, tag);
    if (cls) el.className = cls;
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    return el;
  }

  function button(id, label) {
    const b = h("div", "hot-tip-btn", { "hot-tip-action": "item:" + id, role: "button" });
    if (id === "context-searchselect" || id === "context-copy") b.appendChild(h("span", "hot-tip-icon"));
    const l = h("span", "hot-tip-label");
    l.textContent = label;
    b.appendChild(l);
    return b;
  }

  // The Hot Tips (tooltip buttons), as [{ id, label }]: quick-pick checkboxes first, then typed ids.
  function pinnedItems() {
    const flagIds = Object.entries(FLAG_ITEMS).filter(([k]) => pref(k)).map(([, id]) => id);
    const aliases = {};
    for (const [k, id] of Object.entries(FLAG_ITEMS)) aliases[k.replace(/^pin/, "").toLowerCase()] = id;
    aliases.search = "context-searchselect";
    const ids = orderPins(pinnedList(flagIds, strPref("ids")), strPref("order"), aliases);
    return ids.map((id) => ({ id, label: labelFor(id, null) }));
  }

  // ---- Converters (money and measurements) ----------------------------------------------------------
  // The region comes from the operating system's regional settings (falling back to the browser language).
  function userRegion() {
    try {
      const regional = Services.locale.regionalPrefsLocales;
      if (regional && regional.length) return regionOf(regional[0]);
    } catch (e) {}
    try { return regionOf(Services.locale.appLocaleAsBCP47 || navigator.language || "en-US"); } catch (e) {}
    return "US";
  }
  function userLocale() {
    try { return Services.locale.regionalPrefsLocales[0] || navigator.language || "en-US"; } catch (e) { return "en-US"; }
  }

  // Exchange rates (units per 1 USD). Fetched only when a selection contains money, cached for 6 hours. The only
  // thing sent is the request itself: no selected text, no currency code, nothing about you.
  const RATES_URL = "https://open.er-api.com/v6/latest/USD";
  let ratesCache = null; // { at, rates }
  let ratesInFlight = null;
  function getRates() {
    if (ratesCache && Date.now() - ratesCache.at < 6 * 3600 * 1000) return Promise.resolve(ratesCache.rates);
    if (ratesInFlight) return ratesInFlight;
    ratesInFlight = (async () => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 6000);
      try {
        const res = await fetch(RATES_URL, { signal: ctl.signal, credentials: "omit", cache: "no-store" });
        const json = await res.json();
        if (json.result !== "success" || !json.rates) throw new Error("unexpected response");
        ratesCache = { at: Date.now(), rates: json.rates };
        log("exchange rates loaded (" + Object.keys(json.rates).length + " currencies)");
        return json.rates;
      } finally {
        clearTimeout(timer);
        ratesInFlight = null;
      }
    })();
    return ratesInFlight;
  }

  function conversionsFor(text) {
    const region = userRegion();
    return pickConversions(text, {
      money: pref("convertMoney"),
      units: pref("convertUnits"),
      sums: pref("sumNumbers"),
      currency: resolveTargetCurrency(strPref("targetCurrency", "Auto", TEXT_ROOT), region),
      system: resolveSystem(pref("unitSystem"), region),
      locale: userLocale()
    });
  }

  // Rebuilt on every show, so settings changes apply immediately. Null when there is nothing to show.
  let showSeq = 0; // bumps on every show; late exchange rates for an older selection are ignored
  function ensureTip(text) {
    const items = pinnedItems();
    const convs = text ? conversionsFor(text) : [];
    if (!items.length && !convs.length) return null;
    if (!tip || !tip.isConnected) {
      tip = h("div", null, { id: TIP_ID, role: "toolbar" });
      // Keep the page's selection and focus: don't let a press on the tooltip take them.
      tip.addEventListener("mousedown", (e) => e.preventDefault());
      tip.addEventListener("click", onTipClick);
      document.documentElement.appendChild(tip);
    }
    tip.textContent = "";
    items.forEach((it, i) => {
      if (i) tip.appendChild(h("div", "hot-tip-sep"));
      tip.appendChild(button(it.id, it.label));
    });
    const seq = showSeq + 1; // showTip bumps showSeq right after this returns
    for (const conv of convs) addChip(conv, seq);
    tip.appendChild(h("div", "hot-tip-arrow"));
    return tip;
  }

  // One converter/sum chip after whatever is already in the tooltip.
  function addChip(conv, seq) {
    const sep = tip.children.length ? h("div", "hot-tip-sep") : null;
    const chip = h("div", "hot-tip-btn hot-tip-conv", { "hot-tip-action": "conv", role: "button" });
    const label = h("span", "hot-tip-label");
    chip.appendChild(label);
    if (sep) tip.appendChild(sep);
    tip.appendChild(chip);
    if (conv.type === "static") {
      label.textContent = conv.text;
      chip.setAttribute("hot-tip-copy", conv.copy);
      return;
    }
    // Money: show a placeholder, then fill it in (or remove it) once the rates arrive.
    label.textContent = conv.prefix + " \u2026";
    const drop = () => {
      chip.remove();
      if (sep) sep.remove();
      replaceTip();
    };
    getRates().then((rates) => {
      if (seq !== showSeq || !chip.isConnected) return;
      const r = moneyResult(conv, rates, userLocale());
      if (!r) {
        log("no rate for one of " + conv.items.map((i) => i.code).join(", ") + " or " + conv.to + "; removing the chip");
        return drop();
      }
      label.textContent = r.text;
      chip.setAttribute("hot-tip-copy", r.copy);
      replaceTip();
    }).catch((err) => {
      if (seq !== showSeq || !chip.isConnected) return;
      log("exchange rates unavailable: " + err, true);
      drop();
    });
  }

  function hideTip(why) {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    if (tip && tip.hasAttribute("hot-tip-visible")) log("hide: " + why);
    if (tip) tip.removeAttribute("hot-tip-visible");
    current = null;
  }

  let lastPlace = null; // { anchor, view } of the tooltip on screen, so it can be re-placed when its size changes
  function placeTip(t, anchor, view) {
    const size = { w: t.offsetWidth || 160, h: t.offsetHeight || 36 };
    const p = computePlacement(anchor, size, view, 10, 6);
    t.style.left = p.left + "px";
    t.style.top = p.top + "px";
    t.style.setProperty("--hot-tip-arrow-x", p.arrowX + "px");
    if (p.below) t.setAttribute("hot-tip-below", "");
    else t.removeAttribute("hot-tip-below");
    return p;
  }
  function replaceTip() {
    if (tip && lastPlace && tip.hasAttribute("hot-tip-visible")) placeTip(tip, lastPlace.anchor, lastPlace.view);
  }

  function showTip(text, rect, browser) {
    const zoom = browser.fullZoom || 1;
    const br = browser.getBoundingClientRect();
    // Selection rect (page CSS px) -> chrome px.
    const anchor = { x: br.left + rect.x * zoom, y: br.top + rect.y * zoom, w: rect.w * zoom, h: rect.h * zoom };

    const t = ensureTip(text);
    showSeq++;
    if (!t) {
      log("no Hot Tips are enabled, nothing to show");
      return;
    }

    // Measure while invisible, then place.
    t.removeAttribute("hot-tip-visible");
    const view = { left: br.left, top: br.top, right: br.right, bottom: br.bottom };
    lastPlace = { anchor, view };
    const p = placeTip(t, anchor, view);
    t.setAttribute("hot-tip-visible", "");
    current = { text, anchor };
    log("show: " + text.length + " chars at " + Math.round(p.left) + "," + Math.round(p.top) + (p.below ? " (below)" : ""));
  }

  // A short note near the bottom of the page, so switching Hot Tip off or on is never silent.
  let toastEl = null;
  let toastTimer = null;
  function toast(text, browser) {
    if (!toastEl || !toastEl.isConnected) {
      toastEl = h("div", null, { id: "hot-tip-toast", role: "status" });
      document.documentElement.appendChild(toastEl);
    }
    const br = browser.getBoundingClientRect();
    toastEl.textContent = text;
    toastEl.style.left = (br.left + br.right) / 2 + "px";
    toastEl.style.top = br.bottom - 64 + "px";
    toastEl.setAttribute("hot-tip-visible", "");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.removeAttribute("hot-tip-visible"), 1400);
  }

  function summonText() { return strPref("holdKey", "", TEXT_ROOT); }
  // The toggle key ("recallKey": it began life as the re-summon key). "Same as summon" means the summon key.
  function toggleText() { return resolveRecall(strPref("recallKey", "Same as summon", TEXT_ROOT), summonText()); }

  // Switched off by the toggle key. Shared by all windows and kept across restarts. With no toggle key configured
  // there would be no way back, so then it does not count.
  const OFF_PREF = "zen.hottip-state.off";
  function isOff() {
    if (isEmptyBinding(parseBinding(toggleText()))) return false;
    try { return P.getBoolPref(OFF_PREF, false); } catch (e) { return false; }
  }
  function setOff(off) {
    try { P.setBoolPref(OFF_PREF, off); } catch (e) { log("could not save the on/off state: " + e, true); }
  }

  const lastClear = { at: 0, wasVisible: false };
  function markCleared() {
    lastClear.at = Date.now();
    lastClear.wasVisible = !!(tip && tip.hasAttribute("hot-tip-visible"));
  }

  function onSelection(msg) {
    if (msg.target !== gBrowser.selectedBrowser) return; // background tab
    const d = msg.data || {};
    const { text, rect } = d;
    if (isOff()) {
      hideTip("Hot Tip is switched off");
      return;
    }
    if (!bindingMatches(parseBinding(summonText()), d)) {
      log("skip: the summon key (" + summonText() + ") was not held");
      hideTip("summon key not held");
      return;
    }
    if (!isShowable(text, pref("minLength"), pref("maxLength"))) {
      log("skip: selection of " + cleanQuery(text).length + " chars is outside " + pref("minLength") + ".." + pref("maxLength"));
      hideTip("not showable");
      return;
    }
    showTip(text, rect, msg.target);
  }

  let lastTapAt = 0;
  function onTap(msg) {
    if (msg.target !== gBrowser.selectedBrowser) return;
    const d = msg.data || {};
    if (!d.chord) return;
    const b = parseBinding(toggleText());
    if (isEmptyBinding(b) || !tapMatches(b, d.chord)) return;
    // A plain key (no Alt/Ctrl/Cmd) typed into a text box is typing, not a command.
    if (d.editable && b.keys.length && !(b.mods.alt || b.mods.ctrl || b.mods.meta)) return;
    // One physical tap can arrive twice (from the page and relayed to the browser window); handle only the first.
    const now = Date.now();
    if (now - lastTapAt < 300) return;
    lastTapAt = now;

    // A plain key hides the tooltip on the way down; that still counts as "it was showing".
    const visible = !!(tip && tip.hasAttribute("hot-tip-visible"));
    const justCleared = lastClear.wasVisible && lastClear.at >= now - (d.chord.since || 0) - 100;
    lastClear.wasVisible = false;
    const hasSelection = !!(d.sel && cleanQuery(d.sel.text));
    const action = toggleAction(isOff(), visible || justCleared, hasSelection);
    log("toggle key: " + action);
    if (action === "off") {
      setOff(true);
      hideTip("turned off by the toggle key");
      toast("Hot Tip off", msg.target);
      return;
    }
    if (action === "on") setOff(false);
    // Asked for by key, so the length limits do not apply.
    if (hasSelection) showTip(d.sel.text, d.sel.rect, msg.target);
    else toast("Hot Tip on", msg.target);
  }

  // Taps while focus is in the browser window rather than the page. Keys typed into the page are left to the page's
  // frame script.
  const chromeTap = makeTapDetector(() => Date.now());
  function onChromeKeydown(e) {
    if (e.target && e.target.localName === "browser") return;
    chromeTap.down(e);
  }
  function onChromeKeyup(e) {
    if (e.target && e.target.localName === "browser") return;
    const chord = chromeTap.up();
    if (!chord) return;
    const b = parseBinding(toggleText());
    if (isEmptyBinding(b) || !tapMatches(b, chord)) return;
    const el = e.composedTarget || e.originalTarget || e.target;
    const editable = !!el && (el.localName === "input" || el.localName === "textarea" || !!el.isContentEditable);
    const browser = gBrowser.selectedBrowser;
    const mm = browser && browser.messageManager;
    if (!mm) {
      onTap({ target: browser, data: { chord, editable, sel: null } });
      return;
    }
    mm.sendAsyncMessage("hottip:recall", { chord, editable });
  }

  function onClear(msg) {
    if (msg.target !== gBrowser.selectedBrowser) return;
    markCleared();
    hideTip("selection cleared");
  }

  function onTipClick(e) {
    const btn = e.target.closest && e.target.closest("[hot-tip-action]");
    if (!btn) return;
    if (!current) {
      log("click ignored: tooltip no longer has a selection", true);
      return;
    }
    const action = btn.getAttribute("hot-tip-action");
    if (action === "conv") {
      const value = btn.getAttribute("hot-tip-copy");
      if (!value) return; // still loading
      try {
        Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(value);
        log("copied conversion " + value);
      } catch (err) {
        log("copy failed: " + err, true);
      }
      btn.querySelector(".hot-tip-label").textContent = "Copied";
      current = null;
      hideTimer = setTimeout(() => hideTip("after copying a conversion"), 700);
      return;
    }
    if (!action.startsWith("item:")) return;
    const id = action.slice(5);
    const { text, anchor } = current;
    if (id === "context-copy") {
      // Copy goes straight to the clipboard (more reliable than a menu command for plain selections).
      try {
        Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(text);
        log("copied " + text.length + " chars");
      } catch (err) {
        log("copy failed: " + err, true);
      }
      btn.querySelector(".hot-tip-label").textContent = "Copied";
      current = null;
      hideTimer = setTimeout(() => hideTip("after copy"), 700);
    } else if (id === "context-searchselect") {
      hideTip("search clicked");
      search(text, anchor);
    } else {
      current = null; // one press, one run
      runMenuItem(id).then((ok) => {
        if (ok) return hideTip("ran " + id);
        const l = btn.querySelector(".hot-tip-label");
        if (l) l.textContent = "Unavailable";
        hideTimer = setTimeout(() => hideTip("item unavailable"), 900);
      });
    }
  }

  // ---- Running a right-click menu item -----------------------------------------------------------
  // Firefox's context-menu items only work while the menu's state object (gContextMenu) exists. So we ask the page
  // to fire a real "contextmenu" event on the selection; Firefox builds gContextMenu and sets each item's
  // visibility in the popup's "popupshowing". We run the item right there and cancel the popup, so nothing is
  // ever drawn on screen. This is exactly what happens when you right-click the selection and choose the item.
  let pendingRun = null; // { id, finish }

  function runMenuItem(id) {
    return new Promise((resolve) => {
      const popup = document.getElementById("contentAreaContextMenu");
      const mm = gBrowser.selectedBrowser && gBrowser.selectedBrowser.messageManager;
      if (!popup || !mm) return resolve(false);
      if (pendingRun) pendingRun.finish(false, "superseded");
      let timer = null;
      const run = {
        id,
        finish(ok, why) {
          if (pendingRun !== run) return;
          pendingRun = null;
          clearTimeout(timer);
          log("menu item " + id + (ok ? " ran" : " failed: " + why), !ok);
          resolve(ok);
        }
      };
      pendingRun = run;
      timer = setTimeout(() => run.finish(false, "the context menu did not open within 2s"), 2000);
      mm.sendAsyncMessage("hottip:contextmenu", {});
    });
  }

  // Runs after Firefox's own popupshowing handler (registered earlier), so gContextMenu and the item states exist.
  function onPopupShowing(e) {
    if (e.target !== e.currentTarget || !pendingRun) return;
    const run = pendingRun;
    const popup = e.currentTarget;
    const declined = e.defaultPrevented; // Firefox's own handler cancels menus it has nothing to show in
    e.preventDefault(); // never show it
    if (declined || !window.gContextMenu) {
      run.finish(false, "Firefox has no context menu for this selection");
      return;
    }
    let ok = false;
    let why = "";
    try {
      let item = null;
      try { item = popup.querySelector("#" + CSS.escape(run.id)); } catch (err) {}
      if (!item) why = "no such menu item";
      else if (item.hidden || item.collapsed) why = "item is not available for this selection";
      else if (item.disabled) why = "item is disabled";
      else {
        item.doCommand();
        ok = true;
      }
    } catch (err) {
      why = String(err);
    }
    // Normally popuphiding does this; since the popup never showed, do the same clean-up ourselves.
    setTimeout(() => {
      try { if (window.gContextMenu) window.gContextMenu.hiding(popup); } catch (err) {}
      try { window.gContextMenu = null; } catch (err) {}
      try { if (typeof window.updateEditUIVisibility === "function") window.updateEditUIVisibility(); } catch (err) {}
    }, 0);
    run.finish(ok, why);
  }

  // The right-click menu itself is never modified; we only listen so a pending run can use it.
  function setupMenuRunner() {
    const popup = document.getElementById("contentAreaContextMenu");
    if (popup) popup.addEventListener("popupshowing", onPopupShowing);
  }

  // Tell Zen where Glance should animate out from: the selection. With no size Zen merges its "last link click"
  // data over ours, so set that to our point as well.
  function primeGlanceOrigin(url, anchor) {
    const br = gBrowser.selectedBrowser.getBoundingClientRect();
    const data = buildGlanceData(url || "", anchor, br, Services.scriptSecurityManager.getSystemPrincipal());
    const glance = window.gZenGlanceManager;
    if (glance) glance.lastLinkClickData = { clientX: data.clientX, clientY: data.clientY, width: 0, height: 0 };
    return data;
  }

  // Search is Firefox's own "Search <engine> for ..." right-click item, which Zen already turns into a Glance.
  async function search(text, anchor) {
    try { primeGlanceOrigin("", anchor); } catch (e) {}
    const ok = await runMenuItem("context-searchselect");
    if (ok) return;
    log("context-menu search unavailable; using the direct path", true);
    await searchDirect(text, anchor);
  }

  async function searchDirect(text, anchor) {
    const query = cleanQuery(text);
    let url = null;
    try {
      url = await searchUrlFor(query);
    } catch (e) {
      log("could not build search URL: " + e, true);
    }
    if (!url) {
      log("no search URL for the default engine", true);
      return;
    }
    log("search: " + url, true);

    const glance = window.gZenGlanceManager;
    if (glance && typeof glance.openGlance === "function") {
      try {
        const data = primeGlanceOrigin(url, anchor);
        log("calling openGlance at " + Math.round(data.clientX) + "," + Math.round(data.clientY), true);
        const result = await Promise.race([
          Promise.resolve(glance.openGlance(data)),
          new Promise((resolve) => setTimeout(() => resolve("timeout"), 5000))
        ]);
        if (result === "timeout") {
          log("openGlance did not finish within 5s (Glance may still be opening)", true);
          return;
        }
        if (result) {
          log("opened in Glance", true);
          return;
        }
        // null: Zen declined. When the tab bar is hidden Zen opens a normal tab itself, so don't open a second one.
        if (window.gZenVerticalTabsManager && window.gZenVerticalTabsManager.hidesTabsToolbar) {
          log("Zen opened the link in a tab itself (tab bar hidden)", true);
          return;
        }
        log("openGlance returned nothing", true);
      } catch (e) {
        log("Glance failed: " + e, true);
      }
    } else {
      log("gZenGlanceManager not available", true);
    }
    if (pref("fallbackToTab")) {
      log("falling back to a new tab", true);
      openInTab(url);
    }
  }

  // ---- Start-up ---------------------------------------------------------------------------------
  function init() {
    // The script runs in every browser window; guard against a second run in the same one.
    if (window.__hotTipLoaded) return;
    window.__hotTipLoaded = true;

    const src = "if (!this.__hotTip) { this.__hotTip = true; (" + frameScript.toString() + ")(" + makeTapDetector.toString() + "); }";
    const url = "data:application/javascript;charset=utf-8," + encodeURIComponent(src);
    window.messageManager.addMessageListener("hottip:selection", onSelection);
    window.messageManager.addMessageListener("hottip:clear", onClear);
    window.messageManager.addMessageListener("hottip:tap", onTap);
    window.messageManager.addMessageListener("hottip:ctxfail", (msg) => {
      if (pendingRun && msg.target === gBrowser.selectedBrowser) {
        pendingRun.finish(false, "page could not open a context menu: " + ((msg.data && msg.data.why) || "unknown"));
      }
    });
    try { setupMenuRunner(); } catch (e) { log("could not hook the context menu: " + e, true); }
    // allowDelayedLoad = true: also runs in tabs that are opened later.
    window.messageManager.loadFrameScript(url, true);

    gBrowser.tabContainer.addEventListener("TabSelect", () => hideTip("tab changed"));
    window.addEventListener("blur", () => hideTip("window blur"));
    // Presses elsewhere in the browser UI (not on the tooltip itself) dismiss it.
    window.addEventListener("mousedown", (e) => {
      if (!tip || e.target === tip || (tip.contains && tip.contains(e.target))) return;
      hideTip("chrome mousedown");
    }, true);
    window.addEventListener("keydown", (e) => { if (e.key === "Escape") hideTip("escape"); }, true);
    window.addEventListener("keydown", onChromeKeydown, true);
    window.addEventListener("keyup", onChromeKeyup, true);
    window.addEventListener("mousedown", () => chromeTap.press(), true);
    window.addEventListener("mouseup", () => chromeTap.release(), true);
    window.addEventListener("blur", () => chromeTap.reset());
    window.addEventListener("unload", () => {
      try {
        window.messageManager.removeMessageListener("hottip:selection", onSelection);
        window.messageManager.removeMessageListener("hottip:clear", onClear);
        window.messageManager.removeMessageListener("hottip:tap", onTap);
      } catch (e) {}
    }, { once: true });

    log("loaded; Glance " + (window.gZenGlanceManager ? "available" : "NOT available"), true);
  }

  init();
})();
