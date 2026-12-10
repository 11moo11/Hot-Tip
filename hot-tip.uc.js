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
    enabled: true,      // master switch
    showCopy: true,     // show the Copy button
    minLength: 2,       // characters; shorter selections get no tooltip
    maxLength: 500,     // characters; longer selections get no tooltip
    fallbackToTab: true, // open a normal tab if Glance can't be used
    // Quick pins for common right-click items (each maps to a menu item id in FLAG_ITEMS below).
    pinSelectAll: false,
    pinTranslate: false,
    pinLookUp: false,
    pinPrint: false,
    pinPrivateSearch: false,
  };
  const FLAG_ITEMS = {
    pinSelectAll: "context-selectall",
    pinTranslate: "context-translate-selection",
    pinLookUp: "context-look-up",
    pinPrint: "context-print-selection",
    pinPrivateSearch: "context-searchselect-private",
  };

  // Free-form pins live in their own namespace (the settings validator only knows booleans and integers under
  // PREF_ROOT): "ids" is the comma-separated list of right-click menu item ids typed on the settings page or added
  // from the "Pin to Hot Tip" right-click submenu; "labels" is a JSON map id -> label saved when pinning.
  const PINS_ROOT = "zen.hottip-pins.";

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
    try { branch.setStringPref(PINS_ROOT + "labels", "{}"); } catch (e) {}
  })();
  function strPref(name, def) {
    try {
      if (P.getPrefType(PINS_ROOT + name) === P.PREF_STRING) return P.getStringPref(PINS_ROOT + name);
    } catch (e) {}
    return def === undefined ? "" : def;
  }
  function setStrPref(name, value) {
    try { P.setStringPref(PINS_ROOT + name, value); } catch (e) { log("could not save " + name + ": " + e, true); }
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
  // Search and Copy are built in; everything else comes from the pinned list.
  const BUILTIN_IDS = ["context-searchselect", "context-copy"];
  const KNOWN_LABELS = {
    "context-selectall": "Select All",
    "context-translate-selection": "Translate",
    "context-look-up": "Look Up",
    "context-print-selection": "Print Selection",
    "context-searchselect-private": "Search Private",
    "context-cut": "Cut",
    "context-paste": "Paste",
    "context-viewpartialsource-selection": "View Selection Source"
  };

  // Ids typed by a person: separated by commas, spaces, semicolons or new lines; junk is dropped.
  function parseIds(text) {
    return String(text == null ? "" : text)
      .split(/[\s,;]+/)
      .filter((x) => /^[A-Za-z0-9_.:-]+$/.test(x));
  }

  // Quick-pin ids first, then typed ones; no duplicates, no built-ins.
  function pinnedList(flagIds, text) {
    const out = [];
    for (const id of [...flagIds, ...parseIds(text)]) {
      if (!BUILTIN_IDS.includes(id) && !out.includes(id)) out.push(id);
    }
    return out;
  }

  function toggleId(text, id) {
    const ids = parseIds(text);
    const i = ids.indexOf(id);
    if (i >= 0) ids.splice(i, 1);
    else ids.push(id);
    return ids.join(", ");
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

    function report(e) {
      if (timer) content.clearTimeout(timer);
      // Let the browser finish updating the selection (double and triple clicks) before reading it.
      timer = content.setTimeout(() => {
        timer = null;
        let info = null;
        try {
          info = read(winOf(e));
        } catch (err) {}
        if (info) {
          shown = true;
          sendAsyncMessage(MSG_SEL, info);
        } else if (shown) {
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

    const MODS = ["Shift", "Control", "Alt", "Meta", "OS", "CapsLock"];
    addEventListener("mouseup", (e) => { if (e.button === 0) report(e); }, true);
    addEventListener("keyup", (e) => {
      if (e.shiftKey || ((e.ctrlKey || e.metaKey) && (e.key === "a" || e.key === "A"))) report(e);
    }, true);
    addEventListener("mousedown", clear, true);
    addEventListener("keydown", (e) => { if (!MODS.includes(e.key) && !e.shiftKey) clear(); }, true);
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

  function button(action, label, withIcon) {
    const b = h("div", "hot-tip-btn", { "hot-tip-action": action, role: "button" });
    if (withIcon) b.appendChild(h("span", "hot-tip-icon"));
    const l = h("span", "hot-tip-label");
    l.textContent = label;
    b.appendChild(l);
    return b;
  }

  // The pinned right-click items, as [{ id, label }].
  function pinnedItems() {
    const flagIds = Object.entries(FLAG_ITEMS).filter(([k]) => pref(k)).map(([, id]) => id);
    let saved = {};
    try { saved = JSON.parse(strPref("labels", "{}")) || {}; } catch (e) {}
    return pinnedList(flagIds, strPref("ids")).map((id) => ({ id, label: labelFor(id, saved) }));
  }

  // Rebuilt on every show, so settings changes (and new pins) apply immediately.
  function ensureTip() {
    if (!tip || !tip.isConnected) {
      tip = h("div", null, { id: TIP_ID, role: "toolbar" });
      // Keep the page's selection and focus: don't let a press on the tooltip take them.
      tip.addEventListener("mousedown", (e) => e.preventDefault());
      tip.addEventListener("click", onTipClick);
      document.documentElement.appendChild(tip);
    }
    tip.textContent = "";
    const buttons = [button("search", "Search", true)];
    if (pref("showCopy")) buttons.push(button("copy", "Copy", true));
    for (const it of pinnedItems()) buttons.push(button("item:" + it.id, it.label, false));
    buttons.forEach((btn, i) => {
      if (i) tip.appendChild(h("div", "hot-tip-sep"));
      tip.appendChild(btn);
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

  function onSelection(msg) {
    if (!pref("enabled")) return;
    if (msg.target !== gBrowser.selectedBrowser) return; // background tab
    const { text, rect } = msg.data || {};
    if (!isShowable(text, pref("minLength"), pref("maxLength"))) {
      log("skip: selection of " + cleanQuery(text).length + " chars is outside " + pref("minLength") + ".." + pref("maxLength"));
      hideTip("not showable");
      return;
    }
    showTip(text, rect, msg.target);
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
    const { text, anchor } = current;
    if (action === "copy") {
      try {
        Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(text);
        log("copied " + text.length + " chars");
      } catch (err) {
        log("copy failed: " + err, true);
      }
      btn.querySelector(".hot-tip-label").textContent = "Copied";
      current = null;
      hideTimer = setTimeout(() => hideTip("after copy"), 700);
    } else if (action === "search") {
      hideTip("search clicked");
      search(text, anchor);
    } else if (action.startsWith("item:")) {
      const id = action.slice(5);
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

  // ---- "Pin to Hot Tip" submenu in the right-click menu --------------------------------------------
  function togglePin(id, label) {
    const flag = Object.entries(FLAG_ITEMS).find(([, v]) => v === id);
    if (flag) {
      P.setBoolPref(PREF_ROOT + flag[0], !pref(flag[0]));
    } else {
      setStrPref("ids", toggleId(strPref("ids"), id));
      let saved = {};
      try { saved = JSON.parse(strPref("labels", "{}")) || {}; } catch (err) {}
      saved[id] = label;
      setStrPref("labels", JSON.stringify(saved));
    }
    log("toggled pin " + id);
  }

  function setupPinMenu() {
    const popup = document.getElementById("contentAreaContextMenu");
    if (!popup) return;
    popup.addEventListener("popupshowing", onPopupShowing);

    const menu = document.createXULElement("menu");
    menu.id = "hot-tip-pin-menu";
    menu.setAttribute("label", "Pin to Hot Tip");
    const sub = document.createXULElement("menupopup");
    menu.appendChild(sub);
    popup.appendChild(menu);

    // Show it only when text is selected (that's when the tooltip appears).
    popup.addEventListener("popupshowing", (e) => {
      if (e.target !== popup) return;
      let sel = false;
      try { sel = !!(window.gContextMenu && window.gContextMenu.isTextSelected); } catch (err) {}
      menu.hidden = !(sel && pref("enabled"));
    });

    sub.addEventListener("popupshowing", () => {
      while (sub.firstChild) sub.firstChild.remove();
      const pinned = new Set(pinnedItems().map((x) => x.id));
      const seen = new Set();
      for (const item of popup.querySelectorAll("menuitem")) {
        if (!item.id || item.closest("menupopup") !== popup || item.hidden || item.collapsed) continue;
        if (item.id.startsWith("hot-tip") || BUILTIN_IDS.includes(item.id) || seen.has(item.id)) continue;
        const label = item.getAttribute("label") || item.label || "";
        if (!label) continue;
        seen.add(item.id);
        const mi = document.createXULElement("menuitem");
        mi.setAttribute("type", "checkbox");
        mi.setAttribute("label", label);
        if (pinned.has(item.id)) mi.setAttribute("checked", "true");
        mi.addEventListener("command", (ev) => {
          ev.stopPropagation();
          togglePin(item.id, label);
        });
        sub.appendChild(mi);
      }
      if (!sub.firstChild) {
        const none = document.createXULElement("menuitem");
        none.setAttribute("label", "Nothing to pin here");
        none.setAttribute("disabled", "true");
        sub.appendChild(none);
      }
    });
  }

  // ---- Search in Glance -------------------------------------------------------------------------
  async function searchUrlFor(query) {
    const isPrivate = !!(window.PrivateBrowsingUtils && window.PrivateBrowsingUtils.isWindowPrivate(window));
    let engine = null;
    try {
      engine = isPrivate ? await Services.search.getDefaultPrivate() : await Services.search.getDefault();
    } catch (e) {
      try {
        await Services.search.init();
        engine = isPrivate ? Services.search.defaultPrivateEngine : Services.search.defaultEngine;
      } catch (e2) {}
    }
    if (!engine) return null;
    const submission = engine.getSubmission(query);
    log("engine: " + engine.name + (isPrivate ? " (private window)" : ""), true);
    return submission && submission.uri ? submission.uri.spec : null;
  }

  function openInTab(url) {
    if (typeof window.openTrustedLinkIn === "function") window.openTrustedLinkIn(url, "tab");
    else window.openLinkIn(url, "tab", { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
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
    try { setupPinMenu(); } catch (e) { log("could not set up the Pin menu: " + e, true); }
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
