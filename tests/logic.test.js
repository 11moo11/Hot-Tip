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
const { cleanQuery, isShowable, computePlacement, buildGlanceData, parseIds, pinnedList, toggleId, labelFor } = new Function(
  "clamp",
  block("logic") + "\nreturn { cleanQuery, isShowable, computePlacement, buildGlanceData, parseIds, pinnedList, toggleId, labelFor };"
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
ok("duplicates are removed", pinnedList(["context-cut"], "context-cut, context-cut").length === 1);
ok("built-in Search and Copy are never added twice", pinnedList([], "context-copy, context-searchselect, context-cut").join("|") === "context-cut");
ok("toggle adds an id", toggleId("a", "b") === "a, b");
ok("toggle removes an id", toggleId("a, b", "a") === "b");
ok("toggle on empty text", toggleId("", "x") === "x");
ok("saved label wins", labelFor("context-selectall", { "context-selectall": "Pick all" }) === "Pick all");
ok("known label used", labelFor("context-selectall", {}) === "Select All");
ok("unknown id gets a readable label", labelFor("context-foo-bar", null) === "Foo bar");
ok("long labels are shortened", labelFor("x", { x: "A".repeat(40) }).length === 24);

process.exit(failed ? 1 : 0);
