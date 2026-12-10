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
  };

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
          }
        } catch (err) {}
      }
      if (!text) {
        const sel = win.getSelection && win.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
        text = sel.toString();
        const r = sel.getRangeAt(0).getBoundingClientRect();
        rect = { x: r.left, y: r.top, w: r.width, h: r.height };
      }
      if (!text || !text.trim() || !rect) return null;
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

  function button(action, label) {
    const b = h("div", "hot-tip-btn", { "hot-tip-action": action, role: "button" });
    b.appendChild(h("span", "hot-tip-icon"));
    const l = h("span", "hot-tip-label");
    l.textContent = label;
    b.appendChild(l);
    return b;
  }

  function ensureTip() {
    if (tip && tip.isConnected) return tip;
    tip = h("div", null, { id: TIP_ID, role: "toolbar" });
    tip.appendChild(button("search", "Search"));
    tip.appendChild(h("div", "hot-tip-sep"));
    tip.appendChild(button("copy", "Copy"));
    tip.appendChild(h("div", "hot-tip-arrow"));
    // Keep the page's selection and focus: don't let a press on the tooltip take them.
    tip.addEventListener("mousedown", (e) => e.preventDefault());
    tip.addEventListener("click", onTipClick);
    document.documentElement.appendChild(tip);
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
    const copyBtn = t.querySelector('[hot-tip-action="copy"]');
    const showCopy = pref("showCopy");
    copyBtn.style.display = showCopy ? "" : "none";
    t.querySelector(".hot-tip-sep").style.display = showCopy ? "" : "none";
    copyBtn.querySelector(".hot-tip-label").textContent = "Copy";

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
    }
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

  async function search(text, anchor) {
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
        const br = gBrowser.selectedBrowser.getBoundingClientRect();
        const data = buildGlanceData(url, anchor, br, Services.scriptSecurityManager.getSystemPrincipal());
        // With no size Zen merges in its "last link click" data over ours, so set that to our point.
        glance.lastLinkClickData = { clientX: data.clientX, clientY: data.clientY, width: 0, height: 0 };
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
