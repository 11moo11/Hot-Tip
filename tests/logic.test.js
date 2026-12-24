// Runs the pure logic from the userscript in node:  node tests/logic.test.js
// The userscript wraps testable functions in `// <logic>` ... `// </logic>` markers; this extracts that block.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const scriptFile = fs.readdirSync(root).find((f) => f.endsWith(".uc.js"));
const src = fs.readFileSync(path.join(root, scriptFile), "utf8");

function block(name) {
  const a = src.indexOf(`// <${name}>`);
  const b = src.indexOf(`// </${name}>`);
  if (a < 0 || b < 0) throw new Error(`no // <${name}> block in ${scriptFile}`);
  return src.slice(a, b);
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const { cleanQuery, isShowable, computePlacement, buildGlanceData, parseIds, pinnedList, labelFor, parseBinding, bindingMatches, isEmptyBinding, resolveRecall, orderPins } = new Function(
  "clamp",
  block("logic") + "\nreturn { cleanQuery, isShowable, computePlacement, buildGlanceData, parseIds, pinnedList, labelFor, parseBinding, bindingMatches, isEmptyBinding, resolveRecall, orderPins };"
)(clamp);

let failed = 0;
function ok(label, cond) {
  console.log((cond ? "PASS" : "FAIL") + "  " + label);
  if (!cond) failed++;
}

// cleanQuery / isShowable
ok("whitespace is collapsed", cleanQuery("  foo \n\t bar  ") === "foo bar");
ok("null/undefined become empty", cleanQuery(null) === "" && cleanQuery(undefined) === "");
ok("below the minimum is hidden", !isShowable("a", 2, 500));
ok("at the minimum is shown", isShowable("ab", 2, 500));
ok("whitespace-only is hidden", !isShowable("   \n ", 1, 500));
ok("over the maximum is hidden", !isShowable("x".repeat(501), 2, 500));
ok("exactly the maximum is shown", isShowable("x".repeat(500), 2, 500));
ok("a minimum of 0 is treated as 1", !isShowable("", 0, 500) && isShowable("a", 0, 500));

// computePlacement
const view = { left: 0, top: 100, right: 1000, bottom: 800 };
const tip = { w: 160, h: 36 };
let p = computePlacement({ x: 400, y: 400, w: 100, h: 20 }, tip, view, 10, 6);
ok("normal: sits above, centred", !p.below && p.left === 450 - 80 && p.top === 400 - 10 - 36);
ok("normal: arrow points at the selection centre", p.arrowX === 80);
p = computePlacement({ x: 400, y: 110, w: 100, h: 20 }, tip, view, 10, 6);
ok("near the top: flips below", p.below && p.top === 130 + 10);
p = computePlacement({ x: 0, y: 400, w: 20, h: 20 }, tip, view, 10, 6);
ok("left edge: clamped inside the margin", p.left === 6);
ok("left edge: arrow still points at the selection", p.arrowX === 16);
p = computePlacement({ x: 990, y: 400, w: 10, h: 20 }, tip, view, 10, 6);
ok("right edge: clamped inside the margin", p.left === 1000 - 160 - 6);
ok("right edge: arrow clamped to the pill", p.arrowX <= 160 - 16 && p.arrowX >= 16);
p = computePlacement({ x: 400, y: -500, w: 100, h: 20 }, tip, view, 10, 6);
ok("selection scrolled above the view: stays inside", p.top >= view.top + 6 && p.top <= view.bottom);
p = computePlacement({ x: 400, y: 5000, w: 100, h: 20 }, tip, view, 10, 6);
ok("selection below the view: stays inside", p.top + tip.h <= view.bottom);
p = computePlacement({ x: 0, y: 400, w: 50, h: 20 }, { w: 2000, h: 36 }, view, 10, 6);
ok("tooltip wider than the view does not produce NaN", Number.isFinite(p.left) && Number.isFinite(p.arrowX));

// buildGlanceData
const principal = { fake: "principal" };
const g = buildGlanceData("https://example.com/?q=x", { x: 300, y: 250, w: 100, h: 20 }, { left: 100, top: 80 }, principal);
ok("glance origin is the selection centre, relative to the browser", g.clientX === 250 && g.clientY === 180);
ok("glance size is 0 so Zen skips its element snapshot", g.width === 0 && g.height === 0);
ok("glance data carries url and principal", g.url === "https://example.com/?q=x" && g.triggeringPrincipal === principal);

// pinned items
ok("ids split on commas, spaces and new lines", parseIds("a-b, c_d;e\nf g").join("|") === "a-b|c_d|e|f|g");
ok("junk ids are dropped", parseIds("ok, bad!id, <x>, fine.1").join("|") === "ok|fine.1");
ok("empty/null give no ids", parseIds("").length === 0 && parseIds(null).length === 0);
ok("quick pins come first, typed ones after", pinnedList(["context-selectall"], "context-cut").join("|") === "context-selectall|context-cut");
const AL = { search: "context-searchselect", copy: "context-copy", selectall: "context-selectall" };
const base = ["context-searchselect", "context-copy", "context-selectall"];
ok("order: listed names go first", orderPins(base, "copy, select all", AL).join("|") === "context-copy|context-selectall|context-searchselect");
ok("order: empty keeps the default", orderPins(base, "", AL).join("|") === base.join("|"));
ok("order: unknown and switched-off names are ignored", orderPins(base, "nope, cut, copy", AL).join("|") === "context-copy|context-searchselect|context-selectall");
ok("order: ids work, case and spacing do not matter", orderPins(base, " Context-Selectall ; COPY", AL).join("|") === "context-selectall|context-copy|context-searchselect");
ok("order: repeats count once", orderPins(base, "copy, copy", AL).length === 3);
ok("duplicates are removed", pinnedList(["context-cut"], "context-cut, context-cut").length === 1);
ok("Search and Copy are ordinary pins and dedupe like any other", pinnedList(["context-searchselect", "context-copy"], "context-copy, context-cut").join("|") === "context-searchselect|context-copy|context-cut");
ok("Search and Copy have friendly labels", labelFor("context-searchselect", null) === "Search" && labelFor("context-copy", null) === "Copy");
ok("saved label wins", labelFor("context-selectall", { "context-selectall": "Pick all" }) === "Pick all");
ok("known label used", labelFor("context-selectall", {}) === "Select All");
ok("unknown id gets a readable label", labelFor("context-foo-bar", null) === "Foo bar");
ok("long labels are shortened", labelFor("x", { x: "A".repeat(40) }).length === 24);

// hold-key binding
const st = (mods, keys) => ({ mods: Object.assign({ alt: false, ctrl: false, meta: false, shift: false }, mods), keys: keys || [] });
ok("an empty binding always matches", bindingMatches(parseBinding(""), st({})) && bindingMatches(parseBinding(null), st({})));
ok("alt needs alt held", bindingMatches(parseBinding("alt"), st({ alt: true })) && !bindingMatches(parseBinding("alt"), st({})));
ok("'option' and 'opt' mean alt", parseBinding("Option").mods.alt && parseBinding("opt").mods.alt);
ok("cmd/command/meta mean meta", parseBinding("cmd").mods.meta && parseBinding("Command").mods.meta && parseBinding("meta").mods.meta);
ok("combos need every part", !bindingMatches(parseBinding("ctrl+shift"), st({ ctrl: true })) && bindingMatches(parseBinding("ctrl + shift"), st({ ctrl: true, shift: true })));
ok("extra held modifiers are fine", bindingMatches(parseBinding("alt"), st({ alt: true, shift: true })));
ok("a plain key must be held", bindingMatches(parseBinding("z"), st({}, ["z"])) && !bindingMatches(parseBinding("z"), st({}, ["x"])));
ok("modifier plus key", bindingMatches(parseBinding("alt+z"), st({ alt: true }, ["z"])) && !bindingMatches(parseBinding("alt+z"), st({ alt: true })));
ok("'space' means the space key", parseBinding("space").keys[0] === " ");
ok("missing state never matches a real binding", !bindingMatches(parseBinding("alt"), undefined));

// re-summon key
ok("an empty binding is empty", isEmptyBinding(parseBinding("")) && !isEmptyBinding(parseBinding("alt")) && !isEmptyBinding(parseBinding("z")));
ok("'Same as summon' follows the summon key", resolveRecall("Same as summon", "alt") === "alt");
ok("empty re-summon follows the summon key", resolveRecall("", "ctrl+shift") === "ctrl+shift" && resolveRecall(null, "cmd") === "cmd");
ok("'same' in any case counts", resolveRecall("SAME AS SUMMON", "alt") === "alt" && resolveRecall("same", "alt") === "alt");
ok("a typed key overrides the summon key", resolveRecall("cmd", "alt") === "cmd");
ok("same-as-summon with no summon key is empty (nothing to press)", isEmptyBinding(parseBinding(resolveRecall("Same as summon", ""))));
ok("a key starting with the letters 'same' is not mistaken for 'same as'", resolveRecall("sameness", "alt") === "sameness");

process.exit(failed ? 1 : 0);
