// Guards the update mechanism:  node tests/release.test.js
// Sine only offers an update when theme.json "updatedAt" is newer than the installed copy's, and GitHub's own
// repo "updated_at" does not move on push. So every change to the mod must also move "updatedAt"
// (python3 scripts/release.py).
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const root = path.join(__dirname, "..");
const theme = JSON.parse(fs.readFileSync(path.join(root, "theme.json"), "utf8"));

let failed = 0;
const ok = (l, c) => { console.log((c ? "PASS" : "FAIL") + "  " + l); if (!c) failed++; };

const stamp = theme.updatedAt;
ok("theme.json has an updatedAt", typeof stamp === "string" && stamp.length > 0);
ok("updatedAt is a full UTC timestamp (not just a date), so two releases on one day both count", /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(stamp || ""));
const t = Date.parse(stamp);
ok("updatedAt parses as a date", Number.isFinite(t));
ok("updatedAt is not in the future", t <= Date.now() + 5 * 60 * 1000);
ok("updatedAt is not before createdAt", t >= Date.parse(theme.createdAt));
ok("version looks like x.y.z", /^\d+\.\d+\.\d+$/.test(theme.version));

// "Did the mod change without a new updatedAt?" (skipped if git isn't available)
const CODE = ["hot-tip.uc.js", "hot-tip-settings.uc.js", "hot-tip.css", "preferences.json"];
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
try {
  const stampAt = (rev) => {
    try { return JSON.parse(git("show", rev + ":theme.json")).updatedAt; } catch (e) { return undefined; }
  };
  const dirty = git("diff", "--name-only", "HEAD").split("\n").filter(Boolean);
  if (dirty.length) {
    const codeChanged = dirty.some((f) => CODE.includes(f));
    ok("working tree: code changes come with a new updatedAt", !codeChanged || stamp !== stampAt("HEAD"));
  } else {
    const changed = git("diff", "--name-only", "HEAD~1", "HEAD").split("\n").filter(Boolean);
    const codeChanged = changed.some((f) => CODE.includes(f));
    ok("last commit: code changes came with a new updatedAt", !codeChanged || stampAt("HEAD") !== stampAt("HEAD~1"));
  }
} catch (e) {
  console.log("SKIP  git history check (git unavailable or no parent commit)");
}

process.exit(failed ? 1 : 0);
