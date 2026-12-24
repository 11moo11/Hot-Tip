// ==UserScript==
// @name           Hot Tip settings
// @description    The Hot Tips editor (add, remove, drag to reorder) on Hot Tip's page in Sine's settings.
// ==/UserScript==

// Runs inside about:preferences (Sine's mod list). Hot Tip's settings page is built by Sine from preferences.json,
// which can only draw a flat run of checkboxes and text boxes. This script replaces the Hot Tips part of it with one
// editor: the buttons on the tooltip (drag to reorder, remove), the ones you can add, and a box for any other
// right-click item. It writes the same settings the tooltip reads. If this script does not run, Sine's own
// checkboxes and text boxes stay visible and work on their own.
(() => {
  "use strict";
  if (typeof window === "undefined" || !/^about:(preferences|settings)/.test(String(window.location && window.location.href))) return;
  if (window.__hotTipSettingsLoaded) return;
  window.__hotTipSettingsLoaded = true;

  const MOD_ID = "hot-tip";
  const FLAG_ROOT = "zen.hottip.";
  const PINS_ROOT = "zen.hottip-pins.";
  const ORDER_PREF = PINS_ROOT + "order";
  const IDS_PREF = PINS_ROOT + "ids";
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
  // Add an item. `entry` is a name ("select all") or a right-click item id. Returns the changes to make, or null
  // if it is not usable: { flag } to tick a quick-pick, or { ids } for the new list of other ids.
  function planAdd(entry, typedText, flagItems, aliases) {
    const t = String(entry == null ? "" : entry).trim();
    const name = t.toLowerCase().replace(/[^a-z0-9]/g, "");
    const byId = Object.keys(flagItems).find((k) => flagItems[k] === t);
    const byName = Object.keys(flagItems).find((k) => flagItems[k] === (aliases && aliases[name]));
    if (byId || byName) return { flag: byId || byName, id: flagItems[byId || byName] };
    if (!/^[A-Za-z0-9_.:-]+$/.test(t)) return null;
    const ids = parseIds(typedText);
    if (!ids.includes(t)) ids.push(t);
    return { ids: ids.join(", "), id: t };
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

  // Short names for the "add" chips, and a note for the ones that only work somewhere.
  const CHIP_LABELS = { "context-searchselect-private": "Private search", "context-viewpartialsource-selection": "View source" };
  const NOTES = {
    "context-searchselect": "Default search engine, opens in Glance",
    "context-cut": "Only in text fields",
    "context-paste": "Only in text fields",
  };

  const CSS = `
    #${LIST_ID} { display: flex; flex-direction: column; margin: 4px 0 8px 0; max-width: 460px; width: 100%; }
    #${LIST_ID} .hot-tip-head { font-size: 0.8em; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; opacity: 0.6; margin: 10px 0 6px 2px; }
    #${LIST_ID} .hot-tip-box {
      border-radius: 10px; border: 1px solid color-mix(in srgb, currentColor 16%, transparent);
      background: color-mix(in srgb, currentColor 5%, transparent); overflow: hidden;
    }
    #${LIST_ID} .hot-tip-order-row { display: flex; align-items: center; gap: 8px; padding: 5px 6px; user-select: none; }
    #${LIST_ID} .hot-tip-order-row + .hot-tip-order-row { border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent); }
    #${LIST_ID} .hot-tip-order-row[dragging] { background: color-mix(in srgb, currentColor 14%, transparent); position: relative; z-index: 2; }
    #${LIST_ID} .hot-tip-order-label { flex: 1; }
    #${LIST_ID} .hot-tip-order-note { opacity: 0.55; font-size: 0.85em; margin-left: 8px; }
    #${LIST_ID} .hot-tip-order-handle, #${LIST_ID} .hot-tip-remove {
      display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 6px;
      line-height: 1; opacity: 0.6;
    }
    #${LIST_ID} .hot-tip-order-handle { cursor: grab; font-size: 15px; touch-action: none; }
    #${LIST_ID} .hot-tip-order-row[dragging] .hot-tip-order-handle { cursor: grabbing; }
    #${LIST_ID} .hot-tip-remove { cursor: pointer; font-size: 16px; }
    #${LIST_ID} .hot-tip-order-handle:hover, #${LIST_ID} .hot-tip-remove:hover,
    #${LIST_ID} .hot-tip-order-handle:focus-visible, #${LIST_ID} .hot-tip-remove:focus-visible {
      opacity: 1; background: color-mix(in srgb, currentColor 14%, transparent); outline: none;
    }
    #${LIST_ID} .hot-tip-order-empty { opacity: 0.6; padding: 10px 12px; }
    #${LIST_ID} .hot-tip-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    #${LIST_ID} .hot-tip-chip {
      cursor: pointer; padding: 4px 11px; border-radius: 999px; user-select: none;
      border: 1px dashed color-mix(in srgb, currentColor 35%, transparent);
    }
    #${LIST_ID} .hot-tip-chip:hover, #${LIST_ID} .hot-tip-chip:focus-visible {
      background: color-mix(in srgb, currentColor 12%, transparent); outline: none;
    }
    #${LIST_ID} .hot-tip-custom { display: flex; gap: 6px; margin-top: 10px; }
    #${LIST_ID} .hot-tip-custom input {
      flex: 1; min-width: 0; padding: 5px 9px; border-radius: 8px; font: inherit; color: inherit;
      background: transparent; border: 1px solid color-mix(in srgb, currentColor 25%, transparent);
    }
    #${LIST_ID} .hot-tip-custom .hot-tip-chip { border-style: solid; border-radius: 8px; display: flex; align-items: center; }
    #${LIST_ID} .hot-tip-error { font-size: 0.85em; margin: 4px 0 0 2px; color: #ff8f8f; }
  `;

  // A clickable element that also works from the keyboard. (Plain divs, so Sine's button styles stay out of it.)
  function control(cls, text, label, onPress) {
    const el = h("div", cls, text);
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", label);
    el.addEventListener("click", onPress);
    el.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      onPress();
    });
    return el;
  }

  let saving = false;
  function write(fn) {
    saving = true;
    try { fn(); } finally { saving = false; }
  }

  function add(entry) {
    const plan = planAdd(entry, strPref(IDS_PREF), FLAG_ITEMS, aliases);
    if (!plan) return false;
    const before = items();
    write(() => {
      if (plan.flag) P.setBoolPref(FLAG_ROOT + plan.flag, true);
      else P.setStringPref(IDS_PREF, plan.ids);
      // New ones go on the end.
      P.setStringPref(ORDER_PREF, [...before.filter((x) => x !== plan.id), plan.id].join(", "));
    });
    return true;
  }

  function remove(id) {
    const rest = items().filter((x) => x !== id);
    write(() => {
      for (const [k, flagId] of Object.entries(FLAG_ITEMS)) if (flagId === id) P.setBoolPref(FLAG_ROOT + k, false);
      const typed = parseIds(strPref(IDS_PREF));
      if (typed.includes(id)) P.setStringPref(IDS_PREF, typed.filter((x) => x !== id).join(", "));
      P.setStringPref(ORDER_PREF, rest.join(", "));
    });
  }

  function build(list) {
    list.textContent = "";
    const style = h("style");
    style.textContent = CSS;
    list.appendChild(style);

    list.appendChild(h("div", "hot-tip-head", "On the tooltip \u00b7 drag to reorder"));
    const rows = h("div", "hot-tip-box");
    list.appendChild(rows);
    const ids = items();
    if (!ids.length) rows.appendChild(h("div", "hot-tip-order-empty", "Nothing yet. Add a button below."));
    for (const id of ids) {
      const row = h("div", "hot-tip-order-row");
      row.dataset.id = id;
      const handle = h("div", "hot-tip-order-handle", "\u2807");
      handle.tabIndex = 0;
      handle.setAttribute("role", "button");
      handle.setAttribute("aria-label", "Move " + labelFor(id) + " (drag, or use the up and down arrow keys)");
      const label = h("span", "hot-tip-order-label", labelFor(id));
      if (NOTES[id]) label.appendChild(h("span", "hot-tip-order-note", NOTES[id]));
      const x = control("hot-tip-remove", "\u00d7", "Remove " + labelFor(id), () => { remove(id); build(list); });
      row.append(handle, label, x);
      rows.appendChild(row);
      wire(list, rows, row, handle);
    }

    const off = Object.values(FLAG_ITEMS).filter((id) => !ids.includes(id));
    list.appendChild(h("div", "hot-tip-head", "Add a button"));
    const chips = h("div", "hot-tip-chips");
    for (const id of off) {
      const name = CHIP_LABELS[id] || labelFor(id);
      const chip = control("hot-tip-chip", "+ " + name, "Add " + name, () => { add(id); build(list); });
      chip.dataset.id = id;
      if (NOTES[id]) chip.title = NOTES[id];
      chips.appendChild(chip);
    }
    list.appendChild(chips);

    const custom = h("div", "hot-tip-custom");
    const input = h("input");
    input.type = "text";
    input.placeholder = "Other right-click item id, e.g. context-bookmarkpage";
    input.setAttribute("aria-label", "Other right-click item id");
    const error = h("div", "hot-tip-error", "");
    const submit = () => {
      if (!input.value.trim()) return;
      if (!add(input.value)) {
        error.textContent = "That is not an item id. Ids have no spaces, like context-savepage.";
        return;
      }
      build(list);
    };
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      submit();
    });
    custom.append(input, control("hot-tip-chip", "Add", "Add this item", submit));
    list.append(custom, error);
  }

  function rowIds(rows) {
    return Array.from(rows.querySelectorAll(".hot-tip-order-row")).map((r) => r.dataset.id);
  }
  function save(rows) {
    write(() => P.setStringPref(ORDER_PREF, rowIds(rows).join(", ")));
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
      save(rows);
      handle.focus();
    });
  }

  // Sine's own controls for the same settings, hidden once the editor is in place.
  const NATIVE_IDS = [...Object.keys(FLAG_ITEMS).map((k) => (FLAG_ROOT + k).replace(/\./g, "-")), ORDER_PREF.replace(/\./g, "-"), IDS_PREF.replace(/\./g, "-")];

  function mount() {
    const item = document.querySelector('.sineItem[mod-id="' + MOD_ID + '"]');
    const content = item && item.querySelector(".sineItemPreferenceDialogContent");
    const natives = content ? NATIVE_IDS.map((id) => content.querySelector("#" + id)).filter(Boolean) : [];
    if (!natives.length) return;
    let list = content.querySelector("#" + LIST_ID);
    if (!list) {
      list = h("div");
      list.id = LIST_ID;
      natives[0].parentNode.insertBefore(list, natives[0]);
      build(list);
    }
    // Sine may add the rest of its controls after the first one; keep hiding them as they arrive.
    for (const el of natives) if (el.style.display !== "none") el.style.display = "none";
    refresh.list = list;
  }

  // Keep the editor in step if the settings change elsewhere (about:config, another window).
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
