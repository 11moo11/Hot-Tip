// Runs the browser-side show/summon decisions against mocks:  node tests/summon.test.js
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
  const state = { tipVisible: false, current: null, now: 1e6, auto: true };
  const browser = { messageManager: { sendAsyncMessage: (n, d) => calls.sent.push([n, d]) } };
  const env = {
    clamp: (v, lo2, hi2) => Math.min(hi2, Math.max(lo2, v)),
    strPref: (name, def) => (name in prefs.str ? prefs.str[name] : def === undefined ? "" : def),
    pref: (n) => prefs.num[n],
    TEXT_ROOT: "t.",
    log: (m) => calls.logs.push(m),
    showTip: (text, rect) => { calls.show.push(text); state.tipVisible = true; state.current = { text }; },
    hideTip: (why) => { calls.hide.push(why); state.tipVisible = false; },
    gBrowser: { selectedBrowser: browser },
    getTip: () => ({ hasAttribute: () => state.tipVisible }),
    getCurrent: () => state.current,
    Date: { now: () => state.now },
  };
  const body = logic + "\nlet heldKeys0;\n" + region.replace(/\btip\b/g, "getTip()").replace(/\bcurrent\b/g, "getCurrent()") +
    "\nreturn { onSelection, onChromeKeydown, heldKeys, markCleared };";
  const raw = new Function(...Object.keys(env), body)(...Object.values(env));
  // each call is a separate key press unless a test sets state.auto = false
  const api = Object.assign({}, raw, { onSelection: (m) => { if (state.auto) state.now += 1000; return raw.onSelection(m); } });
  return { api, calls, state, browser };
}

const P = (str) => ({ str, num: { minLength: 2, maxLength: 500 } });
const sel = (browser, extra) => ({ target: browser, data: Object.assign({ text: "hello", rect: { x: 0, y: 0, w: 1, h: 1 }, mods: {}, keys: [] }, extra) });

// summon key
let t = setup(P({ holdKey: "alt" }));
t.api.onSelection(sel(t.browser, { mods: { alt: true } }));
ok("selection with the summon key held shows the tooltip", t.calls.show.length === 1);
t.api.onSelection(sel(t.browser, { mods: {} }));
ok("selection without the summon key hides it", t.calls.show.length === 1 && t.calls.hide.includes("summon key not held"));

// empty summon key = always show
t = setup(P({ holdKey: "" }));
t.api.onSelection(sel(t.browser, {}));
ok("with no summon key every selection shows", t.calls.show.length === 1);

// summon-type message (key press) with default "Same as summon"
t = setup(P({ holdKey: "alt" }));
t.api.onSelection(sel(t.browser, { summon: true, mods: { alt: true } }));
ok("key press equal to the summon key re-summons (default recall)", t.calls.show.length === 1);
t.api.onSelection(sel(t.browser, { summon: true, mods: { shift: true } }));
ok("some other key press does nothing and does not hide", t.calls.show.length === 1 && t.calls.hide.length === 0);

// length limits: a normal selection obeys them, the re-summon key overrides them
t = setup(P({ holdKey: "alt" }));
const long = "x".repeat(600);
t.api.onSelection(sel(t.browser, { text: long, mods: { alt: true } }));
ok("a selection over the limit does not show", t.calls.show.length === 0);
t.api.onSelection(sel(t.browser, { text: long, summon: true, mods: { alt: true } }));
ok("the re-summon key overrides the maximum length", t.calls.show.length === 1);
t.state.tipVisible = false;
t.api.onSelection(sel(t.browser, { text: "a", summon: true, mods: { alt: true } }));
ok("and the minimum length", t.calls.show.length === 2);
t.state.tipVisible = false;
t.api.onSelection(sel(t.browser, { text: "  ", summon: true, mods: { alt: true } }));
ok("but blank text never shows", t.calls.show.length === 2);

// pressing the re-summon key while the tooltip is up dismisses it
t = setup(P({ holdKey: "alt" }));
t.api.onSelection(sel(t.browser, { mods: { alt: true } }));
ok("tooltip is up", t.state.tipVisible && t.calls.show.length === 1);
t.api.onSelection(sel(t.browser, { summon: true, mods: { alt: true } }));
ok("re-summon key while shown hides it", !t.state.tipVisible && t.calls.show.length === 1 && t.calls.hide.includes("re-summon key pressed while shown"));
t.api.onSelection(sel(t.browser, { summon: true, mods: { alt: true } }));
ok("pressing it again brings it back", t.state.tipVisible && t.calls.show.length === 2);
// plain key: the page's keydown clear hides the tooltip just before the key report arrives
t = setup(P({ holdKey: "z" }));
t.api.onSelection(sel(t.browser, { keys: ["z"] }));
t.api.markCleared(); t.state.tipVisible = false; t.state.auto = false; t.state.now += 50;
t.api.onSelection(sel(t.browser, { summon: true, keys: ["z"] }));
ok("a plain re-summon key still dismisses (clear arrived first)", t.calls.show.length === 1 && !t.state.tipVisible);
t.state.now += 1000;
t.api.onSelection(sel(t.browser, { summon: true, keys: ["z"] }));
ok("and the next press shows it again", t.calls.show.length === 2);
// in the browser window itself
t = setup(P({ holdKey: "alt" }));
t.api.onSelection(sel(t.browser, { mods: { alt: true } }));
t.api.onChromeKeydown({ key: "Alt", altKey: true, repeat: false });
ok("browser-window key press dismisses too", !t.state.tipVisible && t.calls.sent.length === 0);

// one key press seen twice (page frame script + browser window relay) must not show and then dismiss
t = setup(P({ holdKey: "alt" }));
t.state.auto = false;
t.api.onSelection(sel(t.browser, { summon: true, mods: { alt: true } }));
t.state.now += 30;
t.api.onSelection(sel(t.browser, { summon: true, mods: { alt: true } }));
ok("the duplicate of the same key press is ignored (stays shown)", t.state.tipVisible && t.calls.show.length === 1 && t.calls.hide.length === 0);
t.state.now += 1000;
t.api.onSelection(sel(t.browser, { summon: true, mods: { alt: true } }));
ok("a later press does dismiss", !t.state.tipVisible);
// a key typed into the page is left to the page's frame script
t = setup(P({ holdKey: "alt" }));
t.api.onChromeKeydown({ key: "Alt", altKey: true, target: { localName: "browser" } });
ok("browser-window handler ignores keys that went to the page", t.calls.sent.length === 0);

// summon-type message when recall is separate
t = setup(P({ holdKey: "alt", recallKey: "cmd" }));
t.api.onSelection(sel(t.browser, { summon: true, mods: { alt: true } }));
ok("with a separate re-summon key, the summon key alone does not re-summon", t.calls.show.length === 0);
t.api.onSelection(sel(t.browser, { summon: true, mods: { meta: true } }));
ok("the re-summon key does", t.calls.show.length === 1);

// no summon key and default recall: nothing to press
t = setup(P({ holdKey: "" }));
t.api.onSelection(sel(t.browser, { summon: true, mods: { alt: true } }));
ok("no re-summon key means key presses never show it", t.calls.show.length === 0);

// no duplicate when already showing the same text
t = setup(P({ holdKey: "alt" }));
t.api.onSelection(sel(t.browser, { summon: true, mods: { alt: true } }));
t.api.onSelection(sel(t.browser, { summon: true, mods: { alt: true } }));
ok("a second re-summon for the same visible text is ignored", t.calls.show.length === 1);

// background tab ignored
t = setup(P({ holdKey: "" }));
t.api.onSelection({ target: {}, data: { text: "hello", rect: {}, mods: {}, keys: [] } });
ok("selections from background tabs are ignored", t.calls.show.length === 0);

// too short
t = setup(P({ holdKey: "" }));
t.api.onSelection(sel(t.browser, { text: "a", summon: false }));
ok("length limits still apply", t.calls.show.length === 0);

// chrome keydown
t = setup(P({ holdKey: "alt" }));
t.api.onChromeKeydown({ key: "Alt", altKey: true });
ok("re-summon key in the browser window asks the page for the selection", t.calls.sent.length === 1 && t.calls.sent[0][0] === "hottip:recall" && t.calls.sent[0][1].mods.alt === true);
t.api.onChromeKeydown({ key: "Alt", altKey: true, repeat: true });
ok("auto-repeat is ignored", t.calls.sent.length === 1);
t.api.onChromeKeydown({ key: "x" });
ok("other keys are ignored", t.calls.sent.length === 1);
t.state.tipVisible = true;
t.api.onChromeKeydown({ key: "Alt", altKey: true });
ok("nothing is requested while the tooltip is already up", t.calls.sent.length === 1);

t = setup(P({ holdKey: "" }));
t.api.onChromeKeydown({ key: "Alt", altKey: true });
ok("with no re-summon key the browser window never asks", t.calls.sent.length === 0);

t = setup(P({ holdKey: "alt+z" }));
t.api.onChromeKeydown({ key: "Alt", altKey: true });
ok("a combo waits for every part", t.calls.sent.length === 0);
t.api.onChromeKeydown({ key: "z", altKey: true });
ok("the last part of a combo triggers it", t.calls.sent.length === 1);

process.exit(failed ? 1 : 0);
