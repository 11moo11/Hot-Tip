// Runs the content-side frame script against a mocked page:  node tests/frame.test.js
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "hot-tip.uc.js"), "utf8");
const a = src.indexOf("function frameScript()");
const b = src.indexOf("// ---- The mod");
const fnSrc = src.slice(a, b);

let failed = 0;
const ok = (l, c) => { console.log((c ? "PASS" : "FAIL") + "  " + l); if (!c) failed++; };

function run(scenario) {
  const sent = [];
  const handlers = {};
  const listeners = {};
  const timers = [];
  const content = {
    setTimeout: (f) => { timers.push(f); return timers.length; },
    clearTimeout: (id) => { timers[id - 1] = null; },
  };
  const win = Object.assign(content, scenario.win);
  win.top = win; win.document = scenario.doc || { activeElement: null };
  const g = {
    content: win,
    sendAsyncMessage: (n, d) => sent.push([n, d]),
    addEventListener: (n, f) => { (handlers[n] = handlers[n] || []).push(f); },
    addMessageListener: (n, f) => { listeners[n] = f; },
  };
  new Function("content", "sendAsyncMessage", "addEventListener", "addMessageListener", fnSrc + "\nframeScript();")(
    g.content, g.sendAsyncMessage, g.addEventListener, g.addMessageListener);
  const fire = (name, ev) => { for (const fn of handlers[name]) fn(Object.assign({ target: { ownerGlobal: win } }, ev)); };
  const flush = () => { while (timers.length) { const f = timers.shift(); if (f) f(); } };
  return { sent, fire, flush, win, listeners };
}

const sel = (text, r) => ({
  isCollapsed: false, rangeCount: 1, toString: () => text,
  getRangeAt: () => ({ getBoundingClientRect: () => ({ left: r.x, top: r.y, width: r.w, height: r.h }) }),
});

// 1. a selection after mouseup is reported
let t = run({ win: { getSelection: () => sel("hello world", { x: 10, y: 20, w: 80, h: 16 }) } });
t.fire("mouseup", { button: 0 }); t.flush();
ok("mouseup with a selection reports text and rect",
  t.sent.length === 1 && t.sent[0][0] === "hottip:selection" && t.sent[0][1].text === "hello world" && t.sent[0][1].rect.x === 10);

// 2. clicking clears
t.fire("mousedown", {});
ok("mousedown after showing sends clear", t.sent.length === 2 && t.sent[1][0] === "hottip:clear");
t.fire("mousedown", {});
ok("a second mousedown does not repeat the clear", t.sent.length === 2);

// 3. right-click does nothing
t = run({ win: { getSelection: () => sel("x", { x: 0, y: 0, w: 1, h: 1 }) } });
t.fire("mouseup", { button: 2 }); t.flush();
ok("right button mouseup is ignored", t.sent.length === 0);

// 4. no selection -> nothing
t = run({ win: { getSelection: () => ({ isCollapsed: true, rangeCount: 0 }) } });
t.fire("mouseup", { button: 0 }); t.flush();
ok("collapsed selection reports nothing", t.sent.length === 0);

// 5. text field selection
const input = { localName: "input", type: "text", value: "abcdef", selectionStart: 1, selectionEnd: 4,
  getBoundingClientRect: () => ({ left: 5, top: 6, width: 100, height: 20 }) };
t = run({ doc: { activeElement: input }, win: { getSelection: () => ({ isCollapsed: true, rangeCount: 0 }) } });
t.fire("mouseup", { button: 0 }); t.flush();
ok("selection inside an input is read from the field", t.sent.length === 1 && t.sent[0][1].text === "bcd");

// 6. password fields never report
const pw = Object.assign({}, input, { type: "password" });
t = run({ doc: { activeElement: pw }, win: { getSelection: () => sel("secret", { x: 0, y: 0, w: 1, h: 1 }) } });
t.fire("mouseup", { button: 0 }); t.flush();
ok("password field selection is never reported", t.sent.length === 0);

// 7. keyboard selection and modifier-only keys
t = run({ win: { getSelection: () => sel("kb", { x: 1, y: 1, w: 5, h: 5 }) } });
t.fire("keyup", { shiftKey: true, key: "ArrowRight" }); t.flush();
ok("shift+arrow keyup reports", t.sent.length === 1);
t.fire("keydown", { key: "Shift", shiftKey: true });
ok("pressing Shift alone does not clear", t.sent.length === 1);
t.fire("keydown", { key: "x" });
ok("typing a character clears", t.sent.length === 2 && t.sent[1][0] === "hottip:clear");

// 8. scroll clears; a pending report is cancelled
t = run({ win: { getSelection: () => sel("s", { x: 1, y: 1, w: 5, h: 5 }) } });
t.fire("mouseup", { button: 0 }); t.flush();
t.fire("scroll", {});
ok("scroll clears the tooltip", t.sent.length === 2 && t.sent[1][0] === "hottip:clear");
t.fire("mouseup", { button: 0 }); t.fire("mousedown", {}); t.flush();
ok("mousedown cancels a pending report", t.sent.length === 2);

// 9. context menu request
{
  const events = [];
  const el = { nodeType: 1, isConnected: true, dispatchEvent: (e) => { events.push(e); return true; } };
  const w = { MouseEvent: function (type, init) { this.type = type; Object.assign(this, init); }, mozInnerScreenX: 100, mozInnerScreenY: 50,
    getSelection: () => Object.assign(sel("pick me", { x: 10, y: 20, w: 80, h: 16 }), { focusNode: el }) };
  t = run({ win: w });
  t.listeners["hottip:contextmenu"]();
  ok("context menu request with no selection reports failure", t.sent.length === 1 && t.sent[0][0] === "hottip:ctxfail");
  t.fire("mouseup", { button: 0 }); t.flush();
  t.listeners["hottip:contextmenu"]();
  const ev = events[0];
  ok("a contextmenu event is dispatched on the selection's element", events.length === 1 && ev.type === "contextmenu" && ev.button === 2 && ev.bubbles);
  ok("its point is the selection centre, with screen coords", ev.clientX === 50 && ev.clientY === 28 && ev.screenX === 150 && ev.screenY === 78);
}

// 10. modifier and held-key state travels with the report
{
  t = run({ win: { getSelection: () => sel("held", { x: 1, y: 1, w: 5, h: 5 }) } });
  t.fire("keydown", { key: "Z", shiftKey: false });
  t.fire("mouseup", { button: 0, altKey: true }); t.flush();
  const d = t.sent.find((m) => m[0] === "hottip:selection")[1];
  ok("report carries the modifier state", d.mods.alt === true && d.mods.ctrl === false);
  ok("report carries held keys (lower-cased)", d.keys.includes("z"));
  t.fire("keyup", { key: "z" });
  t.fire("mousedown", {});
  t.fire("mouseup", { button: 0 }); t.flush();
  const d2 = t.sent.filter((m) => m[0] === "hottip:selection").pop()[1];
  ok("a released key is no longer reported", !d2.keys.includes("z"));
  t.fire("keydown", { key: "q" }); t.fire("blur", {});
  t.fire("mouseup", { button: 0 }); t.flush();
  const d3 = t.sent.filter((m) => m[0] === "hottip:selection").pop()[1];
  ok("losing focus forgets held keys", d3.keys.length === 0);
}

// 11. key presses with text selected are reported as summon attempts
{
  t = run({ win: { getSelection: () => sel("still selected", { x: 1, y: 1, w: 5, h: 5 }) } });
  t.fire("keydown", { key: "Alt", altKey: true }); t.flush();
  const m = t.sent.filter((x) => x[0] === "hottip:selection");
  ok("a key press with a selection sends a summon report", m.length === 1 && m[0][1].summon === true && m[0][1].mods.alt === true);
  t.fire("keydown", { key: "Alt", altKey: true, repeat: true }); t.flush();
  ok("auto-repeat does not resend", t.sent.filter((x) => x[0] === "hottip:selection").length === 1);
  const t2 = run({ win: { getSelection: () => ({ isCollapsed: true, rangeCount: 0 }) } });
  t2.fire("keydown", { key: "Alt", altKey: true }); t2.flush();
  ok("a key press with no selection sends nothing", t2.sent.length === 0);
  t.fire("mouseup", { button: 0 }); t.flush();
  ok("a normal selection report is not marked as a summon", t.sent.filter((x) => x[0] === "hottip:selection").pop()[1].summon === false);
}

// 12. the browser window asks for the selection again
{
  t = run({ win: { getSelection: () => sel("recalled", { x: 4, y: 4, w: 8, h: 8 }) } });
  t.listeners["hottip:recall"]({ data: { mods: { alt: true }, keys: ["x"] } });
  const r = t.sent.find((x) => x[0] === "hottip:selection");
  ok("recall replies with the selection and the key state it was given", r && r[1].text === "recalled" && r[1].summon === true && r[1].mods.alt === true && r[1].keys[0] === "x");
  const t3 = run({ win: { getSelection: () => ({ isCollapsed: true, rangeCount: 0 }) } });
  t3.listeners["hottip:recall"]({ data: {} });
  ok("recall with nothing selected stays silent", t3.sent.length === 0);
}

process.exit(failed ? 1 : 0);
