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
  const calls = { show: [], hide: [], sent: [], logs: [] };
  const state = { tipVisible: false, now: 1e6 };
  const browser = { messageManager: { sendAsyncMessage: (n, d) => calls.sent.push([n, d]) } };
  const env = {
    clamp: (v, lo2, hi2) => Math.min(hi2, Math.max(lo2, v)),
    strPref: (name, def) => (name in prefs.str ? prefs.str[name] : def === undefined ? "" : def),
    pref: (n) => prefs.num[n],
    TEXT_ROOT: "t.",
    log: (m) => calls.logs.push(m),
    showTip: (text) => { calls.show.push(text); state.tipVisible = true; },
    hideTip: (why) => { calls.hide.push(why); state.tipVisible = false; },
    gBrowser: { selectedBrowser: browser },
    getTip: () => ({ hasAttribute: () => state.tipVisible }),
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
ok("selection without the summon key hides it", t.calls.show.length === 1 && t.calls.hide.includes("hold-to-show key not held"));
t = setup(P({ holdKey: "" }));
t.api.onSelection(sel(t.browser, {}));
ok("with no summon key every selection shows", t.calls.show.length === 1);
t = setup(P({ holdKey: "" }));
t.api.onSelection({ target: {}, data: { text: "hello", rect: {}, mods: {}, keys: [] } });
ok("selections from background tabs are ignored", t.calls.show.length === 0);
t = setup(P({ holdKey: "" }));
t.api.onSelection(sel(t.browser, { text: "a" }));
ok("length limits apply to selecting", t.calls.show.length === 0);

// the toggle key: showing -> gone, not showing -> back
t = setup(P({ holdKey: "", recallKey: "alt" }));
t.api.onSelection(sel(t.browser));
tap(t, "hello");
ok("tap while the tooltip is up dismisses it", !t.state.tipVisible && t.calls.show.length === 1);
tap(t, "hello");
ok("the next tap brings it back for the selection", t.state.tipVisible && t.calls.show.length === 2);
tap(t, "hello");
t.api.onSelection(sel(t.browser, { text: "another word" }));
ok("dismissing does not switch the mod off: the next selection shows as usual", t.state.tipVisible && t.calls.show[t.calls.show.length - 1] === "another word");
t = setup(P({ holdKey: "", recallKey: "alt" }));
tap(t, null);
ok("with nothing selected a tap does nothing", t.calls.show.length === 0 && !t.state.tipVisible);
tap(t, "picked");
ok("and leaves nothing switched off", t.state.tipVisible);
t = setup(P({ holdKey: "", recallKey: "alt" }));
tap(t, "x".repeat(600));
ok("asked for by key, the length limits do not apply", t.calls.show.length === 1);

// only the exact binding counts
t = setup(P({ holdKey: "", recallKey: "alt" }));
tap(t, "hello", chord({ alt: true }, ["tab"]));
tap(t, "hello", chord({ meta: true }));
ok("other keys and combos do nothing", t.calls.show.length === 0);

// same key for holding and toggling
t = setup(P({ holdKey: "alt" }));
t.api.onSelection(sel(t.browser, { mods: { alt: true } }));
tap(t, "hello");
ok("'Same as hold key': tapping it dismisses", !t.state.tipVisible);
tap(t, "hello");
ok("and tapping again brings it back", t.state.tipVisible);
for (const old of ["Same as summon", "Same as hold key"]) {
  t = setup(P({ holdKey: "alt", recallKey: old }));
  tap(t, "hello");
  ok("'" + old + "' means the hold-to-show key", t.calls.show.length === 1);
}

// no toggle key at all
t = setup(P({ holdKey: "" }));
tap(t, "hello");
ok("no toggle key: taps do nothing", t.calls.show.length === 0);

// plain key bindings
t = setup(P({ holdKey: "", recallKey: "z" }));
tap(t, "hello", chord({}, ["z"]), { editable: true });
ok("a plain key typed into a text box is just typing", t.calls.show.length === 0);
t = setup(P({ holdKey: "", recallKey: "z" }));
t.api.onSelection(sel(t.browser));
t.state.now += 500;
t.api.markCleared(); t.state.tipVisible = false; t.state.now += 80; // keydown hid it, keyup follows
t.api.onTap({ target: t.browser, data: { chord: chord({}, ["z"]), sel: { text: "hello", rect: {} } } });
ok("a plain key still counts the tooltip as showing", t.calls.show.length === 1 && !t.state.tipVisible);

// one physical tap seen twice (page + browser window relay)
t = setup(P({ holdKey: "", recallKey: "alt" }));
tap(t, "hello");
t.state.now += 30;
t.api.onTap({ target: t.browser, data: { chord: ALT, sel: { text: "hello", rect: {} } } });
ok("the duplicate is ignored", t.state.tipVisible && t.calls.show.length === 1);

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
