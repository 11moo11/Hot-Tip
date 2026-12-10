// Runs the browser-side "run a right-click item" code against a mocked context menu:  node tests/menu.test.js
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "hot-tip.uc.js"), "utf8");
const a = src.indexOf("  let pendingRun = null;");
const b = src.indexOf('  // The right-click menu itself is never modified');
const code = src.slice(a, b);

let failed = 0;
const ok = (l, c) => { console.log((c ? "PASS" : "FAIL") + "  " + l); if (!c) failed++; };

function setup({ items, declined, noGcm }) {
  const logs = [];
  const sent = [];
  const cleaned = { hiding: 0 };
  const popup = {
    querySelector: (sel) => items[sel.replace(/^#/, "")] || null,
  };
  const win = {
    gContextMenu: noGcm ? null : { hiding: () => cleaned.hiding++ },
    updateEditUIVisibility: () => {},
  };
  const timers = [];
  const env = {
    document: { getElementById: (id) => (id === "contentAreaContextMenu" ? popup : null) },
    gBrowser: { selectedBrowser: { messageManager: { sendAsyncMessage: (n) => sent.push(n) } } },
    window: win,
    CSS: { escape: (x) => x },
    log: (m) => logs.push(m),
    setTimeout: (f, ms) => { timers.push([f, ms]); return timers.length; },
    clearTimeout: () => {},
  };
  const api = new Function(...Object.keys(env), code + "\nreturn { runMenuItem, onPopupShowing };")(...Object.values(env));
  const show = () => {
    const ev = { target: popup, currentTarget: popup, defaultPrevented: !!declined, preventDefault() { this.defaultPrevented = true; this.cancelled = true; } };
    api.onPopupShowing(ev);
    return ev;
  };
  return { api, show, sent, logs, cleaned, win, timers };
}

(async () => {
  // happy path
  let ran = 0;
  let t = setup({ items: { "context-searchselect": { hidden: false, disabled: false, doCommand: () => ran++ } } });
  let p = t.api.runMenuItem("context-searchselect");
  ok("asks the page to open a context menu", t.sent[0] === "hottip:contextmenu");
  const ev = t.show();
  ok("runs the item and cancels the popup", (await p) === true && ran === 1 && ev.cancelled === true);
  t.timers.filter(([, ms]) => ms === 0).forEach(([f]) => f());
  ok("cleans up gContextMenu afterwards", t.win.gContextMenu === null && t.cleaned.hiding === 1);

  // popup showing without a pending run is left alone
  t = setup({ items: {} });
  const ev2 = t.show();
  ok("a normal right-click is not touched", !ev2.cancelled);

  // hidden item
  t = setup({ items: { x: { hidden: true, doCommand: () => ran++ } } });
  p = t.api.runMenuItem("x"); t.show();
  ok("a hidden item is not run", (await p) === false);

  // disabled item
  t = setup({ items: { x: { hidden: false, disabled: true, doCommand: () => { throw new Error("no"); } } } });
  p = t.api.runMenuItem("x"); t.show();
  ok("a disabled item is not run", (await p) === false);

  // missing item
  t = setup({ items: {} });
  p = t.api.runMenuItem("nope"); t.show();
  ok("a missing item fails cleanly", (await p) === false);

  // command throws
  t = setup({ items: { x: { hidden: false, disabled: false, doCommand: () => { throw new Error("boom"); } } } });
  p = t.api.runMenuItem("x"); t.show();
  ok("a throwing command fails cleanly", (await p) === false);

  // Firefox declined to show a menu
  t = setup({ items: { x: { hidden: false, disabled: false, doCommand: () => ran++ } }, declined: true });
  const before = ran;
  p = t.api.runMenuItem("x"); t.show();
  ok("a menu Firefox declined runs nothing", (await p) === false && ran === before);

  // timeout
  t = setup({ items: {} });
  p = t.api.runMenuItem("x");
  t.timers.find(([, ms]) => ms === 2000)[0]();
  ok("times out if no menu ever opens", (await p) === false);

  // a second request supersedes the first
  t = setup({ items: { y: { hidden: false, disabled: false, doCommand: () => ran++ } } });
  const p1 = t.api.runMenuItem("y");
  const p2 = t.api.runMenuItem("y");
  t.show();
  ok("a newer request supersedes an older one", (await p1) === false && (await p2) === true);

  process.exit(failed ? 1 : 0);
})();
