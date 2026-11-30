#!/usr/bin/env python3
"""Check the ad/tracker ruleset that carries the video pre-roll and YouTube rules.

The rules added for video pre-roll coverage are easy to get wrong in a way no
static checker would notice: a ``urlFilter`` with the wrong anchors silently
matches nothing, and one that is too broad blocks the page the user is trying to
watch. This script compiles the shipped filter syntax into regular expressions
(``*``, ``^``, ``||``, ``|``) and asserts, against sample URLs, which requests
the browser would block and which it would leave alone.

It also re-checks the structural invariants of both rulesets: a top-level JSON
array, ids contiguous from the documented first id, unique, ``block`` action,
and the expected priority. Each video-ad rule must also carry the ``media``
resource type, because a pre-roll creative is fetched as a media request.

    python3 tools/check_ad_rules.py

Standard library only, read-only, no network. Exit 0 when every check passes.
"""

import json
import os
import re
import sys

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ADS = os.path.join(REPO_ROOT, "rules", "ads_trackers.json")
ADULT = os.path.join(REPO_ROOT, "rules", "adult_filter.json")

BASE_TYPES = ["main_frame", "sub_frame", "script", "image", "xmlhttprequest",
              "ping", "object"]

# Every ad network below has an exact ``||domain^`` entry in EasyList's adserver
# list for the host that serves the ad, not just for the vendor's marketing site.
# They serve the video pre-roll, interstitial and pop-under inventory on tube
# sites. The two path rules reproduce uBlock Origin uAssets entries for the VAST
# ad request a player makes before a pre-roll.
VIDEO_AD_FILTERS = [
    "||exoclick.com^",
    "||exosrv.com^",
    "||trafficjunky.net^",
    "||trafficjunky.com^",
    "||juicyads.com^",
    "||juicyads.me^",
    "||ero-advertising.com^",
    "||adnium.com^",
    "||clickadu.com^",
    "||clickadu.net^",
    "||clickadu.io^",
    "||hilltopads.com^",
    "||hilltopads.net^",
    "||adsterraserver.com^",
    "||exdynsrv.com^",
    "||realsrv.com^",
    "||realsrvcdn.com^",
    "||tsyndicate.com^",
    "||popads.net^",
    "||popads.media^",
    "||popcash.net^",
    # VAST is the ad-server response format a player fetches before it can play
    # a pre-roll. Both orderings appear in the wild and in uBlock Origin's list.
    "/vast.php?idzone=",
    "/vast.php?*&idzone=",
]

# YouTube network blocks AdGuard for Chrome 5.6.2.9 ships in the filter lists it
# bundles (ADGUARD_REVIEW.md G3, .verify/adguard_rea/filter_lists.txt):
#   filter_2.txt:142844  ||youtube.com/pagead/
#   filter_2.txt:142845  ||youtube.com/youtubei/v1/player/ad_break
#   filter_2.txt:142908  ||youtube.com/get_video_info?*adunit$~third-party
#   filter_2.txt:44091   ||youtube.com/get_video_info?*=adunit&$important
#   filter_3.txt:130585  ||youtube.com/api/stats/ads?
# A DNR ``urlFilter`` carries no ``$`` modifiers, so the two get_video_info
# entries collapse into the one filter below that both of them match. The
# trailing ``?`` on the stats rule is kept from the filter text: the endpoint is
# only ever called with a query string.
YOUTUBE_AD_FILTERS = [
    "||youtube.com/youtubei/v1/player/ad_break",
    "||youtube.com/pagead/",
    "||youtube.com/get_video_info?*adunit",
    "||youtube.com/api/stats/ads?",
]

# (url, should_be_blocked, why)
SAMPLES = [
    # The page the user opens, and the site's own media: never blocked.
    ("https://www.xvideos.com/video.abc123/example-title", False,
     "the video page itself must load"),
    ("https://www.xvideos.com/", False, "the site root must load"),
    ("https://cdn77-pic.xvideos-cdn.com/videos/thumbs/1.jpg", False,
     "first-party thumbnails must load"),
    # Pre-roll delivery: the VAST request that precedes playback.
    ("https://www.xvideos.com/vast.php?idzone=1234&exo=1", True,
     "first-party VAST request for a pre-roll"),
    ("https://www.xvideos.com/vast.php?exo=1&idzone=1234", True,
     "VAST request with idzone later in the query"),
    ("https://exosrv.com/vast.php?idzone=9", True,
     "third-party VAST request"),
    # Third-party ad networks.
    ("https://js.exoclick.com/v1.js", True, "ExoClick ad script"),
    ("https://ads.exoclick.com/ads.js", True, "ExoClick ad script"),
    ("https://syndication.exoclick.com/ads-iframe-display.php", True,
     "ExoClick ad frame"),
    ("https://a.realsrv.com/nativeads-v2.js", True, "RealSRV native ad script"),
    ("https://cdn.trafficjunky.net/banner.js", True, "TrafficJunky banner"),
    ("https://popads.net/pop.js", True, "PopAds pop-under"),
    ("https://cdn.hilltopads.net/ad.js", True, "HilltopAds creative"),
    ("https://adsterraserver.com/x.js", True, "Adsterra creative"),
    ("https://adnium.com/tag.js", True, "Adnium tag"),
    ("https://juicyads.com/jads.php", True, "JuicyAds ad call"),
    ("https://ads.ero-advertising.com/adspace/1", True,
     "EroAdvertising ad space"),
    # Lookalikes that a sloppy anchor must not catch.
    ("https://notexoclick.com/a.js", False,
     "a domain that only ends with the ad domain's name"),
    ("https://exoclick.com.evil.example/a.js", False,
     "the ad domain used as a subdomain of another host"),
    ("https://example.com/", False, "ordinary site"),
    # The four YouTube network blocks AdGuard ships (see YOUTUBE_AD_FILTERS).
    ("https://www.youtube.com/youtubei/v1/player/ad_break?key=AIza", True,
     "the player's ad-break endpoint"),
    ("https://www.youtube.com/pagead/ads?client=ca-pub-1", True,
     "a pagead/ ad request on YouTube's own host"),
    ("https://www.youtube.com/get_video_info?video_id=abc&adunit=1", True,
     "get_video_info carrying an ad unit"),
    ("https://www.youtube.com/api/stats/ads?cid=abc", True,
     "the ad stats beacon"),
    # Playback and ordinary YouTube traffic that must keep working.
    ("https://www.youtube.com/watch?v=dQw4w9WgXcQ", False,
     "the watch page itself must load"),
    ("https://www.youtube.com/youtubei/v1/player?key=AIza", False,
     "the player call next to ad_break must not be blocked"),
    ("https://www.youtube.com/get_video_info?video_id=abc", False,
     "get_video_info without an ad unit is playback metadata"),
    ("https://youtube.com.evil.example/pagead/ads", False,
     "the YouTube host used as a subdomain of another host"),
]


def compile_filter(url_filter):
    """Translate a DNR urlFilter into a regex over the whole request URL.

    Only the syntax the shipped rules use is implemented: ``*`` wildcard,
    ``^`` separator, a leading ``||`` domain anchor and a trailing ``|``.
    """
    pattern = url_filter
    anchored_domain = pattern.startswith("||")
    end_anchored = pattern.endswith("|") and not pattern.endswith("||")
    if anchored_domain:
        pattern = pattern[2:]
    if end_anchored:
        pattern = pattern[:-1]

    out = []
    if anchored_domain:
        # After the scheme, the filter has to start at the host itself or at a
        # subdomain label; "notexoclick.com" must not match "||exoclick.com^".
        out.append(r"^(?:[a-z][a-z0-9+.\-]*:)?//(?:[^/?#]*\.)?")
    else:
        out.append(r".*")
    for char in pattern:
        if char == "*":
            out.append(".*")
        elif char == "^":
            out.append(r"(?:[^a-z0-9_\-.%]|$)")
        else:
            out.append(re.escape(char))
    if end_anchored:
        out.append("$")
    return re.compile("".join(out), re.IGNORECASE)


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


def load(path):
    with open(path, encoding="utf-8") as handle:
        return json.load(handle)


def check_shape(name, rules, first_id, priority):
    check(name + " is a top-level JSON array of rules", isinstance(rules, list)
          and rules, "not a non-empty array")
    ids = [rule.get("id") for rule in rules]
    check(name + " ids are contiguous from %d" % first_id,
          ids == list(range(first_id, first_id + len(rules))), str(ids[:3]))
    check(name + " ids are unique", len(set(ids)) == len(ids))
    check(name + " every action is block",
          {rule.get("action", {}).get("type") for rule in rules} == {"block"})
    check(name + " every priority is %d" % priority,
          {rule.get("priority") for rule in rules} == {priority})
    filters = [rule.get("condition", {}).get("urlFilter") for rule in rules]
    check(name + " every rule has a string urlFilter",
          all(isinstance(value, str) and value for value in filters))
    check(name + " urlFilters are unique", len(set(filters)) == len(filters))


def main():
    ads = load(ADS)
    adult = load(ADULT)

    print("Ruleset shape")
    check_shape("ads_trackers.json", ads, 1, 1)
    check_shape("adult_filter.json", adult, 1000, 2)

    print("Video pre-roll rules")
    by_filter = {rule["condition"]["urlFilter"]: rule for rule in ads}
    for url_filter in VIDEO_AD_FILTERS:
        check("rule present: " + url_filter, url_filter in by_filter)
    video_rules = [by_filter[name] for name in VIDEO_AD_FILTERS if name in by_filter]
    check("every video rule blocks media requests",
          all("media" in rule["condition"].get("resourceTypes", [])
              for rule in video_rules),
          "a pre-roll creative is a media request")
    check("every video rule also blocks the baseline resource types",
          all(set(BASE_TYPES) <= set(rule["condition"].get("resourceTypes", []))
              for rule in video_rules))

    print("YouTube network rules")
    for url_filter in YOUTUBE_AD_FILTERS:
        check("rule present: " + url_filter, url_filter in by_filter)
    check("the pagead rule never covers main_frame",
          "main_frame" not in by_filter.get("||youtube.com/pagead/", {}).get(
              "condition", {}).get("resourceTypes", []),
          "a top-level pagead/ navigation would get an error page")

    print("Filter matching")
    compiled = [(rule["condition"]["urlFilter"], compile_filter(
        rule["condition"]["urlFilter"])) for rule in ads]
    for url, expected, why in SAMPLES:
        hits = [name for name, pattern in compiled if pattern.search(url)]
        blocked = bool(hits)
        check(("blocks   " if expected else "allows   ") + url,
              blocked == expected,
              why + ("; matched " + ", ".join(hits) if blocked else
                     "; expected a match"))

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
