#!/usr/bin/env python3
"""Check the Chrome Web Store submission pack against the extension itself.

``store/listing.md`` quotes facts a store reviewer can verify by reading the
package: the manifest version, the two permission names, the YouTube match
pattern, the number of rules in each list, the two storage keys and their
defaults. If any of those change, the justifications stop being true. This script
re-reads both sides and fails when they disagree; it also checks the store's field
limits and the screenshot files.

    python3 tools/check_store_pack.py

Standard library only, read-only, no network. Exit 0 when every check passes.
"""

import json
import os
import re
import struct
import sys

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACK = os.path.join(REPO_ROOT, "store", "listing.md")
POLICY = os.path.join(REPO_ROOT, "store", "privacy-policy.md")
SHOTS = os.path.join(REPO_ROOT, "store", "screenshots")

# Store limits as shown in the developer dashboard.
SUMMARY_LIMIT = 132
DESCRIPTION_LIMIT = 16000
JUSTIFICATION_LIMIT = 1000

# The publish errors this pack exists to clear, as quoted at the top of it.
BLOCKERS = [
    "A justification for declarativeNetRequest is required",
    "A justification for host permission use is required",
    "A justification for storage is required",
    "At least one screenshot or video is required",
    "The single purpose description is required",
    "certify that your data usage complies",
    "You must provide a contact email",
    "You must verify the publisher's contact email",
]

failures = []
checks = 0


def check(name, condition, detail=""):
    global checks
    checks += 1
    if condition:
        print("  PASS  " + name)
    else:
        failures.append(name + ((" -- " + detail) if detail else ""))
        print("  FAIL  " + name + ((" -- " + detail) if detail else ""))


def read(path):
    with open(path, encoding="utf-8") as handle:
        return handle.read()


def fenced_blocks(text):
    return re.findall(r"```\n(.*?)\n```", text, re.S)


def png_size(path):
    with open(path, "rb") as handle:
        head = handle.read(33)
    if head[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    width, height = struct.unpack(">II", head[16:24])
    return width, height


def main():
    pack = read(PACK)
    manifest = json.loads(read(os.path.join(REPO_ROOT, "manifest.json")))
    ads = json.loads(read(os.path.join(REPO_ROOT, "rules", "ads_trackers.json")))
    adult = json.loads(read(os.path.join(REPO_ROOT, "rules", "adult_filter.json")))
    settings_js = read(os.path.join(REPO_ROOT, "lib", "settings.js"))
    blocks = fenced_blocks(pack)

    print("Manifest and rule lists vs the pack")
    check("manifest version quoted", 'version `%s`' % manifest["version"] in pack,
          "manifest is " + manifest["version"])
    for permission in manifest["permissions"]:
        check("permission %r named" % permission, permission in pack)
    check("no host_permissions in manifest", "host_permissions" not in manifest)
    entries = manifest["content_scripts"]
    check("three content_scripts entries", len(entries) == 3, "found " + str(len(entries)))
    youtube_matches = ["*://*.youtube.com/*"]
    eporner_matches = ["*://*.eporner.com/*"]
    check("YouTube match pattern quoted", youtube_matches[0] in pack,
          str(youtube_matches))
    check("EPORNER match pattern quoted", eporner_matches[0] in pack,
          str(eporner_matches))
    check("two content scripts are YouTube only",
          [entry.get("matches") for entry in entries[:2]] ==
          [youtube_matches, youtube_matches],
          str([entry.get("matches") for entry in entries]))
    check("the third content script matches only EPORNER",
          entries[2].get("matches") == eporner_matches,
          str(entries[2].get("matches")))
    check("ads ruleset declared enabled",
          manifest["declarative_net_request"]["rule_resources"][0]["enabled"] is True)
    check("adult ruleset declared disabled",
          manifest["declarative_net_request"]["rule_resources"][1]["enabled"] is False)

    # Bounds and counts come from the file; base only anchors the reserved id
    # band (ads from 1, adult from 1000), so an out-of-band id still fails.
    for name, rules, base, priority in (
            ("ads_trackers.json", ads, 1, 1),
            ("adult_filter.json", adult, 1000, 2)):
        ids = [rule["id"] for rule in rules]
        count = len(ids)
        low = min(ids) if ids else base
        high = max(ids) if ids else base - 1
        check("%s is %d rules" % (name, high - low + 1),
              count == high - low + 1, "found " + str(count))
        # The ids must be exactly the contiguous run from the first id to the
        # last: a duplicate, a gap or an id outside that run breaks the range.
        check("%s ids %d-%d" % (name, low, high),
              ids == list(range(low, high + 1)))
        check("%s ids start at %d" % (name, base),
              count > 0 and low == base, "found " + (str(low) if ids else "no ids"))
        check("%s all block actions" % name,
              {rule["action"]["type"] for rule in rules} == {"block"})
        check("%s priority %d" % (name, priority),
              {rule["priority"] for rule in rules} == {priority})
        check("%s rule count quoted in the pack" % name,
              "%d rules" % count in pack)

    check("storage keys quoted",
          "adBlocking" in pack and "adultFilter" in pack)
    check("adBlocking defaults to true",
          re.search(r"adBlocking:\s*true", settings_js) is not None)
    check("adultFilter defaults to false",
          re.search(r"adultFilter:\s*false", settings_js) is not None)

    print("Extension API surface vs the pack")
    namespaces = set()
    for folder in ("lib", "content", "popup", "options"):
        for name in sorted(os.listdir(os.path.join(REPO_ROOT, folder))):
            if not name.endswith(".js"):
                continue
            text = read(os.path.join(REPO_ROOT, folder, name))
            namespaces.update(re.findall(r"\bbrowser\.([A-Za-z0-9_]+)", text))
    check("only the two justified API namespaces are used",
          namespaces == {"storage", "declarativeNetRequest"}, str(sorted(namespaces)))
    for namespace in sorted(namespaces):
        check("API namespace %r named in the pack" % namespace, namespace in pack)
    check("storage justification names the change listener",
          "onChanged" in pack)
    dnr_blocks = [block for block in blocks if block.startswith("SafeBlock is an ad")]
    check("declarativeNetRequest justification scopes its only-call claim",
          len(dnr_blocks) == 1 and "only declarativeNetRequest" in dnr_blocks[0],
          "storage calls exist too, so the claim must be scoped to declarativeNetRequest")

    print("Store fields and limits")
    summary = [block for block in blocks if block.startswith("Blocks ads and trackers")]
    check("summary block present", len(summary) == 1)
    if summary:
        check("summary within %d characters" % SUMMARY_LIMIT,
              len(summary[0]) <= SUMMARY_LIMIT, "%d characters" % len(summary[0]))
        check("summary length quoted in the pack matches",
              "%d characters" % len(summary[0]) in pack)
    description = [block for block in blocks
                   if block.startswith("SafeBlock blocks advertising")]
    check("detailed description block present", len(description) == 1)
    if description:
        check("description within %d characters" % DESCRIPTION_LIMIT,
              len(description[0]) <= DESCRIPTION_LIMIT)
    justifications = [block for block in blocks
                      if block.startswith(("SafeBlock is an ad", "Used only to remember",
                                           "The only site access"))]
    check("three justification blocks present", len(justifications) == 3,
          "found " + str(len(justifications)))
    for block in justifications:
        check("justification within %d characters" % JUSTIFICATION_LIMIT,
              len(block) <= JUSTIFICATION_LIMIT, "%d characters" % len(block))

    print("Publish blockers")
    for phrase in BLOCKERS:
        check("blocker covered: " + phrase[:48], phrase in pack)
    for section in ("## 3. Single purpose", "## 4.1", "## 4.2", "## 4.3",
                    "## 5. Privacy practices", "## 8. Screenshots",
                    "## 9. Contact email", "## 10. Pre-submit checklist"):
        check("section present: " + section, section in pack)

    print("Privacy policy and screenshots")
    check("privacy policy file exists", os.path.isfile(POLICY))
    policy_text = read(POLICY) if os.path.isfile(POLICY) else ""
    check("policy states no data collection",
          "does not collect" in policy_text)
    check("policy covers the two storage keys",
          "adBlocking" in policy_text and "adultFilter" in policy_text)
    check("policy URL present in the pack",
          "https://github.com/radu1006/SafeBlock/blob/main/store/privacy-policy.md" in pack)
    check("policy URL points at this path",
          "store/privacy-policy.md" in pack)

    for name in sorted(os.listdir(SHOTS)):
        if not name.endswith(".png"):
            continue
        size = png_size(os.path.join(SHOTS, name))
        check("screenshot %s is 1280x800 or 640x400" % name,
              size in ((1280, 800), (640, 400)), str(size))
        check("screenshot %s named in the pack" % name, name in pack)

    print()
    if failures:
        print("RESULT: %d of %d checks FAILED" % (len(failures), checks))
        for failure in failures:
            print("  - " + failure)
        return 1
    print("RESULT: all %d checks passed" % checks)
    return 0


if __name__ == "__main__":
    sys.exit(main())
