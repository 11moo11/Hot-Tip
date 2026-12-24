// Runs the browser-side summon-key and toggle-key decisions against mocks:  node tests/summon.test.js
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "hot-tip.uc.js"), "utf8");

const lo = src.indexOf("// <logic>"), hi = src.indexOf("// </logic>");
const logic = src.slice(lo, hi);
const a = src.indexOf("  function summonText()");
const b = src.indexOf("  function onClear(msg)");
const region = src.slice(a, b);

let failed = 0;
const ok = (l, c) => { console.log((c ? "PASS" : "FAIL") + "  " + l); if (!c) failed++; };

function setup(prefs) {
  const calls = { show: [], hide: [], toast: [], sent: [], logs: [] };
  const state = { tipVisible: false, now: 1e6, off: false };
  const browser = { messageManager: { sendAsyncMessage: (n, d) => calls.sent.push([n, d]) } };
  const env = {
    clamp: (v, lo2, hi2) => Math.min(hi2, Math.max(lo2, v)),
    strPref: (name, def) => (name in prefs.str ? prefs.str[name] : def === undefined ? "" : def),
    pref: (n) => prefs.num[n],
    TEXT_ROOT: "t.",
    log: (m) => calls.logs.push(m),
    showTip: (text) => { calls.show.push(text); state.tipVisible = true; },
    hideTip: (why) => { calls.hide.push(why); state.tipVisible = false; },
    toast: (text) => calls.toast.push(text),
    gBrowser: { selectedBrowser: browser },
    getTip: () => ({ hasAttribute: () => state.tipVisible }),
    P: { getBoolPref: () => state.off, setBoolPref: (_, v) => { state.off = v; } },
    Date: { now: () => state.now },
  };
  const body = logic + "\n" + region.replace(/\btip\b/g, "getTip()") +
    "\nreturn { onSelection, onTap, onChromeKeydown, onChromeKeyup, markCleared };";
  const api = new Function(...Object.keys(env), body)(...Object.values(env));
  return { api, calls, state, browser };
}

const P = (str) => ({ str, num: { minLength: 2, maxLength: 500 } });
const sel = (browser, extra) => ({ target: browser, data: Object.assign({ text: "hello", rect: { x: 0, y: 0, w: 1, h: 1 }, mods: {}, keys: [] }, extra) });
const chord = (mods, keys) => ({ mods: Object.assign({ alt: false, ctrl: false, meta: false, shift: false }, mods), keys: keys || [], since: 80 });
const ALT = chord({ alt: true }, ["alt"].slice(1));
// one tap, a second after the last thing that happened
const tap = (t, text, c, extra) => {
  t.state.now += 1000;
  t.api.onTap({ target: t.browser, data: Object.assign({ chord: c || ALT, sel: text == null ? null : { text, rect: {} } }, extra) });
};

// summon key
let t = setup(P({ holdKey: "alt" }));
t.api.onSelection(sel(t.browser, { mods: { alt: true } }));
ok("selection with the summon key held shows the tooltip", t.calls.show.length === 1);
t.api.onSelection(sel(t.browser, { mods: {} }));
ok("selection without the summon key hides it", t.calls.show.length === 1 && t.calls.hide.includes("summon key not held"));
t = setup(P({ holdKey: "" }));
t.api.onSelection(sel(t.browser, {}));
ok("with no summon key every selection shows", t.calls.show.length === 1);
t = setup(P({ holdKey: "" }));
t.api.onSelection({ target: {}, data: { text: "hello", rect: {}, mods: {}, keys: [] } });
ok("selections from background tabs are ignored", t.calls.show.length === 0);
t = setup(P({ holdKey: "" }));
t.api.onSelection(sel(t.browser, { text: "a" }));
ok("length limits apply to selecting", t.calls.show.length === 0);

// the toggle: showing -> off, off -> on, and it stays that way
t = setup(P({ holdKey: "", recallKey: "alt" }));
t.api.onSelection(sel(t.browser));
tap(t, "hello");
ok("tap while the tooltip is up turns Hot Tip off", t.state.off && !t.state.tipVisible && t.calls.toast.join() === "Hot Tip off");
t.api.onSelection(sel(t.browser));
ok("while off, selecting shows nothing", t.calls.show.length === 1 && !t.state.tipVisible);
tap(t, "hello");
ok("the next tap turns it on and shows the tooltip for the selection", !t.state.off && t.state.tipVisible && t.calls.show.length === 2);
t = setup(P({ holdKey: "", recallKey: "alt" }));
tap(t, null);
ok("tap with nothing selected turns it off", t.state.off && t.calls.toast.join() === "Hot Tip off");
tap(t, null);
ok("and again turns it on, saying so", !t.state.off && t.calls.toast.join() === "Hot Tip off,Hot Tip on" && t.calls.show.length === 0);

// still brings the tooltip back after Glance was closed
t = setup(P({ holdKey: "", recallKey: "alt" }));
tap(t, "still selected");
ok("on, hidden, text selected: the tap shows it", !t.state.off && t.calls.show[0] === "still selected");
tap(t, "x".repeat(600));
ok("(the tooltip is up, so that tap turns it off)", t.state.off);
tap(t, "x".repeat(600));
ok("asked for by key, the length limits do not apply", t.calls.show[t.calls.show.length - 1].length === 600);

// only the exact binding counts
t = setup(P({ holdKey: "", recallKey: "alt" }));
tap(t, "hello", chord({ alt: true }, ["tab"]));
tap(t, "hello", chord({ meta: true }));
ok("other keys and combos do nothing", !t.state.off && t.calls.show.length === 0 && t.calls.toast.length === 0);

// same key for summoning and toggling
t = setup(P({ holdKey: "alt" }));
t.api.onSelection(sel(t.browser, { mods: { alt: true } }));
tap(t, "hello");
ok("'Same as summon': tapping the summon key toggles", t.state.off);

// no toggle key at all: nothing can switch it off, and an old off state is ignored
t = setup(P({ holdKey: "" }));
tap(t, "hello");
ok("no toggle key: taps do nothing", !t.state.off && t.calls.show.length === 0);
t.state.off = true;
t.api.onSelection(sel(t.browser));
ok("no toggle key: a leftover off state does not hide the tooltip for good", t.calls.show.length === 1);

// plain key bindings
t = setup(P({ holdKey: "", recallKey: "z" }));
tap(t, "hello", chord({}, ["z"]), { editable: true });
ok("a plain key typed into a text box is just typing", !t.state.off && t.calls.show.length === 0);
t = setup(P({ holdKey: "", recallKey: "z" }));
t.api.onSelection(sel(t.browser));
t.state.now += 500;
t.api.markCleared(); t.state.tipVisible = false; t.state.now += 80; // keydown hid it, keyup follows
t.api.onTap({ target: t.browser, data: { chord: chord({}, ["z"]), sel: { text: "hello", rect: {} } } });
ok("a plain key still counts the tooltip as showing", t.state.off);

// one physical tap seen twice (page + browser window relay)
t = setup(P({ holdKey: "", recallKey: "alt" }));
tap(t, "hello");
t.state.now += 30;
t.api.onTap({ target: t.browser, data: { chord: ALT, sel: { text: "hello", rect: {} } } });
ok("the duplicate is ignored", !t.state.off && t.calls.show.length === 1);

// taps while focus is in the browser window
const press = (t, down, up) => { t.api.onChromeKeydown(down); t.api.onChromeKeyup(up || { key: down.key }); };
t = setup(P({ holdKey: "alt" }));
press(t, { key: "Alt", altKey: true });
ok("a tap in the browser window asks the page for its selection", t.calls.sent.length === 1 && t.calls.sent[0][0] === "hottip:recall" && t.calls.sent[0][1].chord.mods.alt === true);
press(t, { key: "x" });
ok("other keys are ignored", t.calls.sent.length === 1);
press(t, { key: "Alt", altKey: true, target: { localName: "browser" } }, { key: "Alt", target: { localName: "browser" } });
ok("keys that went to the page are left to the page", t.calls.sent.length === 1);
t.api.onChromeKeydown({ key: "Alt", altKey: true });
t.state.now += 900;
t.api.onChromeKeyup({ key: "Alt" });
ok("holding the key is not a tap", t.calls.sent.length === 1);
t = setup(P({ holdKey: "alt+z" }));
press(t, { key: "Alt", altKey: true });
ok("a combo needs every part", t.calls.sent.length === 0);
t.api.onChromeKeydown({ key: "Alt", altKey: true });
t.api.onChromeKeydown({ key: "z", altKey: true });
t.api.onChromeKeyup({ key: "z" });
ok("the whole combo tapped works", t.calls.sent.length === 1);

process.exit(failed ? 1 : 0);
