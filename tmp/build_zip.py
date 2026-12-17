#!/usr/bin/env python3
"""Deterministic zip builder for the SafeBlock extension (scratch tool).

Recipe, matching RELEASE_REPORT.md 9.2: the runtime files only, sorted by path,
manifest.json at the archive root, no directory entries, ZIP_DEFLATED, fixed
timestamp 2026-11-21 00:00:00, mode 0644.

    python3 tmp/build_zip.py <source-dir> <out.zip>
"""

import os
import sys
import zipfile

RUNTIME = [
    "content/eporner.js",
    "content/page-world.js",
    "content/youtube.js",
    "icons/icon128.png",
    "icons/icon16.png",
    "icons/icon32.png",
    "icons/icon48.png",
    "lib/compat.js",
    "lib/rules.js",
    "lib/settings.js",
    "manifest.json",
    "options/options.css",
    "options/options.html",
    "options/options.js",
    "popup/popup.css",
    "popup/popup.html",
    "popup/popup.js",
    "rules/ads_trackers.json",
    "rules/adult_filter.json",
]


def build(root, out):
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for name in sorted(RUNTIME):
            info = zipfile.ZipInfo(name, date_time=(2026, 11, 21, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            with open(os.path.join(root, name), "rb") as handle:
                archive.writestr(info, handle.read())


if __name__ == "__main__":
    build(sys.argv[1], sys.argv[2])
