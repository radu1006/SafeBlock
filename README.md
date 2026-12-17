# SafeBlock

SafeBlock is a small, cross-browser Manifest V3 extension that blocks ad and
tracker domains with the browser's own `declarativeNetRequest` engine, handles
YouTube ads with two YouTube-only content scripts, hides EPORNER's in-player
ad overlay with one EPORNER-only content script, and offers an **optional,
off-by-default** adult content filter.

There is no background page, no remote code, no telemetry and no logging: the
extension ships two static JSON rule lists and two settings booleans.

> **Status:** early development (`0.1.11`). The extension is loaded unpacked or as
> a temporary add-on; nothing is published to the Chrome Web Store or to
> addons.mozilla.org. See [Known issues](#known-issues-and-residual-risks) and
> [`QA_REPORT.md`](QA_REPORT.md) before relying on it.

Licensed under the [Apache License 2.0](LICENSE) · source:
<https://github.com/radu1006/SafeBlock>

---

## What it does

| Feature | How it works | Default |
|---|---|---|
| Ad and tracker blocking | Static `declarativeNetRequest` ruleset `ads_trackers` (`rules/ads_trackers.json`, 167 rules, ids 1–167, priority 1) blocks known ad/tracker domains for main frames, sub-frames, scripts, images, XHR and media. Rules 110–132 cover video pre-roll: the 21 ad networks that sell in-player and pop-under inventory on tube sites (110–130) and the two `/vast.php?idzone=` ad-request path rules (131–132). Rules 133–136 block four YouTube ad endpoints, 137–151 block YouTube-family tracking endpoints on `youtube.com`, `youtube-nocookie.com`, `youtubekids.com` and `fcmatch.youtube.com`, 152–157 block narrow first-party URL paths under `google.com/pagead/` plus one `googlevideo.com/initplayback` TV-ad request, 158–161 block xHamster's three pre-roll VAST requests (TrafficStars host and `/do2/*/vast?spot=` path, FapHouse wrapper path, and xHamsterLive `unauthPreroll` request), 162–163 block xVideos' ExoClick pre-roll VAST host and path, and 164–167 block EPORNER's first-party pre-roll VAST aggregator, its page-load ad-zone/overlay endpoints (`/xhr/vast/`, `/dot/dot.php`, `/dot/inplayer.php`) and the adblock-fallback landing page `/getadb/` (see [Video pre-roll ads](#video-pre-roll-ads)). | **On** |
| YouTube ad handling | Two content scripts on `*://*.youtube.com/*`, both declared in `manifest.json`. `content/youtube.js` (isolated world, `document_idle`) clicks a skip button when one appears, seeks an in-stream ad video to its end only when that end is inside `video.seekable` (with a `video.play()` resume if the playhead stays put), and hides ad-only elements with an injected stylesheet — player slots, in-feed and shelf cards, sidebar and search ads, masthead banners, and the merch, shopping and product overlays. An ad inside a feed cell also tags that cell (`ytd-rich-item-renderer`, or `ytm-rich-item-renderer` on `m.youtube.com`, or the Shorts cell) with `safeblock-hidden-tile`; a multi-item container is never collapsed. On `m.youtube.com` the stylesheet also includes three mobile-only selector rules (`lazy-list > ad-slot-renderer`, `ytm-companion-slot[data-content-type] > ytm-companion-ad-renderer`, `ytm-rich-item-renderer > ad-slot-renderer`). `content/page-world.js` (`world: "MAIN"`, `document_start`, `/watch` only) deletes `adPlacements`, `playerAds` and `adSlots` from the `fetch` response and the `XMLHttpRequest` response text for `/youtubei/v1/player` and from the page's `window.ytInitialPlayerResponse` before the player reads them. See [How YouTube ad handling works](#how-youtube-ad-handling-works). | Follows ad blocking (see the first-load caveat below) |
| EPORNER in-player overlay | One content script on `*://*.eporner.com/*` (`content/eporner.js`, `document_start`) injects a stylesheet hiding the ad-only video overlay (`.vjs-inplayer-container`, `#adPlayerIfr`, `#adPlayerIfrMob`) that EPORNER's player builds even after its ad requests are blocked. It follows `adBlocking` and removes the stylesheet when ad blocking is off. | Follows ad blocking |
| Adult content filter | Second static ruleset `adult_filter` (`rules/adult_filter.json`, 181 rules) blocks known adult domains. Disabled in the manifest and off in settings until the user turns it on. | **Off (opt-in)** |

The adult filter is **never enabled automatically**. Its ruleset ships with
`"enabled": false` in `manifest.json`, and the settings default
(`lib/settings.js`) is `adultFilter: false`.

### How YouTube ad handling works

SafeBlock ships three scoped content scripts, declared as the three
`content_scripts` entries in `manifest.json`: two match exactly
`*://*.youtube.com/*` (the two described here) and one matches exactly
`*://*.eporner.com/*` (`content/eporner.js`, documented below). There is no
`host_permissions` key: the host access is the content-script entries, not a
separate permission.

**Stage 1 — `content/youtube.js` (isolated world, `document_idle`).** The entry
lists `lib/compat.js`, `lib/settings.js` and `content/youtube.js` and runs after
the document has loaded. It acts on ads YouTube has already decided to serve:

- it clicks YouTube's own skip button when one appears (never a synthetic
  click on an ad itself);
- it seeks an in-stream ad video to its end only when that end is inside
  `video.seekable`, with a cooldown and a cap per ad, and resumes playback with
  `video.play()` if the bounded attempts leave the playhead in place;
- it hides ad-only elements with an injected stylesheet: player slots
  (`#player-ads`, `.ytp-ad-overlay-container`, `ytd-display-ad-renderer`),
  in-feed, shelf, sidebar, search and masthead units, and the merch, shopping
  and product overlays (`#related ytd-merch-shelf-renderer`,
  `#shopping-timely-shelf`, `yt-overlay-product-sticker`,
  `.ytp-suggested-action-badge`). The merch rule is scoped to the related rail
  on purpose, so a merch shelf under the video metadata stays; `.ytp-ad-module`
  is deliberately not hidden so the ad badge, countdown and skip button stay
  usable; and the product sticker is never used as a tile anchor because it can
  sit inside a first-party cell. On `m.youtube.com` three mobile-only selectors
  are appended to the same stylesheet: `lazy-list > ad-slot-renderer`,
  `ytm-companion-slot[data-content-type] > ytm-companion-ad-renderer` and
  `ytm-rich-item-renderer > ad-slot-renderer`; desktop pages never evaluate
  them;
- it tags the single feed cell that wraps an in-feed ad with
  `safeblock-hidden-tile` so no blank grid cell is left behind: the nearest
  `ytd-rich-item-renderer` (or `ytm-rich-item-renderer` on `m.youtube.com`), or
  for Shorts the `.ytd-shorts` / `ytd-shorts` cell around a
  `ytd-reel-video-renderer ytd-ad-slot-renderer`, falling back to the reel
  itself. Hiding is **cell-only**: a multi-item container
  (`ytd-rich-section-renderer`, `ytd-item-section-renderer`) is never collapsed,
  so first-party results that share a container with an ad stay visible;
- it publishes the current setting on `<html>` as the attribute
  `data-safeblock-adblocking`, set to `"on"` or `"off"`.

**Stage 2 — `content/page-world.js` (`"world": "MAIN"`, `document_start`).**
This is the only entry that runs in the page's own JavaScript world, and it is
the only way to stop a first-party ad before the player sees it. It deletes the
keys `adPlacements`, `playerAds` and `adSlots` — at the top level and under a
nested `playerResponse` object — from three places:

- the JSON body of a `fetch` request to `/youtubei/v1/player`, by wrapping the
  page's `fetch` and rebuilding the `Response` with the same `status`,
  `statusText` and `headers` and every non-ad field untouched;
- the response text of an `XMLHttpRequest` to `/youtubei/v1/player`: it wraps
  `XMLHttpRequest.prototype.open` to record each request's URL in a `WeakMap`
  and `send` to give a matching text response (`responseType` `""` or `"text"`,
  2xx status) an own `responseText` accessor that prunes the ad keys when the
  page reads it. Pruning on read means both the page's `load` handler and a
  synchronous `send()` return see the pruned body; `json`, `blob` and
  `arraybuffer` responses, non-2xx responses, and requests whose `open()` the
  wrapper did not see are left alone;
- the page's own `window.ytInitialPlayerResponse` assignment, through an
  accessor that prunes the value the page stores.

The file ships inside the package: `tmp/build_zip.py` lists it in the `RUNTIME`
set, so `safeblock-extension.zip` carries `content/page-world.js` next to
`content/youtube.js` and `content/eporner.js`. It wraps the page's `fetch` and `XMLHttpRequest` only and
never issues a request of its own.

It makes no extension-API calls, uses no `eval` and initiates no request of its
own: wrapping the page's `fetch` and `XMLHttpRequest` only lets it read a
response the page already requested. The one thing it does with an extension
namespace is hold the `chrome` or `browser` object from a single capture at the
top of the file, to ask whether `runtime.id` exists; that probe is how it tells
the isolated world from the page's, and neither namespace is ever called. Every
parse or rewrite step fails open: on any error the page gets the original
response or the value exactly as it assigned it. It is also idempotent — a
second evaluation returns before wrapping `fetch` or `XMLHttpRequest` again or
replacing the accessor.

**Scope is `/watch` only.** The pruner checks the host and path on every request
and assignment, not once at boot, so an SPA move takes effect without a reload.
`/tv`, `tv.youtube.com`, `/embed/` and `/shorts/` are deliberately left alone:
YouTube drives those players itself, and the ad-filter lists this project
follows also refuse to touch them. On those surfaces the page-world file is
inert and only the isolated-world pass runs, with its own per-surface gating
(no seek on `/tv`, `tv.youtube.com`, `/embed/` or `/shorts/`; no cell marking on
`/tv`, `tv.youtube.com` or `/embed/`).

**The first-load flag race is deliberate.** The two worlds share the setting
through the `data-safeblock-adblocking` attribute only, and an absent attribute
counts as enabled (`adBlockingEnabled()` returns true unless the value is
exactly `"off"`). `content/youtube.js` publishes the attribute at
`document_idle`, while `content/page-world.js` runs at `document_start`. On a
fresh page load the attribute does not exist yet, so the bootstrap player
response — and any player request sent before `document_idle` — is pruned even
when the user has ad blocking switched off. Once the attribute says `"off"`,
later player requests and later `ytInitialPlayerResponse` assignments are left
untouched. A reload starts the race again because the attribute does not
survive a new document.

**Firefox before 128 falls back to the isolated world.** Firefox ignores
`"world": "MAIN"` until version 128, and `manifest.json` still declares
`browser_specific_settings.gecko.strict_min_version` `113.0`. In the isolated
world `content/page-world.js` can see the extension's `runtime.id`; it detects
that with a `runtime.id` probe and returns before patching `fetch`,
`XMLHttpRequest` or `ytInitialPlayerResponse`. Behaviour on Firefox < 128 is
therefore unchanged:
the isolated-world pass runs, and no player response is rewritten.

### Video pre-roll ads

A pre-roll is an ad the player plays before the video starts. Where the player
fetches that ad from its own ad server, it can be blocked at the network layer
like any other request, so rules 110–167 of `ads_trackers` cover it:

- **The VAST ad request.** `declarativeNetRequest` cannot parse the player's
  configuration, but a pre-roll needs an ad document first. The two path rules
  `/vast.php?idzone=` and `/vast.php?*&idzone=` block that request on any host,
  including the first-party ad server a tube site runs on its own domain, which
  a domain rule cannot reach without blocking the site itself. The player then
  has no ad to play. What it does instead — start the video or show its own
  error — is the player's behaviour, not something this extension controls.
- **The networks that sell the inventory.** Rules 110-130 block the ad networks
  behind in-player, interstitial and pop-under ads on tube sites: ExoClick
  (`exoclick.com`, `exosrv.com`), TrafficJunky, JuicyAds, EroAdvertising,
  Adnium, Clickadu, HilltopAds, Adsterra's ad server, ExoClick's `exdynsrv`
  creative host, RealSRV, `tsyndicate`, PopAds and PopCash. Every one of those 21
  domains has an exact `||domain^` entry in EasyList's adserver list, so the
  list is a copy of published rules rather than a guess about one site; the two
  path rules reproduce entries in uBlock Origin's `uAssets` filters.
- **Four YouTube ad endpoints.** Rules 133–136 block
  `||youtube.com/youtubei/v1/player/ad_break`, `||youtube.com/pagead/`,
  `||youtube.com/get_video_info?*adunit` and
  `||youtube.com/api/stats/ads?` — the four network blocks AdGuard for Chrome
  5.6.2.9 ships in its own filter lists (`ADGUARD_REVIEW.md`). The ordinary
  `/youtubei/v1/player` call next to `ad_break` is not blocked, so playback
  metadata still loads; the page-world script described above is what removes
  the ad entries from that response.
- **YouTube-family tracking endpoints.** Rules 137–151 block the beacon/XHR
  endpoints AdGuard's Tracking Protection filter carries for YouTube's family
  of hosts: `pcs/activeview`, `youtubei/v1/log_event`, `api/stats/qoe`,
  `api/stats/atr`, `gen_204`/`csi_204`/`player_204`, `ptracking`, the YouTube
  Kids ad/QOE/ptracking endpoints and `fcmatch.youtube.com/pixel`. They use only
  `xmlhttprequest`, `ping` and `other` and never cover `main_frame`; playback
  endpoints such as `youtubei/v1/player` and embed pages stay allowed (asserted
  in `tools/check_ad_rules.py`).
- **First-party URL-path ad rules.** Rules 152–157 block narrow paths on hosts
  that also serve ordinary content: five `google.com/pagead/` paths
  (`1p-user-list/`, `conversion_async.js`, `drt/`, `form-data/`,
  `1p-conversion/`) and `googlevideo.com/initplayback` carrying YouTube's
  TVHTML5 ad parameters. The broader `||google.com/pagead/` rule is deliberately
  left out because AdGuard pairs it with an initiator-scoped allow rule that
  SafeBlock does not ship; the check script asserts that `pagead/landing` and
  ordinary `videoplayback` remain allowed.
- **xHamster pre-roll requests.** Rules 158–161 block the three VAST URLs the
  xHamster player embeds in `xplayerPluginSettings.ads.vastUrls` and tries in
  order: TrafficStars (`ts`) at `https://pytabujofobubi.com/do2/<hash>/vast?spot=`,
  the FapHouse (`fh`) wrapper at `||fallback.xhamster.com/5mqa2/r?`, and the
  xHamsterLive (`xhl`) request at
  `||fallback.xhamster.com/api/models/v1st?*widgetName=unauthPreroll`. The player
  walks the array in order and moves to the next source when one yields no
  playable ad (`getAdData`), so an unblocked source can still serve the pre-roll;
  all three are blocked. Rule 158 blocks the observed TrafficStars host and its
  creative subdomains, while the generic `/do2/*/vast?spot=` path rule (159)
  covers a rotated TrafficStars host; the site's video is served from `xhcdn.com`,
  which none of these rules match.
- **xVideos pre-roll requests.** Rules 162–163 block xVideos' ExoClick video-ad
  request: the player builds
  `https://s.pemsrv.com/v1/vast.php?ts=...&idz=3761585...` for the pre-roll and
  post-roll VAST call, and when it detects an ad blocker it swaps the host for
  `xv.conf.dyn.ads.excld`, a rotating ExoClick domain. Rule 162 blocks
  `pemsrv.com` and its creative/impression subdomains, while the path rule
  `/v1/vast.php?*idz=` (163) blocks the VAST request on whichever host serves
  it. The site's own video is served from `*.xvideos-cdn.com`, which stays
  allowed.
- **EPORNER pre-roll and page-load ads.** The player's `/xhr/video/<id>` response
  carries `vast.tag = https://www.eporner.com/xhr/vast/`, a first-party
  aggregator that returns the advertiser VAST tag URL (observed:
  `tsyndicate.com/do2/.../vast`), and the post-roll tag adds `?roll=postroll`.
  Rule 164 blocks `||eporner.com/xhr/vast/` so the player never receives a tag
  URL; the TrafficStars host it returned is already covered by rule 127. The
  page-load ad zones, including the in-player overlay ad, come from the
  first-party `/dot/dot.php` request issued by `EP.ads.initialize()`, and
  `/dot/inplayer.php` is the in-player ad iframe; rules 165–166 block those
  two paths before any third-party ad creative (the `/dot/dot.php` response
  referenced tsyndicate, twinrdengine, adtng, magsrv, bbrdbr and other rotating
  hosts). `/dot/pop4.php` is deliberately **not** blocked: it only sets up the
  popunder config and defines the adblock-detection marker
  `exo99HL3903jjdxtrnLoad`, and blocking it makes eporner's `initEPNB()` install
  a click hijack that replaces the page with `/getadb/?adb=1` (an ad landing
  page). Rule 167 blocks `||eporner.com/getadb/` so that fallback cannot load
  even if the marker is missing. The video config endpoint `/xhr/video/`, page
  scripts, and stream CDN `*.eporner.com` stay allowed.

EPORNER's player still creates an empty ad-only overlay element over the video
(`.vjs-inplayer-container` holding `#adPlayerIfr` / `#adPlayerIfrMob`) even when
the `/dot/inplayer.php` request is blocked. `content/eporner.js` runs at
`document_start` on `*://*.eporner.com/*` and injects a stylesheet that hides
that container and its iframe slots while `adBlocking` is on; it removes the
stylesheet if the setting is switched off. It never touches the video or other
page content.

Those rules are the only way to reach a pre-roll on a site without a content
script. Sites that stitch an ad creative into their own player from the same host
and path as the video (no separate ad request) need page-level handling instead;
that is the gap described under [Limitations](#limitations-and-troubleshooting).

---

## Passkeys and sign-in

SafeBlock does not block or hide passkey (WebAuthn) sign-in. WebAuthn is a
browser API (`navigator.credentials.create` / `.get`), not a network request,
and no rule in `ads_trackers` matches sign-in or identity-provider URLs — the
Google Identity Services script, Google/Apple/Microsoft OAuth authorization
endpoints, the YouTube sign-in page and site login pages are all left alone
(asserted by `PASSKEY_ALLOW_SAMPLES` in `tools/check_ad_rules.py`). The content
scripts never touch `navigator.credentials`; they only hide ad slots and prune
YouTube ad responses. No `webAuthenticationProxy` permission is declared or
needed, and no content script or site access was added for this. A live
headless-Chromium run with the unpacked extension and a CDP virtual
authenticator proves `create()` + `get()` succeed on a YouTube origin and on a
neutral origin (`.verify/verify_passkey.js`, log in `.verify/verify_passkey.txt`).
The opt-in `adult_filter` still blocks the adult sites themselves, including
their login pages, once the user enables it.

---

## Supported browsers

- **Chrome** (and other Chromium browsers) with Manifest V3 support.
- **Firefox** with Manifest V3 support. The manifest declares the Gecko
  extension ID `safeblock@example.com` under `browser_specific_settings`.

Static `declarativeNetRequest` rulesets are required for blocking to work, so the
manifest pins `browser_specific_settings.gecko.strict_min_version` to `113.0` —
the first Firefox release with static rulesets and
`updateEnabledRulesets()`. Older releases refuse the install instead of showing
toggles that block nothing.

The same section declares `data_collection_permissions.required: ["none"]`, the
declaration addons.mozilla.org asks for from an extension that collects nothing.

A small shim, `lib/compat.js`, aliases `chrome` to `browser` when needed, so the
same code path serves both engines.

---

## Install (unpacked / temporary)

No store build exists. Both browsers load the folder exactly as it is in this
repository.

### Chrome / Chromium

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked**.
4. Select this extension folder — the directory containing `manifest.json`.
5. SafeBlock appears in the toolbar. Pin it if you want the popup one click away.

Chrome logs `Unrecognized manifest key 'browser_specific_settings'` on load. That
is expected for the cross-browser build and does not affect functionality.

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select `manifest.json` inside this folder.

A temporary add-on is removed when Firefox restarts; repeat the steps after a
restart, or sign the extension for permanent installation.

---

## Publishing to the Chrome Web Store

The submission material lives in [`store/`](store/): [`store/listing.md`](store/listing.md)
holds every field the store asks for — single purpose, the three permission
justifications, the data-usage answers and a pre-submit checklist — as
copy-paste text, [`store/privacy-policy.md`](store/privacy-policy.md) is the
policy the listing links to, and [`store/screenshots/`](store/screenshots/) holds
the two 1280x800 screenshots. The upload artifact is `safeblock-extension.zip`
(manifest `0.1.11`); rebuild it if a runtime file has changed. The publisher
contact email and its verification are dashboard-only settings and cannot be
done from this repository.

---

## Settings

Two switches exist, and both the popup and the options page show the same pair.

**Open the popup:** click the SafeBlock icon in the toolbar. Its page is
`popup/popup.html`.

**Open the options page:**

- Chrome: `chrome://extensions` → SafeBlock **Details** → **Extension options**.
- Firefox: `about:addons` → SafeBlock → **Options** / **Preferences**.

The options page is `options/options.html`. The popup does not link to it.

| Toggle | Effect | Default |
|---|---|---|
| **Block ads and trackers** (`adBlocking`) | Enables the `ads_trackers` ruleset and starts the isolated-world YouTube pass (`content/youtube.js`) and the EPORNER overlay hider (`content/eporner.js`). Turning it off disables that ruleset, stops those passes, and publishes `data-safeblock-adblocking="off"`, which makes `content/page-world.js` inert from then on (an absent flag counts as on); the adult filter keeps its own state and stays on if it was enabled. | On |
| **Block adult content (opt-in)** (`adultFilter`) | Enables the `adult_filter` ruleset. Turning it on shows a confirmation dialog first; cancelling it reverts the checkbox and stores nothing. | **Off** |

Changes take effect immediately — the extension calls
`declarativeNetRequest.updateEnabledRulesets()` from the popup/options page, and
the isolated-world YouTube script also reacts to the settings change without a
page reload. Pages already loaded may keep content until refreshed.

The adult filter says "known adult domains": it is a domain blocklist. It does
not inspect page content.

---

## Permissions

SafeBlock requests exactly two permissions (`manifest.json`):

- **`declarativeNetRequest`** — lets the browser's networking engine apply the
  static block lists. SafeBlock does not read, intercept or modify requests in
  its own code; it only toggles which shipped rule lists are enabled. There is
  no `webRequest`, no `host_permissions`, no background worker.
- **`storage`** — stores the two settings booleans in `browser.storage.local`.
  Nothing else is stored.

### Privacy properties

- **No logging to disk.** Shipped code contains no `console.*` calls and no file
  or download APIs; there is no debug log to grow, rotate or leak.
- **No telemetry, no analytics, no network calls** from extension code. No
  remote scripts are loaded, and no URLs are fetched by SafeBlock itself.
- **Settings only.** The stored values are the booleans `adBlocking` and
  `adultFilter`. No history, no page contents, no browsing data, no cookies.
- The only timer in the code is a 250 ms debounce in `content/youtube.js`; it is
  cancelled when ad blocking is off. No polling anywhere.

---

## How it works / project structure

On a fresh install the browser applies only the ruleset the manifest marks
enabled (`ads_trackers`). The popup and options pages read the two settings
from `browser.storage.local`, then call `lib/rules.js` → `applyRuleState()`,
which translates them into a single
`declarativeNetRequest.updateEnabledRulesets()` call. Because there is no
background page, that toggle happens only while a settings page is open; stored
settings are re-applied the next time one is opened. Content scripts read the
same settings independently and start or stop themselves.

```
manifest.json            MV3 manifest: permissions, rulesets, content scripts, popup/options
rules/ads_trackers.json  Static DNR block list for ads/trackers (ids 1-167, priority 1)
rules/adult_filter.json  Static DNR block list for adult domains (ids 1000-1180, priority 2)
lib/compat.js            Aliases chrome -> browser so one code path works in both engines
lib/settings.js          Defaults + getSettings()/setSettings() over browser.storage.local
lib/rules.js             Maps settings to ruleset enable/disable via updateEnabledRulesets()
content/youtube.js       YouTube per-surface ad pass, isolated world (document_idle): skip click, bounded seek, ad-slot and feed-cell hiding (desktop and m.youtube.com)
content/page-world.js    YouTube /watch player-response pruner, page world (world: "MAIN", document_start): deletes adPlacements/playerAds/adSlots from fetch, XHR and ytInitialPlayerResponse
content/eporner.js       EPORNER in-player ad overlay hider, isolated world (document_start): hides .vjs-inplayer-container, #adPlayerIfr and #adPlayerIfrMob while adBlocking is on
popup/                   Toolbar popup: popup.html, popup.js, popup.css
options/                 Options page: options.html, options.js, options.css
icons/                   icon16.png, icon32.png, icon48.png, icon128.png; tools/make_icons.py regenerates them
store/                   Chrome Web Store submission pack (listing copy, privacy policy, screenshots)
tools/                   make_icons.py (icons), make_store_screenshots.js (store images), check_store_pack.py, check_ad_rules.py
LICENSE                  Apache License 2.0
QA_REPORT.md             Static QA verification report and defects found against 0.1.1
SECURITY_REVIEW.md       Security and privacy review, with residual risk and release gate
RELEASE_REPORT.md        Packaging report: artifact hash, git commit, checks, rollback
```

There is no page-level adult content script. Domain blocking is done entirely by
the `adult_filter` ruleset, and every content script is scoped to YouTube or
EPORNER, so the extension never asks for site-wide host access.

---

## Customizing the block lists

Both lists are static `declarativeNetRequest` rulesets with the same shape. Each
file is a **top-level JSON array** of rule objects (a static ruleset file is an
array, not an object wrapping a `rules` key), and each array element looks like
this:

```json
{
  "id": 158,
  "priority": 1,
  "action": { "type": "block" },
  "condition": {
    "urlFilter": "||example-adnetwork.com^",
    "resourceTypes": [
      "main_frame",
      "sub_frame",
      "script",
      "image",
      "xmlhttprequest",
      "media",
      "ping",
      "object",
      "other"
    ]
  }
}
```

**To add an ad or tracker domain:** append an object to the top-level array in
`rules/ads_trackers.json`, give it the next free id, and use `priority` `1`.

**To add an adult domain:** append an object to the top-level array in
`rules/adult_filter.json`, give it the next free id, and use `priority` `2`.

Conventions used by both files:

- Keep ids inside the file's range: ads `1`–`999` (currently `1`–`167`, so the
  next free id is `168`); adult `1000` and up (currently `1000`–`1180`, so the
  next free id is `1181`). Ids must be unique, and the two ranges must not
  overlap.
- Anchor a domain filter with the `||domain^` form so it matches the domain and
  its subdomains only. A bare `||domain/path` also matches longer paths.
- `resourceTypes` lists the request kinds to block; copy the existing list unless
  you need something narrower. Rules 1–109 cover `main_frame`, `sub_frame`,
  `script`, `image`, `xmlhttprequest`, `ping`, `object` and `other`, so
  `navigator.sendBeacon()`/`<a ping>` beacons and `<object>`/`<embed>` loads to a
  listed domain are blocked as well. Rules 110–132 and 158–167 add `media`
  (110–130 are the tube-site network domains, 131–132 the VAST path rules,
  158–161 the xHamster pre-roll rules, 162–163 the xVideos ExoClick pre-roll
  rules, 164–167 the EPORNER VAST aggregator, ad-zone and `/getadb/` rules),
  because a video pre-roll creative is fetched as a media request.
  Rules 133–136, 137–151 and
  157 keep narrower endpoint sets: 133, 135, 136, all of 137–151 and 157 use
  only `xmlhttprequest`, `ping` and `other`, while 134 (`||youtube.com/pagead/`)
  and 152–156 (the `google.com/pagead/` paths) use `sub_frame`, `script`,
  `image`, `xmlhttprequest`, `ping`, `object` and `other` and never
  `main_frame`. The older group keeps the resource set it was last reviewed
  with, so adding `media` there is a separate change.
- A `urlFilter` without `||` is a substring match anywhere in the URL, which is
  how the two `/vast.php?idzone=` rules, `/do2/*/vast?spot=` and
  `/v1/vast.php?*idz=` reach an ad server on any host. Only add
  a path filter when the path is ad-serving by definition, or it blocks ordinary
  content too.
- Existing rules use `"priority": 1` (ads) and `"priority": 2` (adult).

**The JSON must stay valid**, or the browser will refuse to load the extension
and report a manifest/ruleset error. After editing, run:

```sh
python3 -m json.tool rules/ads_trackers.json > /dev/null
python3 -m json.tool rules/adult_filter.json > /dev/null
# the top level must be an array of rules
python3 -c 'import json;assert isinstance(json.load(open("rules/ads_trackers.json")), list)'
python3 -c 'import json;assert isinstance(json.load(open("rules/adult_filter.json")), list)'
```

Then reload the extension (see below) so the new ruleset is read.

---

## Limitations and troubleshooting

- **No per-site allowlist.** There is no "pause on this site" control; toggles
  are global. Current workaround: turn ad blocking off for the site you need,
  then turn it back on.
- **YouTube DOM changes can break the content script.** `content/youtube.js`
  relies on YouTube's class names and custom element names (`.ytp-ad-skip-button*`,
  `.ad-interrupting video`, `ytd-ad-slot-renderer`, …). If YouTube renames or
  restructures them, ad handling silently stops while domain blocking keeps
  working.
- **EPORNER overlay hiding is also selector-based.** `content/eporner.js` hides
  `.vjs-inplayer-container`, `#adPlayerIfr` and `#adPlayerIfrMob`; if EPORNER
  renames those class/id names, the empty overlay container can reappear while
  the network rules keep blocking its ad requests.
- **In-feed ad hiding is cosmetic, best-effort DOM filtering.** Sponsored cards
  are hidden by an injected `display: none` style that matches YouTube's current
  custom elements: player-area units (`#player-ads`,
  `.ytp-ad-overlay-container`, `ytd-display-ad-renderer`) and
  in-feed, shelf, sidebar, search and masthead units (`ytd-ad-slot-renderer`,
  `ytd-in-feed-ad-layout-renderer`, `ytd-promoted-sparkles-web-renderer`,
  `ytd-promoted-video-renderer`, `ytd-compact-promoted-video-renderer`,
  `ytd-promoted-sparkles-text-search-renderer`, `ytd-search-pyv-renderer`,
  `ytd-companion-slot-renderer`, `ytd-banner-promo-renderer`,
  `ytd-statement-banner-renderer`, `ytd-brand-video-shelf-renderer` and
  `#masthead-ad`), plus the merch, shopping and product overlays
  (`#related ytd-merch-shelf-renderer`, `#shopping-timely-shelf`,
  `yt-overlay-product-sticker` and `.ytp-suggested-action-badge`). Hiding only
  the inner renderer would leave the card's grid
  cell in place, so the script also walks up to the nearest feed cell
  (`ytd-rich-item-renderer`, or the Shorts cell: the `ytd-shorts` wrapper,
  falling back to the reel) and tags it with
  `safeblock-hidden-tile`, which the same stylesheet hides; the tag is removed
  again if the cell no longer holds an ad renderer. Multi-item containers
  (`ytd-rich-section-renderer`, `ytd-item-section-renderer`) are deliberately
  not marked, so first-party results that share a container with an ad stay
  visible (N8/DEF-4). A CSS parent selector would be shorter, but `:has()` only shipped
  in Firefox 121 while the manifest allows Firefox 113.0, so a `:has()` rule
  would silently match nothing on Firefox 113–120. A renamed or obfuscated
  renderer silently stops matching, and these are first-party ads served from
  YouTube's own domain, so the network-level `declarativeNetRequest` rulesets
  cannot cover them. On `m.youtube.com` the stylesheet adds the three mobile-only
  selectors listed above and treats `ytm-rich-item-renderer` as the tile
  wrapper; those were taken from AdGuard Base filter 2.5.11.62 and have not been
  checked against a live mobile DOM, so mobile coverage is limited to those
  three selectors plus the shared desktop ones. The script re-applies the
  style on YouTube's SPA navigation, but it never guarantees that every
  sponsored card is removed. Hiding is checked against a stub DOM only; no
  live-browser YouTube test is recorded.
- **In-stream fast-forward is bounded.** The script seeks an ad video only when
  `duration - 0.1` lies inside `video.seekable`, and it spaces and caps attempts
  per ad. A mid-roll whose end is not buffered yet is not seeked: it plays
  through with YouTube's badge, countdown and skip button still visible in
  `.ytp-ad-module` (that element is deliberately not hidden), instead of
  jumping into unfetched data and freezing the player. If the bounded attempts
  leave the playhead in place, the script calls `video.play()` once to resume
  playback.
- **YouTube ad hiding starts at `document_idle`, not `document_start`.** The
  injected stylesheet is created by `content/youtube.js`, and `manifest.json`
  declares no `css` content-script entry, so a YouTube ad slot can paint for a
  frame or more before the style lands. The `document_start` scripts are
  `content/page-world.js` (prunes player-response bodies, no DOM hiding) and
  `content/eporner.js` (creates its overlay style at `document_start`); pre-paint
  CSS for YouTube (AdGuard review G8) is not shipped.
- **Unpacked extension needs reloading after code changes.** After editing JS,
  HTML, CSS or rules, click the reload button on the SafeBlock card in
  `chrome://extensions`; in Firefox, remove and re-add the temporary add-on.
  Then refresh the affected tabs — content scripts do not update in already-open
  pages.
- **Toggles move but nothing is blocked.** Confirm the browser supports static
  rulesets (Firefox 113+), and confirm the matching ruleset is enabled. A
  ruleset that was never enabled, or a broken JSON file, produces no blocking.
- **Some sites still show ads.** First-party or server-side ads served from the
  site's own domain are not in the list; adding that domain would block the
  whole site. Add only dedicated ad/tracker hosts.

### Video pre-roll ads: limits

- **A pre-roll served from the video's own URL cannot be blocked this way.** The
  VAST path rules stop the ad request a player makes before playback. If a site
  instead stitches the ad creative into the same host and path as the video, or
  drives it from a page variable read out of inline script, there is no request
  to block: a domain rule would take the video with it, and `resourceTypes`
  cannot tell the creative from the content. That case needs a script in the
  page's own JavaScript world. SafeBlock ships exactly one, and only for
  YouTube: `content/page-world.js` (`"world": "MAIN"`, `document_start`) deletes
  the ad entries from the player response on `/watch`. Every other site keeps
  the gap — there is no page-world script outside `youtube.com`. `world: "MAIN"`
  needs Chrome 111+ and Firefox 128+; on Firefox < 128 the entry falls back to
  the isolated world and the file returns without patching, even though
  `manifest.json` still allows Firefox 113.
- **The blocked request is the ad document, not the ad itself.** When the VAST
  request is blocked the player gets no ad to play; whether it then starts the
  video, shows its own spinner or displays an error is the player's choice, and
  it can change without notice. A site that treats a failed ad request as a
  playback error is worse off than before — this is the trade every ad blocker
  makes, and it is not verified on any live site here.
- **The host list is curated from public filter lists, not from one site.** The
  21 network domains each have an exact `||domain^` entry in EasyList's adserver
  list, and the two path rules reproduce entries in uBlock Origin's `uAssets`
  filters. Sites change vendors and CDN hostnames; nothing re-checks the list, so
  a network that starts serving from a new host is missed until a rule is added.
  `tools/check_ad_rules.py` proves the shipped filters match the sample URLs they
  are meant to, not that a given site still uses those hosts. The xHamster
  rules 158–161 and xVideos rules 162–163 were derived from live page and
  player-script fetches on 2026-12-15 (xHamster's
  `xplayerPluginSettings.ads.vastUrls` and three VAST responses; xVideos'
  `player.html5hls.static.js` VAST URL builder and a `pemsrv.com` VAST
  response; EPORNER's `/xhr/video/` API `vast.tag`, `/xhr/vast/` aggregator
  response, `/dot/dot.php` ad-zone response and `/getadb/` fallback), plus a
  headless Chromium run on 2026-12-15 confirming the EPORNER rules block the
  ad endpoints while `/dot/pop4.php`, `/xhr/video/` and the stream CDN load.

### Known issues and residual risks

- **Not exercised in a browser.** All of the verification recorded in
  [`QA_REPORT.md`](QA_REPORT.md) and [`SECURITY_REVIEW.md`](SECURITY_REVIEW.md)
  is static: no Chrome or Firefox run is recorded. The YouTube tile hiding has
  been exercised only against a stub DOM built from the renderer names in
  `content/youtube.js`, never against live youtube.com, and the `m.youtube.com`
  selectors have no live or stub-DOM mobile fixture recorded. Loading the unpacked
  extension and confirming that a known ad domain is blocked and that a
  sponsored feed tile disappears is still required before release.
- **The cell wrapper pass is deliberately single-cell.** It marks the nearest
  `ytd-rich-item-renderer` (or a Shorts cell) and never a multi-item
  container such as `ytd-rich-section-renderer` or `ytd-item-section-renderer`,
  because those also hold ordinary search results or shelves and marking one hid
  first-party items with the ad (N8/DEF-4). The trade-off is that an ad whose
  only wrapper is such a container has just its own renderer hidden: the cell
  may remain as a smaller blank space. The stub DOM reproduces the mechanism;
  whether live YouTube nests ads that way is unverified, and the risk is
  recorded in [`QA_REPORT.md`](QA_REPORT.md).
- **Matching is by element name only, with no badge or text heuristic.** A
  renamed or obfuscated renderer is silently missed rather than hidden twice, so
  a new variant has to be added to `HIDE_SELECTORS` (or to the tile wrapper
  list) by hand; nothing inspects a card for a "Sponsored" label before hiding
  it.
- **Adult filter false positives (L3).** The opt-in list blocks whole domains
  with no per-site allowlist, including mixed-use hosts such as `nifty.org`, so
  a false positive can only be undone by turning the whole filter off. The list
  is a curated static snapshot, last reviewed 2026-11-21; its provenance is not
  recorded per entry.
- **The review documents describe an earlier reviewed snapshot, not this tree.**
  The findings QA and the security review filed against that snapshot — the
  `<all_urls>` content script (H1/O1), the duplicate `lib/settings.js` injection
  (D1/M1), `||facebook.com/tr` (D2/L2), the missing `strict_min_version`
  (D3/I2) and the missing `ping`/`object`/`other` resource types (L1) — are
  fixed in this tree. The reports keep the original findings as the record of
  that review.

---

## Development notes

Sanity-check the shipped files before loading a build:

```sh
# JSON syntax (manifest and both rulesets)
python3 -m json.tool manifest.json > /dev/null
python3 -m json.tool rules/ads_trackers.json > /dev/null
python3 -m json.tool rules/adult_filter.json > /dev/null

# JavaScript syntax, every shipped script
for f in lib/*.js content/*.js popup/*.js options/*.js; do node --check "$f"; done

# the Chrome Web Store pack still matches the manifest, the rule lists and the settings
python3 tools/check_store_pack.py

# the rule lists still hold: ids, priorities, resource types, and the URLs the
# shipped urlFilters do and do not match (video pre-roll rules included)
python3 tools/check_ad_rules.py
```

The first four commands exit `0` and print nothing on success;
`tools/check_ad_rules.py` and `tools/check_store_pack.py` print one `PASS` line
per assertion and exit `0` when they all hold — `300 checks` and `65 checks`
respectively on this tree. `tools/check_store_pack.py` derives the rule counts
and id ranges from the rule files themselves and asserts the two YouTube
content-script entries, so it tracks the YouTube ruleset growth instead of
pinning the pre-YouTube numbering. Prefer `node --check` over
running the files: the scripts expect `browser.storage` and a DOM, so they only
execute inside the extension.

Load order matters. Popup and options pages load `lib/compat.js`, then
`lib/settings.js`, then `lib/rules.js`, then their own script; content scripts
load `lib/compat.js` and `lib/settings.js` before `content/*.js`. Keep that order
if you add files, and keep `lib/settings.js` re-entrant: it can be evaluated more
than once in one isolated world, so it keeps its declarations inside an IIFE and
publishes `getSettings`/`setSettings` only when they are still missing.

There is no build step, no package manager, and no bundler: the repository root
is the extension.

---

## License

SafeBlock is released under the [Apache License 2.0](LICENSE).

```
Copyright 2026 radu1006
```

You may not use the project except in compliance with the License; a copy ships
in [`LICENSE`](LICENSE) and is also available at
<http://www.apache.org/licenses/LICENSE-2.0>. Unless required by applicable law
or agreed to in writing, the software is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.

The license covers the extension source, the static rule lists in `rules/` and
the documentation in this repository. Third-party domain names appear in the
block lists for identification only; no trademark rights are granted.

Source: <https://github.com/radu1006/SafeBlock>
