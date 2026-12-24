// ==UserScript==
// @name           Hot Tip settings
// @description    Drag-to-reorder list for the Hot Tips, shown inside Hot Tip's page in Sine's settings.
// ==/UserScript==

// Runs inside about:preferences (Sine's mod list). Hot Tip's settings page is built by Sine from preferences.json;
// this script adds one thing Sine cannot draw itself: a list of the Hot Tips you switched on, with handles to drag
// them into the order you want. The order is saved to zen.hottip-pins.order, the same text setting the tooltip
// reads. If this script does not run, that text box stays visible and works on its own.
(() => {
  "use strict";
  if (typeof window === "undefined" || !/^about:(preferences|settings)/.test(String(window.location && window.location.href))) return;
  if (window.__hotTipSettingsLoaded) return;
  window.__hotTipSettingsLoaded = true;

  const MOD_ID = "hot-tip";
  const FLAG_ROOT = "zen.hottip.";
  const PINS_ROOT = "zen.hottip-pins.";
  const ORDER_PREF = PINS_ROOT + "order";
  const ORDER_ELEMENT_ID = "zen-hottip-pins-order";
  const LIST_ID = "hot-tip-order-list";

  // Same table as the tooltip script: quick-pick checkbox -> right-click menu item id.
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
  const FLAG_DEFAULTS = { pinSearch: true, pinCopy: true };
  const LABELS = {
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
    "context-viewpartialsource-selection": "View Selection Source",
  };

  // <logic>
  // The same rules the tooltip uses to put the Hot Tips in order (hot-tip.uc.js: pinnedList + orderPins).
  function parseIds(text) {
    return String(text == null ? "" : text).split(/[\s,;]+/).filter((x) => /^[A-Za-z0-9_.:-]+$/.test(x));
  }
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
  // The Hot Tips that are on, in the order the tooltip shows them.
  function currentOrder(flagIds, typedText, orderText, aliases) {
    const base = [];
    for (const id of [...flagIds, ...parseIds(typedText)]) if (!base.includes(id)) base.push(id);
    return orderPins(base, orderText, aliases);
  }
  // Move the entry at `from` so it ends up at index `to`; returns a new array.
  function moveItem(list, from, to) {
    const out = list.slice();
    if (from < 0 || from >= out.length) return out;
    const [x] = out.splice(from, 1);
    out.splice(Math.max(0, Math.min(out.length, to)), 0, x);
    return out;
  }
  function labelFor(id) {
    if (LABELS[id]) return LABELS[id];
    const l = id.replace(/^context-/, "").replace(/[-_.:]+/g, " ").trim();
    return l.charAt(0).toUpperCase() + l.slice(1);
  }
  // </logic>

  const aliases = {};
  for (const [k, id] of Object.entries(FLAG_ITEMS)) aliases[k.replace(/^pin/, "").toLowerCase()] = id;

  const P = Services.prefs;
  const flagOn = (k) => {
    try {
      if (P.getPrefType(FLAG_ROOT + k) === P.PREF_BOOL) return P.getBoolPref(FLAG_ROOT + k);
    } catch (e) {}
    return !!FLAG_DEFAULTS[k];
  };
  const strPref = (name) => {
    try {
      if (P.getPrefType(name) === P.PREF_STRING) return P.getStringPref(name);
    } catch (e) {}
    return "";
  };
  const items = () => {
    const flagIds = Object.entries(FLAG_ITEMS).filter(([k]) => flagOn(k)).map(([, id]) => id);
    return currentOrder(flagIds, strPref(PINS_ROOT + "ids"), strPref(ORDER_PREF), aliases);
  };

  const HTML_NS = "http://www.w3.org/1999/xhtml";
  const h = (tag, cls, text) => {
    const el = document.createElementNS(HTML_NS, tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };

  const CSS = `
    #${LIST_ID} { margin: 8px 0 4px 0; }
    #${LIST_ID} .hot-tip-order-hint { opacity: 0.7; font-size: 0.9em; margin: 0 0 6px 2px; }
    #${LIST_ID} .hot-tip-order-rows { display: flex; flex-direction: column; gap: 4px; }
    #${LIST_ID} .hot-tip-order-row {
      display: flex; align-items: center; gap: 10px; padding: 6px 10px; border-radius: 8px;
      background: color-mix(in srgb, currentColor 8%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
      user-select: none;
    }
    #${LIST_ID} .hot-tip-order-row[dragging] { opacity: 0.85; box-shadow: 0 4px 14px rgba(0,0,0,.35); position: relative; z-index: 2; }
    #${LIST_ID} .hot-tip-order-handle {
      cursor: grab; padding: 2px 6px; border-radius: 6px; font-size: 16px; line-height: 1; opacity: 0.75; touch-action: none;
    }
    #${LIST_ID} .hot-tip-order-handle:hover, #${LIST_ID} .hot-tip-order-handle:focus-visible { opacity: 1; background: color-mix(in srgb, currentColor 14%, transparent); outline: none; }
    #${LIST_ID} .hot-tip-order-row[dragging] .hot-tip-order-handle { cursor: grabbing; }
    #${LIST_ID} .hot-tip-order-n { opacity: 0.55; min-width: 1.2em; text-align: right; font-variant-numeric: tabular-nums; }
    #${LIST_ID} .hot-tip-order-empty { opacity: 0.6; padding: 4px 2px; }
  `;

  let observed = null;
  function build(list) {
    list.textContent = "";
    const style = h("style");
    style.textContent = CSS;
    list.appendChild(style);
    list.appendChild(h("div", "hot-tip-order-hint", "Drag the handle to reorder, left to right as shown on the tooltip. (Or focus a handle and press the up/down arrow keys.)"));
    const rows = h("div", "hot-tip-order-rows");
    list.appendChild(rows);

    const ids = items();
    if (!ids.length) rows.appendChild(h("div", "hot-tip-order-empty", "No Hot Tips are switched on."));
    for (const id of ids) {
      const row = h("div", "hot-tip-order-row");
      row.dataset.id = id;
      const handle = h("div", "hot-tip-order-handle", "\u2807");
      handle.tabIndex = 0;
      handle.setAttribute("role", "button");
      handle.setAttribute("aria-label", "Move " + labelFor(id));
      row.append(handle, h("span", "hot-tip-order-n", ""), h("span", "hot-tip-order-label", labelFor(id)));
      rows.appendChild(row);
      wire(list, rows, row, handle);
    }
    renumber(rows);
  }

  function renumber(rows) {
    let n = 1;
    for (const r of rows.querySelectorAll(".hot-tip-order-row")) r.querySelector(".hot-tip-order-n").textContent = String(n++);
  }
  function rowIds(rows) {
    return Array.from(rows.querySelectorAll(".hot-tip-order-row")).map((r) => r.dataset.id);
  }
  let saving = false;
  function save(rows) {
    saving = true;
    try {
      P.setStringPref(ORDER_PREF, rowIds(rows).join(", "));
    } finally {
      saving = false;
    }
  }

  function wire(list, rows, row, handle) {
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      row.setAttribute("dragging", "");
      list.__dragging = true;
      const move = (ev) => {
        const siblings = Array.from(rows.querySelectorAll(".hot-tip-order-row")).filter((r) => r !== row);
        let before = null;
        for (const r of siblings) {
          const b = r.getBoundingClientRect();
          if (ev.clientY < b.top + b.height / 2) { before = r; break; }
        }
        if (before) { if (row.nextSibling !== before) rows.insertBefore(row, before); }
        else if (rows.lastElementChild !== row) rows.appendChild(row);
        renumber(rows);
      };
      const done = () => {
        window.removeEventListener("pointermove", move, true);
        window.removeEventListener("pointerup", done, true);
        window.removeEventListener("pointercancel", done, true);
        row.removeAttribute("dragging");
        list.__dragging = false;
        save(rows);
      };
      // On the window, not the handle: moving the row in the DOM would drop a pointer capture on the handle.
      window.addEventListener("pointermove", move, true);
      window.addEventListener("pointerup", done, true);
      window.addEventListener("pointercancel", done, true);
    });
    handle.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const ids = rowIds(rows);
      const i = ids.indexOf(row.dataset.id);
      const j = e.key === "ArrowUp" ? i - 1 : i + 1;
      if (j < 0 || j >= ids.length) return;
      if (e.key === "ArrowUp") rows.insertBefore(row, row.previousElementSibling);
      else rows.insertBefore(row.nextElementSibling, row);
      renumber(rows);
      save(rows);
      handle.focus();
    });
  }

  function mount() {
    const item = document.querySelector('.sineItem[mod-id="' + MOD_ID + '"]');
    const content = item && item.querySelector(".sineItemPreferenceDialogContent");
    const orderEl = content && content.querySelector("#" + ORDER_ELEMENT_ID);
    if (!orderEl) return;
    let list = content.querySelector("#" + LIST_ID);
    if (!list) {
      list = h("div");
      list.id = LIST_ID;
      orderEl.parentNode.insertBefore(list, orderEl);
      // The typed box is the fallback; with the list in place it would only confuse.
      orderEl.style.display = "none";
      build(list);
    }
    if (observed !== list) {
      observed = list;
      refresh.list = list;
    }
  }

  // Keep the list in step with the checkboxes (and typed ids) on the same page.
  const refresh = () => {
    const list = refresh.list;
    if (!list || !list.isConnected || list.__dragging || saving) return;
    build(list);
  };
  const prefObserver = { observe() { refresh(); } };
  try {
    P.addObserver(FLAG_ROOT + "pin", prefObserver);
    P.addObserver(PINS_ROOT, prefObserver);
  } catch (e) {}

  // Sine builds (and rebuilds) the mod list asynchronously, so watch for our section appearing.
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(() => { queued = false; try { mount(); } catch (e) { console.warn("[Hot Tip settings]", e); } });
  };
  const mo = new MutationObserver(schedule);
  mo.observe(document.documentElement, { childList: true, subtree: true });
  schedule();

  window.addEventListener("unload", () => {
    try {
      mo.disconnect();
      P.removeObserver(FLAG_ROOT + "pin", prefObserver);
      P.removeObserver(PINS_ROOT, prefObserver);
    } catch (e) {}
  }, { once: true });
})();
