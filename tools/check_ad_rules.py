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

# xHamster pre-roll ads. The video page embeds three VAST URLs in
# xplayerPluginSettings.ads.vastUrls and the player tries them in order:
#   - TrafficStars ("ts"): https://<rotating-host>/do2/<hash>/vast?spot=
#     (observed on pytabujofobubi.com, with creatives on its subdomains)
#   - FapHouse ("fh"): https://fallback.xhamster.com/5mqa2/r?...
#   - xHamsterLive ("xhl"): https://fallback.xhamster.com/api/models/v1st?...&widgetName=unauthPreroll...
# The player walks the list when a source yields no ad, so all three request
# shapes are blocked. The /do2/*/vast?spot= path covers the rotating
# TrafficStars host; the host rule also stops its creative subdomains.
XHAMSTER_AD_FILTERS = [
    "||pytabujofobubi.com^",
    "/do2/*/vast?spot=",
    "||fallback.xhamster.com/5mqa2/r?",
    "||fallback.xhamster.com/api/models/v1st?*widgetName=unauthPreroll",
]

# xVideos pre-roll ads (ExoClick video ads). player.html5hls.static.js builds
# https://s.pemsrv.com/v1/vast.php?ts=...&idz=3761585... for the pre-roll and
# post-roll VAST request, and when an ad blocker is detected swaps the host for
# xv.conf.dyn.ads.excld (a rotating ExoClick domain). Blocking the pemsrv host
# and the /v1/vast.php idz path covers both the normal and rotating-host
# requests; the video itself is served from *.xvideos-cdn.com.
XVIDEOS_AD_FILTERS = [
    "||pemsrv.com^",
    "/v1/vast.php?*idz=",
]

# EPORNER pre-roll ads. The player's /xhr/video/<id> response carries
# vast.tag = https://www.eporner.com/xhr/vast/, a first-party aggregator that
# returns the advertiser VAST tag URL (observed: tsyndicate.com/do2/.../vast),
# and the post-roll tag adds ?roll=postroll. Blocking the aggregator path stops
# the pre-roll (and post-roll) before any advertiser VAST is fetched; the site's
# video config (/xhr/video/) and stream CDN (*.eporner.com) stay allowed.
EPORNER_AD_FILTERS = [
    "||eporner.com/xhr/vast/",
    # The page-load ad zones (including the in-player overlay) are delivered by
    # /dot/dot.php, and /dot/inplayer.php is the in-player ad iframe.
    # /dot/pop4.php must keep loading: it defines the adblock-detection marker
    # exo99HL3903jjdxtrnLoad, and blocking it makes eporner's initEPNB() install
    # a click hijack that replaces the page with /getadb/ (an ad landing page).
    # Block that fallback page instead, without breaking pop4.php.
    "||eporner.com/dot/dot.php",
    "||eporner.com/dot/inplayer.php",
    "||eporner.com/getadb/",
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
EXPECTED_ADS_RULES = (136 + len(NEW_RULES) + len(XHAMSTER_AD_FILTERS)
                      + len(XVIDEOS_AD_FILTERS) + len(EPORNER_AD_FILTERS))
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


XHAMSTER_SAMPLES = [
    # Pre-roll VAST requests the player fetches before playback: all three
    # xHamster sources must be blocked so no unblocked source can serve one.
    ("https://pytabujofobubi.com/do2/ebb7dda26f29452f8cd527e84f16137a6b216eb63f6750c4e7c6f056c27dc599f3639970/vast?spot=ebb7dda26f29452f8cd527e84f16137a",
     True, "xHamster TrafficStars pre-roll VAST request"),
    ("https://xvacdn77.pytabujofobubi.com/creative.mp4", True,
     "TrafficStars creative on a subdomain of the ad host"),
    ("https://rotated-example.invalid/do2/abc123/vast?spot=abc123", True,
     "TrafficStars VAST path on a rotated ad host"),
    ("https://fallback.xhamster.com/5mqa2/r?language=en&producerLogin=matrixcash",
     True, "xHamster FapHouse pre-roll VAST wrapper"),
    ("https://fallback.xhamster.com/api/models/v1st?userId=abc&widgetName=unauthPreroll&widgetElement=anyElement",
     True, "xHamsterLive pre-roll VAST request"),
    # Keep-working controls: the page, its video CDN and non-preroll widgets.
    ("https://xhamster.com/videos/example-title-12345", False,
     "the xHamster video page itself must load"),
    ("https://video-nss.xhcdn.com/key=abc/video.mp4", False,
     "the site's own video stream must keep working"),
    ("https://video7.xhcdn.com/key=abc/video.mp4", False,
     "the site's own video stream must keep working"),
    ("https://fallback.xhamster.com/api/models/v1st?userId=abc&widgetName=widgetUnderRelated",
     False, "a non-preroll xHamsterLive widget must keep working"),
    ("https://fallback.xhamster.com/some-other-path", False,
     "other fallback.xhamster.com paths must keep working"),
    ("https://notpytabujofobubi.com/a.js", False,
     "a domain that only ends with the ad host's name"),
    ("https://pytabujofobubi.com.evil.example/a.js", False,
     "the ad host used as a subdomain of another host"),
]


XVIDEOS_SAMPLES = [
    # Pre-roll VAST request the xVideos player makes through ExoClick: the
    # normal pemsrv host and the rotating adblock-detected host both use the
    # same /v1/vast.php path with idz=, and the creative host is a pemsrv
    # subdomain.
    ("https://s.pemsrv.com/v1/vast.php?ts=123&idz=3761585&sub=0&tags=exoxvideostargetting,&lan=en",
     True, "xVideos ExoClick pre-roll VAST request"),
    ("https://s.kghicvk.com/v1/vast.php?ts=123&idz=3761585&block=1", True,
     "xVideos VAST request on the rotating adblock-detected host"),
    ("https://a.pemsrv.com/vstatic/1.jpg", True,
     "ExoClick video ad impression/creative host"),
    ("https://example.com/v1/vast.php?idz=1", True,
     "the xVideos VAST path on another host"),
    # Keep-working controls: the page, its video CDN and non-VAST URLs.
    ("https://www.xvideos.com/video.olptcvp7d3c/example-title", False,
     "the xVideos video page itself must load"),
    ("https://mp4-gcore.xvideos-cdn.com/abc/6/mp4_sd.mp4?secure=x", False,
     "the site's own MP4 video stream must keep working"),
    ("https://hls-gcore.xvideos-cdn.com/abc/6/hls.m3u8", False,
     "the site's own HLS video stream must keep working"),
    ("https://example.com/v1/vast.php?other=1", False,
     "a VAST path without the idz zone parameter must keep working"),
    ("https://notpemsrv.com/a.js", False,
     "a domain that only ends with the ad host's name"),
]


EPORNER_SAMPLES = [
    # The first-party VAST aggregator the EPORNER player calls for pre-roll and
    # post-roll, plus the advertiser tag it returned when observed.
    ("https://www.eporner.com/xhr/vast/?vid=NplDeKNgUCb&mobile=false&keywords=&windowWidth=1280&windowHeight=720&playerWidth=1280&playerHeight=720",
     True, "EPORNER pre-roll VAST aggregator request"),
    ("https://www.eporner.com/xhr/vast/?roll=postroll&returnId=79&retCnt=0",
     True, "EPORNER post-roll VAST aggregator request"),
    ("https://pl.eporner.com/xhr/vast/?vid=abc", True,
     "EPORNER VAST aggregator on a regional subdomain"),
    ("https://tsyndicate.com/do2/e432702c34be4f239d7019cda1eae5aa/vast?categories=",
     True, "the TrafficStars VAST tag the EPORNER aggregator returned"),
    # Keep-working controls: the page, its config API and its video CDN.
    ("https://www.eporner.com/video-NplDeKNgUCb/example-title/", False,
     "the EPORNER video page itself must load"),
    ("https://www.eporner.com/xhr/video/NplDeKNgUCb?hash=es1bxfliih4o19tz4qk1ky1ner",
     False, "the player config API must keep working"),
    ("https://vid-s3-c50-fr-cdn.eporner.com/v6/dZy66OaqcbDOD5dbAO5VEQ/19001222-720p.mp4",
     False, "the site's own MP4 video stream must keep working"),
    ("https://static-eu-cdn.eporner.com/js/20261214/media.js", False,
     "the site's own player script must keep working"),
    ("https://noteporner.com/xhr/vast/", False,
     "a domain that only ends with the site's name"),
    # Page-load ad zones and overlay: the /dot/ ad-serving endpoints.
    ("https://www.eporner.com/dot/dot.php?v=2&adZones%5B%5D=desktop.adstripe%7Cadstripe%7C1&adZones%5B%5D=desktop.ntv.C%7Cmovieplayer-box-adv-NTVC%7C1",
     True, "EPORNER page-load ad-zone request (overlay and banners)"),
    ("https://www.eporner.com/dot/inplayer.php", True,
     "EPORNER in-player ad iframe"),
    ("https://www.eporner.com/getadb/?adb=1&mobile=0", True,
     "EPORNER adblock-fallback ad landing page"),
    ("https://pl.eporner.com/dot/dot.php?v=2", True,
     "EPORNER ad-zone request on a regional subdomain"),
    ("https://www.eporner.com/dot/pop4.php", False,
     "the anti-adblock marker script must load so initEPNB() does not hijack clicks"),
    ("https://noteporner.com/dot/dot.php", False,
     "a domain that only ends with the site's name"),
    ("https://www.eporner.com/dot/other.php", False,
     "other /dot/ paths must keep working"),
]


# Passkey (WebAuthn) and sign-in endpoints must not be touched by the ad/tracker
# ruleset. WebAuthn itself is a browser API with no network request to block,
# but a sign-in page or the OAuth/GSI script a site loads for passkey sign-in is
# ordinary first-party or identity-provider traffic. These samples assert that
# no rule in ads_trackers.json matches any of them. The adult_filter ruleset is
# separate and deliberately still blocks the adult hosts (xhamster.com,
# xvideos.com, eporner.com) when the user opts in, so those samples are checked
# against the ad rules only.
PASSKEY_ALLOW_SAMPLES = [
    ("https://accounts.google.com/gsi/client", False,
     "Google Identity Services client used for passkey sign-in"),
    ("https://accounts.google.com/o/oauth2/v2/auth?client_id=abc.apps.googleusercontent.com&redirect_uri=https%3A%2F%2Fexample.com%2Fcallback&response_type=code&scope=openid%20email&state=xyz",
     False, "Google OAuth sign-in authorization request"),
    ("https://www.youtube.com/signin?action_handle_signin=true&app=desktop&hl=en&next=%2F",
     False, "YouTube sign-in page"),
    ("https://cable.ua5v.com/", False,
     "identity-provider host used for passkey sign-in"),
    ("https://appleid.apple.com/auth/authorize?client_id=com.web.app&redirect_uri=https%3A%2F%2Fexample.com&response_type=code&scope=name%20email",
     False, "Apple sign-in authorization request"),
    ("https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=abc&redirect_uri=https%3A%2F%2Fexample.com&response_type=code&scope=openid",
     False, "Microsoft sign-in authorization request"),
    ("https://www.eporner.com/login/", False,
     "EPORNER sign-in page (ad ruleset; adult filter is opt-in)"),
    ("https://xhamster.com/login", False,
     "xHamster sign-in page (ad ruleset; adult filter is opt-in)"),
    ("https://www.xvideos.com/account/auth?next=%2F", False,
     "xVideos sign-in page (ad ruleset; adult filter is opt-in)"),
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
    all_video_filters = (VIDEO_AD_FILTERS + XHAMSTER_AD_FILTERS
                         + XVIDEOS_AD_FILTERS + EPORNER_AD_FILTERS)
    for url_filter in all_video_filters:
        check("rule present: " + url_filter, url_filter in by_filter)
    video_rules = [by_filter[name]
                   for name in all_video_filters
                   if name in by_filter]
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
    for url, expected, why in (SAMPLES + WG2_SAMPLES + XHAMSTER_SAMPLES
                               + XVIDEOS_SAMPLES + EPORNER_SAMPLES
                               + PASSKEY_ALLOW_SAMPLES):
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
