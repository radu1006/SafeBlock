# AdGuard for Chrome vs SafeBlock on YouTube — static comparison

Research ticket `tkt_3ba094a4-7964-44a8-a769-9bd2461a45f1`. Read-only: no product file was
modified. Evidence bundles: `.verify/adguard_rea/package.txt`,
`.verify/adguard_rea/filter_lists.txt`, `.verify/adguard_rea/safeblock_side.txt`.

## 1. Method and artifacts

| Artifact | Identity |
| --- | --- |
| AdGuard for Chrome CRX | `https://clients2.google.com/service/update2/crx?response=redirect&prodversion=131.0&acceptformat=crx3&x=id%3Dbgnkhhnnamicmpeenaelnjfhikgbkllg%26uc` → 302 → `.../BGNKHHNNAMICMPEENAELNJFHIKGBKLLG_5_6_2_9.crx`, HTTP 200, 31,982,744 B |
| CRX SHA-256 | `8b6e550e4f7c101bac92ae79812e23c95e04440e95dac9ddba7e12be8c09e6a4` (CRX3: `Cr24`, header 1309 B, ZIP at offset 1321) |
| Package version | **5.6.2.9**, `manifest_version: 3`, `minimum_chrome_version: 121` (`manifest.json`) |
| Filter list this build consumes | AdGuard Base filter **2.5.8.27**, `sha256 a65b77aa…8f6369`, `https://filters.adtidy.org/extension/chromium-mv3/filters/2.txt`; Tracking Protection filter `3d4872c2…8a01fd` from `…/filters/3.txt` |
| SafeBlock | `content/youtube.js` (647 lines), `manifest.json` 0.1.3, `rules/ads_trackers.json` (132 rules) |

Everything below is static: file contents, grep hits, and the CRX/zip parse. **No browser run of
AdGuard was performed**, so no claim here rests on observed AdGuard behaviour on a live YouTube
session (see §6).

Package facts that frame the comparison (`manifest.json` of the AdGuard package):

- MV3 with a **service worker** (`pages/background.js`) and **`host_permissions: ["<all_urls>"]`**;
  permissions include `scripting`, `userScripts`, `webRequest`, `declarativeNetRequest`.
- Content script `pages/content-script-start.js` at **`document_start`** on `http/https`, all frames.
- **55 declarative rulesets**, one per filter id, all `enabled: false` until the user enables that
  filter (`filters/declarative/ruleset_2/…` = Base filter, `ruleset_3` = Tracking).
- No cosmetic-rule list is shipped in the CRX: element hiding is applied at runtime through
  `chrome.scripting.insertCSS` (`pages/background.js:177495-177510`, helper at `:176939`), driven by
  rules compiled from filter lists (`Engine.createSync` at `pages/background.js:112176`, `cosmeticEngine` at `:112204`).
- All page-world JS is **prebuilt into the package**: `filters/local_script_rules.json` (495 bodies,
  5493 lines). `youtube.com#%#…` scriptlet bodies from the Base filter appear there **byte-identically**
  (e.g. Base `filter_2.txt:44053` and `:44070` are exact keys, `permittedDomains: ["www.youtube.com"]`).
  This is AdGuard's no-remote-code story: rule text says *when*, bundled JS says *what*
  (`pages/background.js:202750` — "Search for 'JS_RULES_EXECUTION'"; `filters/local_script_rules.json:2`).

## 2. What AdGuard actually does on YouTube (mechanism → citation)

1. **Strip ad tokens from the player response, in the page's own world.**
   `filter_2.txt:44017-44020` `youtubekids.com,youtube-nocookie.com,youtube.com#%#//scriptlet('set-constant', 'ytInitialPlayerResponse.adPlacements', 'undefined')` (also `adSlots`, `playerAds`, `playerResponse.adPlacements`);
   `filter_2.txt:44037` `youtube.com#%#//scriptlet('json-prune', 'playerResponse.adPlacements playerResponse.adSlots', …)`;
   `filter_2.txt:44038` `json-prune-xhr-response` and `:44039` `json-prune-fetch-response` over `adPlacements playerAds adSlots` for `/player(?!.*(get_drm_license))|playlist\?list=|watch\?[tv]=`;
   `filter_2.txt:44070-44071` page-world `Promise.prototype.then` proxies that rewrite `"adSlots"/"playerAds"` to `"no_ads"` and `delete n.adSlots, delete n.playerAds`.
   Shipped bodies: `filters/local_script_rules.json:1023` (`n[0].adSlots=[]`), `:3996` (`delete n.adSlots, delete n.playerAds`), `:3988`.
2. **Feed/search/Shorts ad entities pruned before render.**
   `filter_2.txt:44074-44075` `json-prune` of `…richGridRenderer.contents.[-].richItemRenderer.content.adSlotRenderer` (and the `ytInitialData.*` variant);
   `filter_2.txt:44087` `m.youtube.com#%#//scriptlet('json-prune-fetch-response', '$..itemSectionRenderer.contents[?(@.adSlotRenderer)]', '', '/get_watch')`;
   `filter_2.txt:44068` `youtube.com#%#//scriptlet('json-prune', 'entries.[-].command.reelWatchEndpoint.adClientParams.isAd')` (Shorts).
3. **Cell-level element hiding with `:has()`, never the multi-item container.**
   `filter_2.txt:152576` `youtube.com###contents > ytd-rich-item-renderer:has(> ytd-ad-slot-renderer)`;
   `:152588` `youtube.com##ytd-rich-item-renderer:has(> #content > ytd-ad-slot-renderer)`;
   `:152581` search `… > .ytd-item-section-renderer > ytd-search-pyv-renderer…`;
   `:152583` watch sidebar `… > ytd-ad-slot-renderer…`; `:152579` Shorts `###shorts-inner-container > .ytd-shorts:has(> .ytd-reel-video-renderer > ytd-ad-slot-renderer)`;
   extended selectors at `:64331-64332` (`:has(...)`, `:upward(2)`).
4. **Ad-request endpoints blocked, with exceptions.** `filter_2.txt:142845` `||youtube.com/youtubei/v1/player/ad_break`,
   `:142844` `||youtube.com/pagead/`, `:44091` `||youtube.com/get_video_info?*=adunit&$important`, `:142908` `||youtube.com/get_video_info?*adunit$~third-party`, `:44045` `||googlevideo.com/initplayback?source=youtube&*&c=TVHTML5&oad=$xmlhttprequest,domain=youtube.com`;
   tracking strikes `filter_3.txt:130584-130586` (`youtubei/v1/log_event`, `api/stats/ads`, `qos`). Exceptions: `filter_2.txt:44106-44107`, `:71481-71482`, `:19416` (`youtube.com#@##player-ads`), `:91554` (`#@#.video-ads`).
   DNR equivalents ship as rules, e.g. `filters/declarative/ruleset_2/ruleset_2.json` contains
   `{"action":{"type":"block"},"condition":{"urlFilter":"||youtube.com/youtubei/v1/player/ad_break"}}` (single-line file).
5. **Player-world instrumentation is gated per surface.** `filter_2.txt:44089` skips `/shorts/`, `youtube.com/tv`, `/embed/`; `:44046` is TV-only (`[$path=/tv]`); `:44057-44058` are `#@%#` exceptions; comments at `:44035-44044` explain the tv.youtube.com breakage that forced the split.
6. **No skip-clicking, no seek.** Grep of both filter lists for active `ytp-ad` selectors yields one hit, `filter_2.txt:58389` `youtube-nocookie.com##.ytp-ad-progress-list`. `.ytp-ad-module` is not hidden.

## 3. Per-surface comparison

| Surface | SafeBlock (`content/youtube.js`, `rules/ads_trackers.json`) | AdGuard 5.6.2.9 (+ Base 2.5.8.27) | Delta |
| --- | --- | --- | --- |
| **Pre-roll** | Reactive: click `.ytp-ad-skip-button*`/`.ytp-skip-ad-button` (`:24-28`, `:155-162`), plus bounded seek to `duration-0.1s` behind a seekable-range + 1 s cooldown + 2-attempt cap (`:30`, `:97-104`, `:240-282`). Nothing suppresses the ad itself. | `adPlacements`/`playerAds`/`adSlots` removed from `ytInitialPlayerResponse` and from player XHR/fetch bodies (`filter_2.txt:44017-44020`, `:44037-44039`, `:44070-44071`). Ad never stitched. | AdGuard prevents; SafeBlock waits for the ad and then fights it. |
| **Mid-roll** | Same seek path, capped at 2 attempts per duration; long/unseekable mid-rolls are left to the user (`:253`, `:266-270`). | Same JSON prune covers mid-roll slot data (`:44038-44039`), plus `youtubei/v1/player/ad_break` blocked (`:142845`). | Structural, not tuned: one side removes the slot, the other races it. |
| **In-feed / shelf** | CSS hides the ad renderers (`:40-53`), then JS walks up to `ytd-rich-item-renderer`/`ytd-rich-section-renderer`/`ytd-item-section-renderer` and marks the wrapper (`:60-71`, `:402-471`); containers are only hidden when `FIRST_PARTY_CONTENT_SELECTOR` finds nothing (`:75-81`, `:429-451`). | Cell-only selectors `ytd-rich-item-renderer:has(> #content > ytd-ad-slot-renderer)` (`:152588`, `:152576`) and entity prune of `richGridRenderer … adSlotRenderer` (`:44074-44075`). | AdGuard never hides a multi-item container, so the Def-4 class cannot occur there. |
| **Search ads** | Hides `ytd-promoted-sparkles-text-search-renderer`, `ytd-search-pyv-renderer` (`:47-48`); the surrounding `ytd-item-section-renderer` is hidden too when no allowlisted renderer is inside (`:68-71`, `:443-451`) — reproduced as **N8/DEF-4** in `.verify/out_probe_final.txt:42-44`. | `… > .ytd-item-section-renderer > ytd-search-pyv-renderer…` (`:152581`) and, on mobile, `$..itemSectionRenderer.contents[?(@.adSlotRenderer)]` pruned (`:44087`); the container itself is never targeted. | Same defect surface minus the container rule. |
| **Overlay / banner** | Hides `#player-ads`, `.ytp-ad-overlay-container`, `ytd-display-ad-renderer`, `ytd-companion-slot-renderer`, `ytd-banner-promo-renderer`, `ytd-statement-banner-renderer`, `#masthead-ad`, `ytd-brand-video-shelf-renderer` (`:31-54`); `.ytp-ad-module` deliberately visible (comment `:32-34`). | Masthead (`:152582`), watch sidebar ad slot (`:152583`), plus product surfaces SafeBlock has no rule for: merch shelf (`:152577`, `:152584`), `#shopping-timely-shelf` (`:152578`), `yt-overlay-product-sticker` (`:152587`), `.ytp-suggested-action-badge` (`:152585`). `.ytp-ad-module` also left alone. | AdGuard's set is wider on shopping/merch overlays; both leave the ad module visible, so SafeBlock's choice is not a regression. |
| **Shorts** | No Shorts-specific code: no `ytd-reel-video-renderer`/`#shorts-inner-container` selectors, and the wrapper list (`:60-64`) does not exist inside the Shorts player. Only the generic `ytd-ad-slot-renderer` hide (`:39`) applies. | `reelWatchEndpoint.adClientParams.isAd` pruned (`:44068`), `#shorts-inner-container > .ytd-shorts:has(> .ytd-reel-video-renderer > ytd-ad-slot-renderer)` (`:152579`); its player instrumentation is explicitly skipped on `/shorts/` (`:44089`). | Largest coverage hole on our side. |
| **Network layer** | `rules/ads_trackers.json`: 132 rules, **all** `action.type = "block"`, **0** rules with `redirect`/`transform`; `grep -ciE "youtube\|googlevideo\|youtubei"` → **0**. | 235 shipped DNR rule conditions name those hosts (all filter text mentioning them: 523 rules, 501 block / 21 allow / 1 allowAllRequests), plus ad/tracking endpoint blocks listed above and `dclk_video_ads` redirects for third-party players (`filter_2.txt:57940`). Zero `$removeparam` rules for youtube/googlevideo. | SafeBlock has no YouTube network coverage at all. |

## 4. Prioritized gaps (max 8)

**G1 — No page-world access, so the ad is never prevented (P0).**
AdGuard deletes `adPlacements`/`playerAds`/`adSlots` before the player reads them
(`filter_2.txt:44017-44020`, `:44037-44039`, `:44070-44071`; shipped bodies
`filters/local_script_rules.json:1023`, `:3996`, injected MAIN-world via
`pages/background.js:176439`/`:177016`, `chrome.userScripts.register` at `:178128`). SafeBlock is
isolated-world only (`manifest.json:24-36`, no `world`, no `scripting`/`userScripts` permission) and
can only click or seek after the fact (`content/youtube.js:24-30`, `:240-282`).
*Files a fix would touch:* `manifest.json`, `content/youtube.js`, plus a new page-world file.
*Observable check:* on a pre-roll watch page, `document.getElementById('movie_player').getPlayerResponse().adPlacements`
is `undefined` under AdGuard's mechanism and a non-empty array under SafeBlock today.

**G2 — Container over-hiding (N8/DEF-4) is a design choice AdGuard does not make (P0).**
`shouldHideTile()` hides `ytd-item-section-renderer`/`ytd-rich-section-renderer` whenever
`FIRST_PARTY_CONTENT_SELECTOR` matches nothing (`content/youtube.js:68-71`, `:75-81`, `:429-451`),
so a search section holding an ad plus a channel result disappears
(`.verify/out_probe_final.txt:42-44`). AdGuard hides only the cell
(`filter_2.txt:152576`, `:152588`, `:64331-64332`) and prunes the ad entity (`:44074-44075`).
*Files:* `content/youtube.js`.
*Observable check:* re-run the N8 probe; expected `section marker=false`, channel result visible,
ad renderer still `display:none`.

**G3 — No network rules for youtube/googlevideo/youtubei (P1).**
`rules/ads_trackers.json` has 132 block rules and none for those hosts; AdGuard ships
`youtubei/v1/player/ad_break`, `pagead/`, `get_video_info?*adunit`, `api/stats/ads`, `log_event`
blocks with explicit exceptions (`filter_2.txt:142844-142845`, `:44091`, `:142908`, `:44106-44107`,
`filter_3.txt:130584-130586`).
*Files:* `rules/ads_trackers.json` (static DNR; no new permission needed).
*Observable check:* DevTools network filter `youtubei/v1/player/ad_break` returns 0 hits across a
mid-roll session with the rule present, and 1+ without it; also assert `ad_status.js`/`pagead` still
allowed where AdGuard allows them (`:19417`).

**G4 — Shorts is uncovered (P1).**
SafeBlock has no reel/shorts selector or entity handling (`content/youtube.js:31-71`).
AdGuard prunes `reelWatchEndpoint.adClientParams.isAd` (`filter_2.txt:44068`) and hides the Shorts ad
cell (`:152579`).
*Files:* `content/youtube.js`.
*Observable check:* open `/shorts/` with an ad reel queued; assert every
`#shorts-inner-container .ytd-shorts` either lacks a `ytd-ad-slot-renderer` child or is hidden, and
that playback advances without an ad segment.

**G5 — Merch/shopping/product overlays missing (P2).**
SafeBlock's overlay list stops at banners/companions (`content/youtube.js:31-54`); AdGuard also
targets `ytd-merch-shelf-renderer`, `#shopping-timely-shelf`, `yt-overlay-product-sticker`,
`.ytp-suggested-action-badge` (`filter_2.txt:152577-152578`, `:152584-152587`).
*Files:* `content/youtube.js` (`HIDE_SELECTORS`).
*Observable check:* watch page with a merch shelf → `querySelectorAll('#related ytd-merch-shelf-renderer, #shopping-timely-shelf, yt-overlay-product-sticker').length === 0` and no ad-marked wrapper.

**G6 — Mid-roll handling is capped by construction (P2).**
`MAX_SEEK_ATTEMPTS = 2` with a seekable-range guard leaves long or unfetched mid-rolls playing
(`content/youtube.js:97-104`, `:168-191`, `:253-270`); AdGuard removes the slot data instead
(`filter_2.txt:44038-44039`) and blocks `ad_break` (`:142845`).
*Files:* `content/youtube.js`.
*Observable check:* instrument `fastForwardAdVideos` against the existing mid-roll probe
(`.verify/dev_midroll_ad.js`): assert `video.ad-showing` is absent within N seconds, not merely that
≤2 seeks were issued.

**G7 — No per-surface gating, so the aggressive paths run where AdGuard refuses to (P2).**
AdGuard excludes `tv.`, `/embed/` and `/shorts/` from its player patches
(`filter_2.txt:44046`, `:44089`, `:44057-44058`, comments `:44035-44044`). SafeBlock runs the same
selector set and seek logic on every `*://*.youtube.com/*` page (`manifest.json:26-28`), including
`/tv` and embeds.
*Files:* `content/youtube.js`, `manifest.json`.
*Observable check:* on `youtube.com/tv` and an `/embed/` page with `adBlocking` on: zero
`.safeblock-hidden-tile` elements and zero seek attempts (log-based), no console errors.

**G8 — Hiding starts at `document_idle` via JS, not at `document_start` (P3).**
AdGuard starts a content script at `document_start` (`manifest.json` of the package) and applies
cosmetic CSS from its service worker via `chrome.scripting.insertCSS` (`pages/background.js:177495-177510`). SafeBlock's stylesheet appears
only after `content/youtube.js` runs (`manifest.json:34`, `content/youtube.js:284-302`, `:528-537`),
so ad slots can paint before being hidden.
*Files:* `manifest.json`, `content/youtube.js`.
*Observable check:* a paint-timing probe on a feed page: timestamp of first `ytd-ad-slot-renderer`
rect vs. presence of `#safeblock-youtube-ads`; today the element is visible for at least one frame.

## 5. Reachability under SafeBlock's constraints

SafeBlock has no background page, no host permissions, and no page-world injection; only
`declarativeNetRequest` + `storage` (`manifest.json:6-9`). Against that:

| Difference | Reachable? |
| --- | --- |
| Network endpoint blocks (G3) | **Yes, now.** Static DNR rules need no new permission; AdGuard's own rule set shows the exact filters and the exceptions they need. |
| Cell-only hiding / no container rule (G2), Shorts selectors (G4), overlay set (G5), surface gating (G7) | **Yes, now.** Pure selector/logic changes in `content/youtube.js`. `:has()` is *not* required — the existing wrapper walk (`:402-413`) can be restricted to `ytd-rich-item-renderer` and the container branch deleted. |
| Removing ad tokens from the player response (G1) | **Architecturally possible, not free.** Needs a MAIN-world script. MV3 allows `chrome.scripting.executeScript({world:'MAIN'})` or `chrome.userScripts` (which in recent Chrome needs the user to enable "Allow user scripts"). Both raise the minimum browser version above SafeBlock's current Firefox 113 floor, so a version bump or fallback is part of the cost. Either way: new permission, new file, `document_start`, and it must stay **bundled** — AdGuard's own note (`filters/local_script_rules.json:2`) and its prebuilt-body design show that shipped-JS + rule-gated execution is the pattern that survives review. |
| Seeding pruned entities into `ytInitialData` (in-feed/Shorts) | **Only with G1.** Otherwise the DOM-level fix in G2/G4 is the ceiling. |

## 6. Not compared / assumptions

- **No runtime observation of AdGuard.** Everything about it is static (package + filter-list text).
  I did not confirm that the 5.6.2.9 MV3 build injects these scriptlets on a live page, nor measure
  its actual YouTube results.
- **Where the cosmetic rules live at runtime is not fully proven.** The CRX ships DNR rulesets and
  prebuilt JS rules but *no* YouTube element-hiding selector; `pages/background.js:202755-202757`
  says remote rule downloads are disabled in the MV3 build, yet the engine still compiles cosmetic
  rules from filter lists fetched at `…/chromium-mv3/filters/{id}.txt` (`:202793`, `:202856-202875`).
  The selectors cited are from Base filter 2.5.8.27, the list that build is configured for; the
  fetch-then-store path was not executed.
- **Selectors were not validated against today's YouTube DOM**, and YouTube varies by account,
  region and experiment.
- Out of scope: AdGuard Extra/userscripts, AdGuard Annoyances & Other filters, Firefox/Edge builds,
  DNR dynamic user rules, uBO comparison, and any measurement of ad-blocking efficacy.
- SafeBlock findings rely on the existing jsdom probes (`.verify/`), not a real browser.

## 7. Suggested follow-up tickets (not started)

1. `yt`: split the tile pass into "cell only" — drop `TILE_CONTAINER_TAGS` from `shouldHideTile`,
   keep the wrapper walk for `ytd-rich-item-renderer`; regression-test N8/DEF-4.
2. `yt`: add Shorts surface — `ytd-reel-video-renderer > ytd-ad-slot-renderer` handling plus a
   `/shorts/` probe fixture.
3. `yt`: add the safe subset of YouTube DNR blocks (`youtubei/v1/player/ad_break`, `pagead/`,
   `get_video_info?*adunit`, `api/stats/ads`) with AdGuard's exception list, and a ruleset test that
   asserts both the block and the `@@` exceptions.
4. `yt`: spike a bundled MAIN-world response-pruner (document_start) behind a flag; measure
   breakage on `/tv`, `/embed/`, `music.youtube.com` before enabling.

## 8. Verdict

The three differences most plausibly explaining AdGuard's better YouTube result are: (1) it removes
the ad *tokens* from the player response in the page's own world before playback
(`filter_2.txt:44017-44020`, `:44038-44039`, `:44070-44071`, shipped as prebuilt JS in
`filters/local_script_rules.json`) while SafeBlock can only click or seek after the ad exists
(`content/youtube.js:24-30`, `:240-282`); (2) it never hides a multi-item container — it prunes the
ad entity or hides the `:has()` cell (`filter_2.txt:152576`, `:152588`, `:44074-44075`) whereas
SafeBlock's allowlist container rule reproduces DEF-4 (`.verify/out_probe_final.txt:42-44`,
`content/youtube.js:443-451`); and (3) it carries an actual network layer for
`youtubei/v1/player/ad_break`, `pagead/`, `get_video_info?*adunit` and `api/stats/ads`, none of which
exists in `rules/ads_trackers.json` (0 YouTube rules out of 132). (2) and (3) are reachable today
inside SafeBlock's MV3/no-background/no-`<all_urls>` constraints; (1) is reachable only by adding a
bundled MAIN-world script plus a `scripting`/`userScripts` permission and `document_start` injection,
i.e. it is feasible but is a scope decision, not a selector fix.
