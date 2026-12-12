#!/usr/bin/env python3
"""Stamp a release: set theme.json "updatedAt" to now (UTC) and optionally bump "version".

    python3 scripts/release.py                 # new updatedAt only
    python3 scripts/release.py --version 0.6.0 # also set the version

Why this matters: Sine (the mod manager) decides whether to update a mod installed from GitHub by comparing
theme.json "updatedAt" with the installed copy's. If theme.json has no "updatedAt", Sine falls back to GitHub's repo
"updated_at", which does NOT change when you push commits, so users would never be offered the update. Run this before
every commit that changes the mod, then push to main.
"""
import argparse
import datetime
import json
import os
import re
import sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
PATH = os.path.join(ROOT, "theme.json")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--version", help="also set the version, e.g. 0.6.0")
    a = ap.parse_args()
    with open(PATH, encoding="utf-8") as f:
        theme = json.load(f)
    if a.version:
        if not re.fullmatch(r"\d+\.\d+\.\d+", a.version):
            sys.exit("--version must look like 1.2.3")
        theme["version"] = a.version
    theme["updatedAt"] = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    with open(PATH, "w", encoding="utf-8") as f:
        json.dump(theme, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"theme.json: version {theme['version']}, updatedAt {theme['updatedAt']}")


if __name__ == "__main__":
    main()
