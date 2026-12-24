// Pure logic of the settings-page script:  node tests/settings.test.js
const fs = require("fs");
const path = require("path");
const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const grab = (src) => src.slice(src.indexOf("// <logic>"), src.indexOf("// </logic>"));
let failed = 0;
const ok = (l, c) => { console.log((c ? "PASS" : "FAIL") + "  " + l); if (!c) failed++; };

const S = new Function("LABELS", grab(read("hot-tip-settings.uc.js")) + "\nreturn { parseIds, orderPins, currentOrder, moveItem, planAdd, labelFor };")({ "context-copy": "Copy" });
const M = new Function("clamp", grab(read("hot-tip.uc.js")) + "\nreturn { parseIds, pinnedList, orderPins };")((v) => v);

const AL = { search: "context-searchselect", copy: "context-copy", selectall: "context-selectall" };
const flags = ["context-searchselect", "context-copy", "context-selectall"];
const cases = ["", "copy", "copy, select all", "selectall; search", "nope, copy", "context-selectall, copy"];
for (const c of cases) {
  const mine = S.currentOrder(flags, "context-cut", c, AL).join("|");
  const theirs = M.orderPins(M.pinnedList(flags, "context-cut"), c, AL).join("|");
  ok("settings list agrees with the tooltip for order text '" + c + "'", mine === theirs);
}
const FI = { pinSearch: "context-searchselect", pinCopy: "context-copy", pinSelectAll: "context-selectall" };
ok("add by name ticks the quick pick", S.planAdd("Select All", "", FI, AL).flag === "pinSelectAll");
ok("add by a quick pick's id ticks it too", S.planAdd("context-copy", "", FI, AL).flag === "pinCopy");
ok("add another id to the list once", S.planAdd("context-savepage", "context-cut", FI, AL).ids === "context-cut, context-savepage" && S.planAdd("context-cut", "context-cut", FI, AL).ids === "context-cut");
ok("something that is not an id is refused", S.planAdd("not an id!", "", FI, AL) === null && S.planAdd("  ", "", FI, AL) === null);
ok("moveItem moves down", S.moveItem(["a", "b", "c"], 0, 2).join("") === "bca");
ok("moveItem moves up", S.moveItem(["a", "b", "c"], 2, 0).join("") === "cab");
ok("moveItem out of range is a no-op", S.moveItem(["a", "b"], 5, 0).join("") === "ab");
ok("labels: known and made-up", S.labelFor("context-copy") === "Copy" && S.labelFor("context-bookmarkpage") === "Bookmarkpage");

// the file parses and has the guard
const src = read("hot-tip-settings.uc.js");
try { new Function(src); ok("settings script parses", true); } catch (e) { ok("settings script parses: " + e.message, false); }
const theme = JSON.parse(read("theme.json"));
ok("theme.json registers the settings script for about:preferences", theme.scripts["hot-tip-settings.uc.js"] && theme.scripts["hot-tip-settings.uc.js"].include.some((i) => i.startsWith("about:preferences")));
process.exit(failed ? 1 : 0);
