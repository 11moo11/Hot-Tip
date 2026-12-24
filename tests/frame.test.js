// Runs the content-side frame script against a mocked page:  node tests/frame.test.js
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "hot-tip.uc.js"), "utf8");
const a = src.indexOf("function frameScript(createTap)");
const b = src.indexOf("// ---- The mod");
const fnSrc = src.slice(a, b);
const logic = src.slice(src.indexOf("// <logic>"), src.indexOf("// </logic>"));
const makeTapDetector = new Function("clamp", logic + "\nreturn makeTapDetector;")((v) => v);

let failed = 0;
const ok = (l, c) => { console.log((c ? "PASS" : "FAIL") + "  " + l); if (!c) failed++; };

function run(scenario) {
  const sent = [];
  const taps = []; // toggle-key taps are kept apart from the selection messages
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
    sendAsyncMessage: (n, d) => (n === "hottip:tap" ? taps : sent).push([n, d]),
    addEventListener: (n, f) => { (handlers[n] = handlers[n] || []).push(f); },
    addMessageListener: (n, f) => { listeners[n] = f; },
  };
  new Function("content", "sendAsyncMessage", "addEventListener", "addMessageListener", "createTap", fnSrc + "\nframeScript(createTap);")(
    g.content, g.sendAsyncMessage, g.addEventListener, g.addMessageListener, makeTapDetector);
  const fire = (name, ev) => { for (const fn of handlers[name]) fn(Object.assign({ target: { ownerGlobal: win } }, ev)); };
  const flush = () => { while (timers.length) { const f = timers.shift(); if (f) f(); } };
  return { sent, taps, fire, flush, win, listeners };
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

const shows = (x) => x.sent.filter((m) => m[0] === "hottip:selection").length;
// 7. keyboard selection: hidden while modifiers are held, shown after the last one is released
t = run({ win: { getSelection: () => sel("kb", { x: 1, y: 1, w: 5, h: 5 }) } });
t.fire("keydown", { key: "Control", ctrlKey: true });
t.fire("keydown", { key: "Shift", ctrlKey: true, shiftKey: true });
t.fire("keydown", { key: "ArrowRight", ctrlKey: true, shiftKey: true });
t.fire("keyup", { key: "ArrowRight", ctrlKey: true, shiftKey: true }); t.flush();
t.fire("keydown", { key: "ArrowRight", ctrlKey: true, shiftKey: true });
t.fire("keyup", { key: "ArrowRight", ctrlKey: true, shiftKey: true }); t.flush();
ok("ctrl+shift+arrows never report while the modifiers are held", shows(t) === 0);
t.fire("keyup", { key: "Control", shiftKey: true }); t.flush();
ok("still held: shift", shows(t) === 0);
t.fire("keyup", { key: "Shift" }); t.flush();
ok("last modifier released: the tooltip appears", shows(t) === 1);
const first = t.sent.find((m) => m[0] === "hottip:selection");
ok("with the modifiers used during the gesture", first[1].mods.ctrl === true && first[1].mods.shift === true);
let before = t.sent.length;
t.fire("keydown", { key: "Shift", shiftKey: true });
ok("pressing Shift alone does not clear", t.sent.length === before);
t.fire("keydown", { key: "x" });
ok("typing a character clears", t.sent.length === before + 1 && t.sent[before][0] === "hottip:clear");

// 7b. extending again hides it; a new key press during the settle delay cancels the pending show
t = run({ win: { getSelection: () => sel("kb", { x: 1, y: 1, w: 5, h: 5 }) } });
t.fire("keydown", { key: "Shift", shiftKey: true });
t.fire("keydown", { key: "ArrowLeft", shiftKey: true });
t.fire("keyup", { key: "ArrowLeft", shiftKey: true });
t.fire("keyup", { key: "Shift" });
t.fire("keydown", { key: "Shift", shiftKey: true });
t.fire("keydown", { key: "ArrowLeft", shiftKey: true });
t.flush();
ok("a new step during the settle delay cancels the pending tooltip", shows(t) === 0);
t.fire("keyup", { key: "ArrowLeft", shiftKey: true });
t.fire("keyup", { key: "Shift" }); t.flush();
ok("and releasing at last shows it", shows(t) === 1);
t.fire("keydown", { key: "ArrowRight", shiftKey: true });
ok("extending a shown selection hides the tooltip again", shows(t) === 1 && t.sent[t.sent.length - 1][0] === "hottip:clear");

// 7c. ctrl+A still reports straight away
t = run({ win: { getSelection: () => sel("all", { x: 1, y: 1, w: 5, h: 5 }) } });
t.fire("keydown", { key: "Control", ctrlKey: true });
t.fire("keyup", { key: "a", ctrlKey: true }); t.flush();
ok("ctrl+A reports immediately", t.sent.length === 1);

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

// 12. the browser window asks for the selection again
{
  // a tap sent back from the browser window gets the current selection
  t = run({ win: { getSelection: () => sel("recalled", { x: 4, y: 4, w: 8, h: 8 }) } });
  t.listeners["hottip:recall"]({ data: { chord: { mods: { alt: true }, keys: ["alt"] }, editable: false } });
  ok("recall replies with the tap and the selection", t.taps.length === 1 && t.taps[0][1].sel.text === "recalled" && t.taps[0][1].chord.mods.alt === true);
  const t3 = run({ win: { getSelection: () => ({ isCollapsed: true, rangeCount: 0 }) } });
  t3.listeners["hottip:recall"]({ data: { chord: { mods: {}, keys: [] } } });
  ok("recall with nothing selected still answers, with no selection", t3.taps.length === 1 && t3.taps[0][1].sel === null);
}

// toggle-key taps from the page
{
  const make = () => run({ win: { getSelection: () => sel("tap", { x: 1, y: 1, w: 5, h: 5 }) } });
  t = make();
  t.fire("keydown", { key: "Alt", altKey: true });
  t.fire("keyup", { key: "Alt" });
  ok("a quick press and release is sent as a tap", t.taps.length === 1 && t.taps[0][1].chord.mods.alt === true && t.taps[0][1].sel.text === "tap");
  t = make();
  t.fire("keydown", { key: "Alt", altKey: true });
  t.fire("mousedown", { button: 0 });
  t.fire("mouseup", { button: 0, altKey: true });
  t.fire("keyup", { key: "Alt" });
  ok("holding the key while dragging is not a tap", t.taps.length === 0);
  t = make();
  t.fire("mousedown", { button: 0 });
  t.fire("keydown", { key: "Alt", altKey: true });
  t.fire("mouseup", { button: 0, altKey: true });
  t.fire("keyup", { key: "Alt" });
  ok("pressing it mid-drag is not a tap either", t.taps.length === 0);
  t = make();
  t.fire("keydown", { key: "Alt", altKey: true });
  t.fire("blur", {});
  t.fire("keyup", { key: "Alt" });
  ok("Alt+Tab away is not a tap", t.taps.length === 0);
  t = make();
  t.fire("keydown", { key: "z" });
  t.fire("keyup", { key: "z", target: { localName: "input", ownerGlobal: t.win } });
  ok("typing in a text box is flagged as such", t.taps.length === 1 && t.taps[0][1].editable === true);
}

// 13. the tooltip points at the mean of the selected text, not the range's bounding box
{
  const textNode = (value, rects) => ({ nodeType: 3, nodeValue: value, rects });
  const mk = (nodes, bounding, extra) => {
    const range = Object.assign({
      commonAncestorContainer: { nodeType: 1 },
      startContainer: null, endContainer: null, startOffset: 0, endOffset: 0,
      intersectsNode: () => true,
      getBoundingClientRect: () => bounding,
    }, extra);
    const doc = {
      activeElement: null,
      createTreeWalker: () => { let i = 0; return { nextNode: () => nodes[i++] || null }; },
      createRange: () => { const r = { node: null, selectNodeContents(n) { this.node = n; }, setStart() {}, setEnd() {}, getClientRects() { return this.node.rects; } }; return r; },
    };
    return { doc, win: { getSelection: () => ({ isCollapsed: false, rangeCount: 1, toString: () => "£33.90", getRangeAt: () => range, focusNode: { nodeType: 1 } }) } };
  };
  // The range's bounding box spans the whole row (45..785) but the highlighted text is at 660..730.
  let m = mk([textNode("Grand total:", []), textNode("£33.90", [{ left: 660, top: 250, width: 70, height: 30 }])], { left: 45, top: 250, width: 740, height: 30 });
  t = run({ win: m.win, doc: m.doc });
  t.fire("mouseup", { button: 0 }); t.flush();
  let rr = t.sent.find((x) => x[0] === "hottip:selection")[1].rect;
  ok("a wide range box no longer aims the tooltip at empty space", rr.x === 695 && rr.w === 0 && rr.y === 250 && rr.h === 30);

  // Two lines of different lengths: the longer line pulls the mean its way (area weighted)
  m = mk([textNode("two lines", [{ left: 100, top: 100, width: 300, height: 20 }, { left: 100, top: 120, width: 100, height: 20 }])], { left: 100, top: 100, width: 300, height: 40 });
  t = run({ win: m.win, doc: m.doc });
  t.fire("mouseup", { button: 0 }); t.flush();
  rr = t.sent.find((x) => x[0] === "hottip:selection")[1].rect;
  ok("multi-line mean is area weighted (250*6000+150*2000)/8000 = 225", rr.x === 225 && rr.y === 100 && rr.h === 40);

  // Text the range runs through that is not on screen must not pull the tooltip away from what is highlighted.
  m = mk([
    Object.assign(textNode("title", [{ left: 60, top: 40, width: 600, height: 40 }]), { parentElement: { id: "title", contains: (h) => h === "hitTitle" } }),
    Object.assign(textNode("clipped", [{ left: 60, top: 780, width: 500, height: 20 }]), { parentElement: { id: "clip", contains: () => false } })
  ], { left: 60, top: 40, width: 600, height: 760 });
  m.doc.elementFromPoint = (x, y) => (y < 100 ? "hitTitle" : "somethingElse");
  m.win.innerWidth = 800; m.win.innerHeight = 900;
  t = run({ win: m.win, doc: m.doc });
  t.fire("mouseup", { button: 0 }); t.flush();
  rr = t.sent.find((x) => x[0] === "hottip:selection")[1].rect;
  ok("hidden text in the range is ignored", rr.x === 360 && rr.y === 40 && rr.h === 40);

  // Off-screen text is ignored even without hit testing
  m = mk([textNode("a", [{ left: 100, top: 100, width: 100, height: 20 }]), textNode("b", [{ left: 100, top: 5000, width: 100, height: 20 }])], { left: 100, top: 100, width: 100, height: 4920 });
  m.win.innerWidth = 800; m.win.innerHeight = 900;
  t = run({ win: m.win, doc: m.doc });
  t.fire("mouseup", { button: 0 }); t.flush();
  rr = t.sent.find((x) => x[0] === "hottip:selection")[1].rect;
  ok("text below the viewport is ignored", rr.y === 100 && rr.h === 20);

  // Nothing measurable: fall back to the range's bounding box
  m = mk([textNode("hidden", [])], { left: 10, top: 20, width: 80, height: 16 });
  t = run({ win: m.win, doc: m.doc });
  t.fire("mouseup", { button: 0 }); t.flush();
  rr = t.sent.find((x) => x[0] === "hottip:selection")[1].rect;
  ok("falls back to the bounding box when no text boxes can be measured", rr.x === 10 && rr.w === 80);

  // The page blocks measuring: still works
  m = mk([], { left: 5, top: 6, width: 7, height: 8 });
  m.doc.createTreeWalker = () => { throw new Error("nope"); };
  t = run({ win: m.win, doc: m.doc });
  t.fire("mouseup", { button: 0 }); t.flush();
  rr = t.sent.find((x) => x[0] === "hottip:selection")[1].rect;
  ok("a failure while measuring falls back instead of breaking", rr.x === 5 && rr.w === 7);
}

process.exit(failed ? 1 : 0);
