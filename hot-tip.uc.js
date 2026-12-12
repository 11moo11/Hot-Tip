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

  // Button text for a pinned id: a label saved at pin time, else a known name, else made from the id.
  function labelFor(id, saved) {
    let l = (saved && saved[id]) || KNOWN_LABELS[id];
    if (!l) {
      l = id.replace(/^context-/, "").replace(/[-_.:]+/g, " ").trim();
      l = l.charAt(0).toUpperCase() + l.slice(1);
    }
    return l.length > 24 ? l.slice(0, 23) + "\u2026" : l;
  }
  // </logic>

  // ---- Content side -----------------------------------------------------------------------------
  // Page events (mouseup, keyup, scroll) are not visible to chrome code, so a small frame script runs inside each
  // tab's content process and reports the selection back. This function is stringified, so it must not use
  // anything from the surrounding scope. `content`, `addEventListener` and `sendAsyncMessage` are frame-script globals.
  function frameScript() {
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
        const r = sel.getRangeAt(0).getBoundingClientRect();
        rect = { x: r.left, y: r.top, w: r.width, h: r.height };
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

    function report(e, summon) {
      if (timer) content.clearTimeout(timer);
      const mods = { alt: !!e.altKey, ctrl: !!e.ctrlKey, meta: !!e.metaKey, shift: !!e.shiftKey };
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
          info.summon = !!summon; // true: a key press, not a selection gesture
          sendAsyncMessage(MSG_SEL, info);
        } else if (shown && !summon) {
          shown = false;
          sendAsyncMessage(MSG_CLEAR);
        }
      }, 20);
    }

    function clear() {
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

    // The browser window asks for the current selection again (the re-summon key was pressed while focus is outside
    // the page, e.g. after Glance closed). Reply as a key-triggered report using the key state it sends.
    addMessageListener("hottip:recall", (msg) => {
      try {
        let info = null;
        if (ctx && ctx.win) {
          try { info = read(ctx.win); } catch (err) {}
        }
        if (!info) info = read(content);
        if (!info) return;
        shown = true;
        info.mods = (msg.data && msg.data.mods) || {};
        info.keys = (msg.data && msg.data.keys) || [];
        info.summon = true;
        sendAsyncMessage(MSG_SEL, info);
      } catch (err) {}
    });

    const MODS = ["Shift", "Control", "Alt", "Meta", "OS", "CapsLock"];
    addEventListener("mouseup", (e) => { if (e.button === 0) report(e); }, true);
    addEventListener("keyup", (e) => {
      if (e.shiftKey || ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A"))) report(e);
    }, true);
    addEventListener("mousedown", clear, true);
    addEventListener("keydown", (e) => { if (!MODS.includes(e.key) && !e.shiftKey) clear(); }, true);
    // A key press with text still selected: the browser decides whether it is the re-summon key.
    addEventListener("keydown", (e) => { if (!e.repeat) report(e, true); }, true);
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
    return pinnedList(flagIds, strPref("ids")).map((id) => ({ id, label: labelFor(id, null) }));
  }

  // Rebuilt on every show, so settings changes apply immediately. Null when there is nothing to show.
  function ensureTip() {
    const items = pinnedItems();
    if (!items.length) return null;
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
    tip.appendChild(h("div", "hot-tip-arrow"));
    return tip;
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

  function showTip(text, rect, browser) {
    const zoom = browser.fullZoom || 1;
    const br = browser.getBoundingClientRect();
    // Selection rect (page CSS px) -> chrome px.
    const anchor = { x: br.left + rect.x * zoom, y: br.top + rect.y * zoom, w: rect.w * zoom, h: rect.h * zoom };

    const t = ensureTip();
    if (!t) {
      log("no Hot Tips are enabled, nothing to show");
      return;
    }

    // Measure while invisible, then place.
    t.removeAttribute("hot-tip-visible");
    const size = { w: t.offsetWidth || 160, h: t.offsetHeight || 36 };
    const view = { left: br.left, top: br.top, right: br.right, bottom: br.bottom };
    const p = computePlacement(anchor, size, view, 10, 6);
    t.style.left = p.left + "px";
    t.style.top = p.top + "px";
    t.style.setProperty("--hot-tip-arrow-x", p.arrowX + "px");
    if (p.below) t.setAttribute("hot-tip-below", "");
    else t.removeAttribute("hot-tip-below");
    t.setAttribute("hot-tip-visible", "");
    current = { text, anchor };
    log("show: " + text.length + " chars at " + Math.round(p.left) + "," + Math.round(p.top) + (p.below ? " (below)" : ""));
  }

  function summonText() { return strPref("holdKey", "", TEXT_ROOT); }
  function recallText() { return resolveRecall(strPref("recallKey", "Same as summon", TEXT_ROOT), summonText()); }

  function onSelection(msg) {
    if (msg.target !== gBrowser.selectedBrowser) return; // background tab
    const d = msg.data || {};
    const { text, rect } = d;
    if (d.summon) {
      // A key press with text already selected: only the re-summon key brings the tooltip back.
      const rb = parseBinding(recallText());
      if (isEmptyBinding(rb) || !bindingMatches(rb, d)) return;
      if (tip && tip.hasAttribute("hot-tip-visible") && current && current.text === text) return; // already up
      log("re-summoned by key (" + recallText() + ")");
    } else if (!bindingMatches(parseBinding(summonText()), d)) {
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

  // The re-summon key pressed while focus is in the browser window rather than the page (right after Glance closes,
  // for instance). Tracks held keys itself, then asks the page to report its current selection.
  const heldKeys = new Set();
  function onChromeKeydown(e) {
    heldKeys.add(String(e.key).toLowerCase());
    if (e.repeat) return;
    const b = parseBinding(recallText());
    if (isEmptyBinding(b)) return;
    const state = {
      mods: { alt: !!e.altKey, ctrl: !!e.ctrlKey, meta: !!e.metaKey, shift: !!e.shiftKey },
      keys: Array.from(heldKeys)
    };
    if (!bindingMatches(b, state)) return;
    if (tip && tip.hasAttribute("hot-tip-visible")) return;
    const mm = gBrowser.selectedBrowser && gBrowser.selectedBrowser.messageManager;
    if (!mm) return;
    log("re-summon key pressed in the browser window; asking the page for its selection");
    mm.sendAsyncMessage("hottip:recall", state);
  }

  function onClear(msg) {
    if (msg.target === gBrowser.selectedBrowser) hideTip("selection cleared");
  }

  function onTipClick(e) {
    const btn = e.target.closest && e.target.closest("[hot-tip-action]");
    if (!btn) return;
    if (!current) {
      log("click ignored: tooltip no longer has a selection", true);
      return;
    }
    const action = btn.getAttribute("hot-tip-action");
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

    const src = "if (!this.__hotTip) { this.__hotTip = true; (" + frameScript.toString() + ")(); }";
    const url = "data:application/javascript;charset=utf-8," + encodeURIComponent(src);
    window.messageManager.addMessageListener("hottip:selection", onSelection);
    window.messageManager.addMessageListener("hottip:clear", onClear);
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
    window.addEventListener("keyup", (e) => heldKeys.delete(String(e.key).toLowerCase()), true);
    window.addEventListener("blur", () => heldKeys.clear());
    window.addEventListener("unload", () => {
      try {
        window.messageManager.removeMessageListener("hottip:selection", onSelection);
        window.messageManager.removeMessageListener("hottip:clear", onClear);
      } catch (e) {}
    }, { once: true });

    log("loaded; Glance " + (window.gZenGlanceManager ? "available" : "NOT available"), true);
  }

  init();
})();
