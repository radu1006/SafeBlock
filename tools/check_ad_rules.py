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

# AdGuard Tracking Protection filter 3 (2.1.17.90, fresh capture
# .verify/adguard_rea/tracking3_2026-12-14.txt) YouTube-family endpoint blocks.
# They are beacon/XHR endpoints, so they use the same narrow resource set as the
# existing YouTube endpoint rules and never cover main_frame. AdGuard's one
# Tracking-filter YouTube exception is @@||s.youtube.com/api/stats/playback?;
# none of these narrow paths intersects it, so every URL AdGuard allows here is
# also allowed by this ruleset (checked in WG2_SAMPLES below).
TRACKING_TYPES = ["xmlhttprequest", "ping", "other"]
YOUTUBE_TRACKING_FILTERS = [
    "||youtube.com/pcs/activeview?xai=",
    "||youtube-nocookie.com/youtubei/v1/log_event?",
    "||youtube-nocookie.com/api/stats/qoe?",
    "||youtube-nocookie.com/api/stats/atr?ns=",
    "||youtube-nocookie.com/gen_204?",
    "||youtube.com/youtubei/v1/log_event?",
    "||youtube.com/api/stats/qoe?fmt=",
    "||youtube.com/csi_204?",
    "||youtube.com/gen_204",
    "||youtube.com/player_204?",
    "||youtube.com/ptracking?html5=1&",
    "||youtubekids.com/api/stats/ads?",
    "||youtubekids.com/api/stats/qoe?",
    "||youtubekids.com/ptracking?",
    "||fcmatch.youtube.com/pixel",
]

# First-party URL-path ad rules from AdGuard Base/Tracking. Only the narrow
# paths are included: the broad ||google.com/pagead/ and the
# ||google.com/pagead/landing? path are paired with
# @@||google.com/pagead/landing$domain=godaddy.com in AdGuard, which needs
# initiator-scoped allow rules (W7), so they are left out to avoid a known
# false positive. Pagead path requests use the same resource set as the
# existing ||youtube.com/pagead/ rule; initplayback is $xmlhttprequest in
# AdGuard, so it shares the endpoint set.
PAGEAD_TYPES = ["sub_frame", "script", "image", "xmlhttprequest", "ping",
                "object", "other"]
FIRST_PARTY_PATH_RULES = [
    ("||google.com/pagead/1p-user-list/", PAGEAD_TYPES),
    ("||google.com/pagead/conversion_async.js", PAGEAD_TYPES),
    ("||google.com/pagead/drt/", PAGEAD_TYPES),
    ("||google.com/pagead/form-data/", PAGEAD_TYPES),
    ("||google.com/pagead/1p-conversion/", PAGEAD_TYPES),
    ("||googlevideo.com/initplayback?source=youtube&*&c=TVHTML5&oad=",
     TRACKING_TYPES),
]

NEW_RULES = ([(name, list(TRACKING_TYPES)) for name in YOUTUBE_TRACKING_FILTERS]
             + [(name, list(types)) for name, types in FIRST_PARTY_PATH_RULES])
EXPECTED_ADS_RULES = 136 + len(NEW_RULES)
EXPECTED_ADULT_RULES = 181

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

# Positive and keep-working negative URLs for every WG-2 rule (YouTube-family
# tracking endpoints and first-party URL paths), plus the AdGuard allow
# exceptions that must remain allowed.
WG2_SAMPLES = [
    # ||youtube.com/pcs/activeview?xai=
    ("https://www.youtube.com/pcs/activeview?xai=AKAOjst&v=1", True,
     "YouTube activeview ad beacon"),
    ("https://www.youtube.com/pcs/activeview?other=1", False,
     "activeview without the xai query parameter"),
    # ||youtube-nocookie.com/youtubei/v1/log_event?
    ("https://www.youtube-nocookie.com/youtubei/v1/log_event?alt=json", True,
     "youtube-nocookie log_event beacon"),
    ("https://www.youtube-nocookie.com/youtubei/v1/player?key=AIza", False,
     "the embed player call next to log_event must work"),
    # ||youtube-nocookie.com/api/stats/qoe?
    ("https://www.youtube-nocookie.com/api/stats/qoe?fmt=json&c=WEB", True,
     "youtube-nocookie qoe stats"),
    ("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", False,
     "a youtube-nocookie embed must load"),
    # ||youtube-nocookie.com/api/stats/atr?ns=
    ("https://www.youtube-nocookie.com/api/stats/atr?ns=yt&el=detailpage", True,
     "youtube-nocookie atr stats"),
    ("https://www.youtube-nocookie.com/api/stats/atr?other=1", False,
     "atr without ns= is not the ad tracking endpoint"),
    # ||youtube-nocookie.com/gen_204?
    ("https://www.youtube-nocookie.com/gen_204?c=WEB", True,
     "youtube-nocookie gen_204 beacon"),
    ("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", False,
     "a youtube-nocookie embed must load"),
    # ||youtube.com/youtubei/v1/log_event?
    ("https://www.youtube.com/youtubei/v1/log_event?alt=json&key=AIza", True,
     "YouTube log_event beacon"),
    ("https://www.youtube.com/youtubei/v1/next?key=AIza", False,
     "the browse/next call must keep working"),
    # ||youtube.com/api/stats/qoe?fmt=
    ("https://www.youtube.com/api/stats/qoe?fmt=json&c=WEB", True,
     "YouTube qoe stats"),
    ("https://www.youtube.com/api/stats/qoe?other=1", False,
     "qoe without fmt= is not the blocked endpoint"),
    # ||youtube.com/csi_204?
    ("https://www.youtube.com/csi_204?c=WEB&v=1", True, "YouTube csi beacon"),
    ("https://www.youtube.com/feed/subscriptions", False,
     "the subscriptions feed must load"),
    # ||youtube.com/gen_204
    ("https://www.youtube.com/gen_204?c=WEB", True, "YouTube gen_204 beacon"),
    ("https://www.youtube.com/feed/history", False,
     "the watch history page must load"),
    # ||youtube.com/player_204?
    ("https://www.youtube.com/player_204?v=abc&c=WEB", True,
     "YouTube player_204 beacon"),
    ("https://www.youtube.com/watch?v=abc", False,
     "the watch page itself must load"),
    # ||youtube.com/ptracking?html5=1&
    ("https://www.youtube.com/ptracking?html5=1&pltype=content&c=WEB", True,
     "YouTube html5 ptracking beacon"),
    ("https://www.youtube.com/ptracking?html5=0&pltype=content", False,
     "ptracking without html5=1 must keep working"),
    # ||youtubekids.com/api/stats/ads?
    ("https://www.youtubekids.com/api/stats/ads?x=1", True,
     "YouTube Kids ad stats"),
    ("https://www.youtubekids.com/watch?v=abc", False,
     "the YouTube Kids watch page must load"),
    # ||youtubekids.com/api/stats/qoe?
    ("https://www.youtubekids.com/api/stats/qoe?fmt=json", True,
     "YouTube Kids qoe stats"),
    ("https://www.youtubekids.com/watch?v=abc", False,
     "the YouTube Kids watch page must load"),
    # ||youtubekids.com/ptracking?
    ("https://www.youtubekids.com/ptracking?html5=1&x=1", True,
     "YouTube Kids ptracking"),
    ("https://www.youtubekids.com/watch?v=abc", False,
     "the YouTube Kids watch page must load"),
    # ||fcmatch.youtube.com/pixel
    ("https://fcmatch.youtube.com/pixel?id=1", True,
     "YouTube conversion pixel"),
    ("https://notfcmatch.youtube.com/pixel", False,
     "a domain that only ends with the pixel host's name"),
    ("https://www.youtube.com/watch?v=abc", False,
     "the watch page must not match the pixel host rule"),
    # ||google.com/pagead/1p-user-list/
    ("https://www.google.com/pagead/1p-user-list/?id=1", True,
     "Google first-party 1p-user-list ad request"),
    ("https://www.google.com/search?q=pagead", False,
     "a Google search must keep working"),
    ("https://google.com.evil.example/pagead/1p-user-list/", False,
     "the Google host used as a subdomain of another host"),
    # ||google.com/pagead/conversion_async.js
    ("https://www.google.com/pagead/conversion_async.js?id=1", True,
     "Google conversion_async.js ad script"),
    ("https://www.google.com/search?q=conversion_async.js", False,
     "a Google search mentioning the script name must keep working"),
    # ||google.com/pagead/drt/
    ("https://www.google.com/pagead/drt/si?id=1", True,
     "Google drt ad request"),
    ("https://www.google.com/maps", False, "Google Maps must keep working"),
    # ||google.com/pagead/form-data/
    ("https://www.google.com/pagead/form-data/abc", True,
     "Google pagead form-data request"),
    ("https://docs.google.com/forms/d/e/1FAIpQLS/viewform", False,
     "Google Forms must keep working"),
    # ||google.com/pagead/1p-conversion/
    ("https://www.google.com/pagead/1p-conversion/123?conversion_id=1", True,
     "Google first-party 1p-conversion request"),
    ("https://www.google.com/search?q=1p-conversion", False,
     "a Google search must keep working"),
    # ||googlevideo.com/initplayback?... (first-party YouTube TV ad init)
    ("https://redirector.googlevideo.com/initplayback?source=youtube&pl=1&c=TVHTML5&oad=1",
     True, "YouTube TV ad initplayback request"),
    ("https://redirector.googlevideo.com/videoplayback?source=youtube&pl=1&c=TVHTML5&oad=1",
     False, "ordinary googlevideo playback must keep working"),
    ("https://redirector.googlevideo.com/initplayback?source=youtube&pl=1", False,
     "initplayback without the TVHTML5 oad parameters must keep working"),
    # AdGuard allow exceptions that must remain allowed.
    ("https://s.youtube.com/api/stats/playback?ns=yt&pl=1", False,
     "Tracking filter 3 allows @@||s.youtube.com/api/stats/playback?"),
    ("https://www.google.com/pagead/landing?url=https%3A%2F%2Fgodaddy.com", False,
     "Base allows @@||google.com/pagead/landing$domain=godaddy.com"),
    ("https://www.youtube.com/get_video_info?video_id=abc&el=editpage", False,
     "Base allows get_video_info*&el=editpage"),
    ("https://www.youtube.com/get_video_info?video_id=abc&embedded=1", False,
     "Base allows get_video_info?*embedded"),
    ("https://music.youtube.com/get_video_info?video_id=abc", False,
     "Base allows get_video_info? for music.youtube.com and tv.youtube.com"),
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

    print("WG-2 YouTube tracking and first-party URL-path rules")
    check("ads_trackers.json has the expected rule count (%d)" % EXPECTED_ADS_RULES,
          len(ads) == EXPECTED_ADS_RULES, "found %d" % len(ads))
    check("adult_filter.json has the expected rule count (%d)" % EXPECTED_ADULT_RULES,
          len(adult) == EXPECTED_ADULT_RULES, "found %d" % len(adult))
    for url_filter, expected_types in NEW_RULES:
        rule = by_filter.get(url_filter)
        check("rule present: " + url_filter, rule is not None)
        if rule is None:
            continue
        condition = rule.get("condition", {})
        check(url_filter + " is a block rule at priority 1",
              rule.get("action", {}).get("type") == "block" and
              rule.get("priority") == 1,
              "action=%s priority=%s" % (rule.get("action"), rule.get("priority")))
        check(url_filter + " uses the expected resourceTypes",
              condition.get("resourceTypes") == expected_types,
              str(condition.get("resourceTypes")))
        check(url_filter + " never covers main_frame",
              "main_frame" not in condition.get("resourceTypes", []),
              "a top-level navigation would get an error page")
        check(url_filter + " keeps the file's urlFilter+resourceTypes shape",
              set(condition.keys()) == {"urlFilter", "resourceTypes"},
              str(sorted(condition.keys())))
    for url_filter in YOUTUBE_TRACKING_FILTERS:
        rule = by_filter.get(url_filter)
        if rule is None:
            continue
        types = rule["condition"].get("resourceTypes", [])
        check(url_filter + " blocks xhr, ping and other",
              all(kind in types for kind in TRACKING_TYPES), str(types))

    print("Filter matching")
    compiled = [(rule["condition"]["urlFilter"], compile_filter(
        rule["condition"]["urlFilter"])) for rule in ads]
    for url, expected, why in SAMPLES + WG2_SAMPLES:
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
