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

## 9. Beyond YouTube — gap check for the rest of AdGuard's blocking (WG-1)

> **Status note after WG-2 (shipped tree).** The findings in §1–§8 and the WG-1 snapshot in
> §9.1–§9.2 record the tree at their capture and are kept as the historical record. Since then
> WG-2 extended `rules/ads_trackers.json` from 136 to **157 rules** (ids 1–157; still all
> `action.type: block`, priority 1, `urlFilter` + `resourceTypes` only, with no allow, redirect,
> removeparam or domain scoping): rules 137–151 are 15 YouTube-family tracking-endpoint blocks
> (`xmlhttprequest`/`ping`/`other`) and rules 152–157 are 6 first-party URL-path blocks (five
> `google.com/pagead/` paths plus `googlevideo.com/initplayback` with YouTube's TVHTML5 ad
> parameters). Current resource-type counts are `xmlhttprequest`/`ping`/`other` 157,
> `sub_frame`/`script`/`image`/`object` 138, `main_frame` 132 and `media` 23. WG-2 also added
> three `m.youtube.com` selectors and the `ytm-rich-item-renderer` wrapper to `content/youtube.js`,
> and closed the G1 XHR path in `content/page-world.js` (`patchXhr` prunes the `responseText` of
> text `XMLHttpRequest` player responses). **G8 pre-paint CSS remains unshipped**:
> `manifest.json` declares no `css` content-script entry and `content/youtube.js` still injects its
> stylesheet at `document_idle`, so that finding stands.

Ticket `tkt_69cf1c91-8e41-406a-9863-e9b34af7070d` (WG-1). Read-only research: no product file was
modified. Evidence bundle: `.verify/adguard_gap_web.txt`; fresh package/filter captures in
`.verify/adguard_rea/`. Each item below carries one tag — **IMPLEMENT**, **PRODUCT DECISION** or
**OUT OF SCOPE** — and exact proposed DNR rules or selectors.

### 9.1 Scope, method, and version drift

- **Ticket-description gap:** the WG-1 ticket description (the literal list of eight areas and its
  acceptance criteria) was not present in the workspace or tool surface. The eight areas below are
  therefore derived from AdGuard's own shipped filter groups and blocking mechanisms
  (`filters/filters_i18n.json`: groups 1 Ad blocking, 2 Privacy, 3 Social widgets, 4 Annoyances,
  5 Security, 6 Other, 7 Language-specific) plus the mechanisms that back them (cosmetic CSS,
  scriptlets, `$removeparam`, `$popup`, exceptions/scoping). This is an **assumption**, not a quoted
  ticket requirement; if the ticket names different eight areas, remap without changing the evidence.
- **Fresh capture 2026-12-14 (network worked):** AdGuard for Chrome **5.6.3.12**, CRX 32,378,264 B,
  SHA-256 `b442a8de…a376218`; 54 rulesets, `ruleset_2` (Base) enabled by default; 370,366 static
  rules total (block 357,164 / allow 13,016 / allowAllRequests 186). This is newer than the
  5.6.2.9 package in §1–§8; **all line numbers in §9 are from the fresh files**
  (`.verify/adguard_rea/base2_2026-12-14.txt`, `tracking3_2026-12-14.txt`, `filter_*_2026-12-14.txt`,
  and the package ZIP `.verify/adguard_rea/adguard_2026-12-14.zip`, parsed in place). Fresh filter versions: Base 2.5.11.62,
  Tracking 2.1.17.90, URL Tracking 2.0.14.91, Cookie Notices 2.1.2.1, Popups 2.0.89.81, Social
  2.1.36.50. Citations in §1–§8 are left untouched and refer to the earlier capture.
- **SafeBlock at capture:** manifest `0.1.4`, HEAD `701b389`, clean tree. G1–G7 shipped; **G8
  pre-paint CSS is still unshipped** and is not re-scored here. Security review H1 is remediated:
  `manifest.json` has no `host_permissions`, no `<all_urls>`, no `background`/`service_worker`, no
  `web_accessible_resources`, no `scripting`/`userScripts`; `content/adult.js` is gone; the only two
  `content_scripts` entries match `*://*.youtube.com/*` (`manifest.json:24-46`), and
  `content/page-world.js` only prunes `/youtubei/v1/player` on `/watch`
  (`content/page-world.js:54-61`, `:220-226`, `:246-267`). `SECURITY_REVIEW.md:63-90` (H1) is why
  generic cosmetic/scriptlet work on other sites cannot be a quiet content-script addition.
- **SafeBlock DNR today:** `rules/ads_trackers.json` = 136 rules, **all** `action.type: block`,
  priority 1, only `urlFilter` + `resourceTypes`, zero allow/redirect/removeparam, zero
  `domainType`/`initiatorDomains`/`excludedRequestDomains` scoping. Resource types are only 8 of
  AdGuard's 15 (`xmlhttprequest`, `ping`, `other` on all 136; `sub_frame`/`script`/`image`/`object`
  on 133; `main_frame` on 132; `media` on 23; **no** `stylesheet`, `font`, `websocket`,
  `csp_report`, `webtransport`, `webbundle`). `lib/settings.js:9-12` and the popup/options pages
  expose exactly two booleans (`adBlocking`, `adultFilter`) and no per-site control.

AdGuard's non-YouTube blocking, by mechanism (fresh evidence):

| Mechanism | AdGuard evidence | SafeBlock today |
| --- | --- | --- |
| Static network block/allow | 370,366 rules in 54 rulesets; 357,164 block, 13,016 allow, 186 allowAllRequests; conditions include `domainType` 14,811, `initiatorDomains` 13,833, `excludedInitiatorDomains` 846, `excludedRequestDomains` 589, `regexFilter` 689; all 15 resource types | 136 block-only rules, no allow/scoping, 8 resource types |
| Cosmetic element hiding | Base filter 47,520 cosmetic + 2,576 extended CSS rules; Tracking 273 + 47; Social 14,417 + 1,159; Cookie 13,108 + 312; Popups 15,684 + 1,027; CSS is injected at runtime through `chrome.scripting.insertCSS` (`pages/background.js:181864-181869`, `:182435-182439`) | YouTube-only `HIDE_SELECTORS` (`content/youtube.js:39-70`); no generic CSS injection |
| Scriptlets / page-world JS | Base filter 5,341 `#%#` rules; Tracking 522; Cookie 2,853; Popups 1,433; 496 prebuilt bodies in `filters/local_script_rules.json` covering 1,171 permitted domains; injected in MAIN world via `chrome.scripting.executeScript` (`pages/background.js:181937-181943`); no remote scripts (comment at `filters/local_script_rules.json:2`) | `content/page-world.js` only YouTube `/watch` player-response pruning; no scriptlet engine |
| Tracking-parameter removal | URL Tracking filter 17: 2,776 active lines with `removeparam` (2,676 non-exception rules + 100 `@@` exceptions); Base 20 lines, Tracking 0; converter has `RemoveParamRedirect` (`pages/background.js:149269`, `:149297-149299`) and `queryTransform`/`removeParams` (`:160030`, `:160388`) | 0 rules; all 136 actions are `block` |
| Pop-ups | Base filter 2,871 `$popup` occurrences; AdGuard closes the popup tab with `tabs.remove` after observing `onBeforeRequest` (`pages/background.js:185821-185874`) | No `tabs` permission, no background; DNR cannot distinguish a popup from a normal navigation |
| Exceptions / scoping | 13,016 allow + 186 allowAllRequests rules; e.g. `@@||googletagmanager.com/gtag/js?id=$domain=decrypt.day` (`base2:18027`), `@@||securepubads.g.doubleclick.net/tag/js/gpt.js$domain=crazygames.com|shellshock.io|minijuegos.com` (`base2:18318`) | 0 allow rules; 132 rules include `main_frame`; no per-site bypass UI |
| Cookie / header / CSP modifiers | Tracking 1,114 `$cookie` lines (e.g. `||google.$cookie=ANID|IDE|DSID`, `tracking3:136431-136433`); Base 28 `$csp`, 2 `$removeheader` | No modifyHeaders/cookie removal; not expressible as a static block rule |
| Annoyance / social / regional / security filters | Social 16,747 active; Cookie 22,543; Popups 23,137; Mobile App Banners 4,386; Other Annoyances 8,778; Widgets 2,783; Security/Malware/regional filters also shipped as disabled rulesets | None; only `adBlocking` + opt-in `adultFilter` |

### 9.2 Prioritized gap items (W1–W8)

In ad-type terms, what SafeBlock still misses outside YouTube: **display/banner/rich-media and
native/sponsored ad requests** (W1), **analytics/telemetry/pixel hosts** (W2), **tracking parameters
in URLs** (W3), **in-page display/native/sponsored ads and overlays hidden by CSS** (W4),
**scriptlet-driven ads / anti-adblock walls** (W5), **pop-up/pop-under ads** (W6), and **annoyance
categories — cookie notices, social widgets, mobile app banners, other promos** (W8). Video pre-roll
already has the YouTube batch (G1–G7) and the tube-site VAST/network rules 110–132; W1/W7 only add
the missing general network hosts and breakage scoping. The tags below are per item; WG-2 can start
with the four IMPLEMENT items immediately.

| ID | Area / missed ad type | Tag | Priority | Proposed change |
| --- | --- | --- | --- | --- |
| W1 | General web ad network coverage (Base filter) + resource types | **IMPLEMENT** | P1 | Add 7 curated domain/path rules (9.2.1) and extend rule 1–132 resource types |
| W2 | Tracker / analytics coverage (Tracking filter) | **IMPLEMENT** | P1 | Add 14 curated tracker rules (9.2.2) |
| W3 | URL tracking-parameter stripping (`$removeparam`) | **IMPLEMENT** | P2 | Add DNR `redirect`/`queryTransform.removeParams` rule(s) (9.2.3) |
| W4 | Cosmetic element hiding on non-YouTube sites | **PRODUCT DECISION** | P2 | Opt-in host access + CSS injection; exact selectors in 9.2.4; conflicts with H1 removal |
| W5 | Scriptlets / anti-adblock / page-world JS on non-YouTube sites | **PRODUCT DECISION** | P2 | Bundled prebuilt bodies + MAIN-world injection; exact examples in 9.2.5 |
| W6 | Pop-up / pop-under blocking (`$popup`) | **OUT OF SCOPE** | P3 | Needs `tabs` + background; DNR cannot express it safely (9.2.6) |
| W7 | Exceptions, `main_frame`/third-party scoping, per-site allowlist | **PRODUCT DECISION** | P1 | Exact static allow rules + scoping change + per-site design (9.2.7); changes the all-block invariant |
| W8 | Annoyance / social / regional / security filter categories | **PRODUCT DECISION** | P3 | Cookie/social/mobile/widget/annoyance categories (9.2.8); regional & malware/phishing OUT OF SCOPE |

Common constants for the proposed DNR rules (AdGuard's converted rules omit `main_frame` for plain
network rules and spell the full 15-type set; SafeBlock should be explicit):

```json
SUBRES = ["sub_frame","stylesheet","script","image","font","object","xmlhttprequest",
          "ping","csp_report","media","websocket","webtransport","webbundle","other"]
SUBRES_NO_IMAGE = ["sub_frame","stylesheet","script","font","object","xmlhttprequest",
                   "ping","csp_report","media","websocket","webtransport","webbundle","other"]
```

Ids below are illustrative (next free id is 137); final ids must be contiguous. The expanded,
JSON-valid copies of every proposed rule are in `.verify/adguard_gap_web.txt` §E. **Update
`tools/check_ad_rules.py` and `.verify/check_resource_types.js` with WG-2:** both currently require
every rule to be `block` at priority 1, and `.verify/check_resource_types.js` pins the old id/shape
hashes and requires `main_frame` on non-YouTube rules; W3/W7 add `redirect`/`allow` actions, and W7
changes `main_frame` scope. `tools/check_store_pack.py:119-120` also asserts `all block actions`.

#### W1 — General web ad network coverage (Base filter) — **IMPLEMENT**, P1

AdGuard Base has 69,401 plain + 10,904 modified network block rules (`base2_2026-12-14.txt`), and its
converted rulesets use all 15 resource types. SafeBlock has 136 hand-picked block rules, missing
several high-traffic ad-serving hosts and blocking only 8 resource types. Exact additions:

```json
{ "id": 137, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||ezojs.com^", "resourceTypes": SUBRES } }
{ "id": 138, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||stickyadstv.com^", "resourceTypes": SUBRES } }
{ "id": 139, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||ads.yahoo.com^", "resourceTypes": SUBRES_NO_IMAGE } }
{ "id": 140, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||adthrive.com^", "domainType": "thirdParty", "resourceTypes": SUBRES } }
{ "id": 141, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||mediavine.com^", "domainType": "thirdParty", "resourceTypes": SUBRES } }
{ "id": 142, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||google.com/pagead/", "resourceTypes": SUBRES } }
{ "id": 143, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||adjust.com^", "domainType": "thirdParty", "resourceTypes": ["script"] } }
```

Source lines: `base2:244` (`||ezojs.com^`), `:127967` (`||stickyadstv.com^`), `:142332`
(`||ads.yahoo.com^$~image`), `:138363` (`||adthrive.com^$third-party`), `:138911`
(`||mediavine.com^$third-party`), `:138240` (`||adjust.com^$script,third-party`), `tracking3:130047`
(`||google.com/pagead/`, also `base2:142586-142590` specific `/pagead/…` paths). AdGuard's converted
rules match these exactly (`ruleset_2`/`ruleset_3`: `||ezojs.com^` and `||stickyadstv.com^` block;
`||adthrive.com^`/`||mediavine.com^` `domainType: thirdParty`; `||adjust.com^` `thirdParty` +
`["script"]`; `||ads.yahoo.com^` `excludedResourceTypes:["image","main_frame"]`). `||googleads.g.doubleclick.net` etc. already fall under SafeBlock's existing `||doubleclick.net^` /
`||googlesyndication.com^` rules; no duplicate needed. **Watch the exception** `@@||google.com/pagead/landing$domain=godaddy.com`
(`base2:69098`): if `||google.com/pagead/` is added, add the W7 allow rule for that pair.

Also extend existing rules 1–132 to the missing resource types: add `stylesheet`, `font`,
`websocket`, `csp_report`, `webtransport`, `webbundle` to all 132 (currently absent on all 136), and
`media` to the 109 general rules that lack it (currently only 23 have `media`; AdGuard's ruleset
resource types are `main_frame` 84,575, `image` 83,664, `script` 82,917, `xmlhttprequest` 81,542,
`sub_frame` 80,513, `stylesheet` 79,704, `media` 79,675, `websocket` 79,554, `font` 79,529,
`csp_report` 79,512, `webtransport` 79,512, `webbundle` 79,512). Keep rules 133–136 (YouTube
endpoints) narrow; do not add `main_frame` to them.

Acceptance: rule file still valid JSON with contiguous ids; `tools/check_ad_rules.py` updated and
green; new sample URLs for each rule blocked, lookalike domains allowed (mirror the `SAMPLES` pattern);
`python3 tools/check_store_pack.py` passes after its rule-count/all-block assertions are updated.

#### W2 — Tracker / analytics coverage (Tracking Protection filter) — **IMPLEMENT**, P1

AdGuard Tracking has 134,989 plain + 4,673 modified network rules and 1,114 `$cookie` rules
(`tracking3_2026-12-14.txt`) versus SafeBlock's 136 domains. SafeBlock already covers
`google-analytics.com`, `connect.facebook.net`, `facebook.com/tr^`, `clarity.ms`, `hotjar.com`,
`fullstory.com`, `mouseflow.com`, `heapanalytics.com`, `amplitude.com`, `segment.io`, `mixpanel.com`,
`analytics.tiktok.com`, `ct.pinterest.com`, `alb.reddit.com`, `sc-static.net`, `ads.linkedin.com`.
Missing high-value hosts, exact rules:

```json
{ "id": 144, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||analytics.google.com^", "domainType": "thirdParty", "resourceTypes": SUBRES } }
{ "id": 145, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||plausible.io^", "domainType": "thirdParty", "resourceTypes": SUBRES } }
{ "id": 146, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||segment.com^", "domainType": "thirdParty", "resourceTypes": SUBRES } }
{ "id": 147, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||heap-api.com^", "resourceTypes": SUBRES } }
{ "id": 148, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||protected-api.branch.io^", "resourceTypes": SUBRES } }
{ "id": 149, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||hotjar.io^", "domainType": "thirdParty", "resourceTypes": SUBRES } }
{ "id": 150, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||analytics.adjust.com^", "resourceTypes": SUBRES } }
{ "id": 151, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||s2s.adjust.com^", "resourceTypes": SUBRES } }
{ "id": 152, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||view.adjust.com^", "resourceTypes": SUBRES } }
{ "id": 153, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||metric-api.newrelic.com^", "resourceTypes": SUBRES } }
{ "id": 154, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||browser-intake-datadoghq.com^", "resourceTypes": SUBRES } }
{ "id": 155, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||mc.yandex.com^", "resourceTypes": SUBRES } }
{ "id": 156, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||mc.yandex.md^", "resourceTypes": SUBRES } }
{ "id": 157, "priority": 1, "action": { "type": "block" },
  "condition": { "urlFilter": "||yandexmetrica.com^", "resourceTypes": SUBRES } }
```

Source lines: `tracking3:1100`, `:1647`, `:4284`, `:905`, `:929`, `:1737`, `:1239`, `:1423`,
`:1424`, `:1223`, `:2034`, `:2722`, `:2723`, `:1183`; AdGuard's converted ruleset_3 matches these
with `domainType: thirdParty` for the root-domain rules and plain block for the dedicated tracker
hosts (`ruleset_3` examples in evidence). Also present but not repeated above:
`||insights-collector.newrelic.com^` (`:1806`), `||datadoghq-browser-agent.com^$third-party`
(`:2519`), `||plausible.io/js/p.js` / `||plausible.io/api/event` (`:128830-128831`).

**Cookie tracking is a separate sub-gap:** the Tracking filter has 1,114 `$cookie` lines (e.g.
`||google.$cookie=ANID`, `:136431-136433`). Static DNR block/allow rules cannot delete cookies;
expressing that would need `modifyHeaders` (not all browsers/versions, and no `Set-Cookie` on
request), a content script, or background `cookies` permission. Marked **OUT OF SCOPE** for this
DNR-only batch; do not silently drop it from the product backlog.

#### W3 — URL tracking-parameter stripping (`$removeparam` / URL Tracking filter) — **IMPLEMENT**, P2

AdGuard ships a dedicated URL Tracking filter (`filter_17_2026-12-14.txt`): 2,776 active lines carry
`removeparam` (2,676 non-exception rules + 100 `@@` exceptions); of the rules, 2,204 are
`||domain^`-scoped, 395 are leading bare `$removeparam`, 22 use `$denyallow=…,removeparam=…`, and 55
use other path/query forms. SafeBlock has zero. The exact high-value, exception-free literal params
(`filter_17:181,186,196,205,238,285,304,305,322,324,325,388,390,391,393,394,395,396,449,457`) map to
one DNR redirect rule:

```json
{ "id": 158, "priority": 1,
  "action": { "type": "redirect", "redirect": { "transform": { "queryTransform": {
    "removeParams": ["dclid","ttclid","twclid","yclid","mc_cid","mc_eid","msclkid",
      "vero_conv","vero_id","googsrc","gad_campaignid","gad_source","gbraid","wbraid",
      "gclsrc","gclid","_gl","sscid","oly_anon_id","fbclid"] } } } },
  "condition": { "urlFilter": "*",
    "resourceTypes": ["main_frame","sub_frame","xmlhttprequest","other"] } }
```

The `utm_*` params need AdGuard's MV3 exclusion lists (`filter_17:498-503`), because removing
`utm_source`/`utm_campaign` breaks login/Google flows without `$denyallow`. The union of those
`$denyallow` domains is 224 (mostly `google.*`; exact sorted list in `.verify/adguard_gap_web.txt`
after §E). If WG-2 adds a second rule, copy that exact array into `excludedRequestDomains`:

```json
{ "id": 159, "priority": 1,
  "action": { "type": "redirect", "redirect": { "transform": { "queryTransform": {
    "removeParams": ["utm_source","utm_medium","utm_campaign","utm_term","utm_content","utm_referrer"] } } } },
  "condition": { "urlFilter": "*",
    "resourceTypes": ["main_frame","sub_frame","xmlhttprequest","other"],
    "excludedRequestDomains": ["… exact 224-domain array from .verify/adguard_gap_web.txt …"] } }
```

`filter_17` also has regex-valued params (`/^cm_mmc/` `:202`, `/^__s=…/` `:302`) and 100 `@@`
exceptions (`:3928-4061`); regex `removeParams` syntax and DNR static `redirect`+`transform` support
were **not browser-tested** and must be before shipping. DNR `redirect` action is outside SafeBlock's
current all-block checker/store assertions, so update `tools/check_ad_rules.py`,
`tools/check_store_pack.py` and the store copy ("rules block…" wording). Note `redirect` rule priority
is 1 (not higher than block rules) so a URL that also matches a block rule is not accidentally
redirected/allowed; verify DNR precedence in Chrome and Firefox.

Acceptance: DNR accepts the rule in both engines; navigating to
`https://example.com/?utm_source=x&id=1` lands on `https://example.com/?id=1`; a protected Google
query URL keeps `utm_*`; no redirect loop; no redirect on blocked tracker requests; checker scripts
updated and green.

#### W4 — Cosmetic element hiding on non-YouTube sites — **PRODUCT DECISION**, P2

AdGuard hides display/native/sponsored ads, in-page promos and cookie/annoyance overlays with CSS
compiled from filter lists and injected per frame via `chrome.scripting.insertCSS`
(`pages/background.js:181864-181869`, `:182435-182439`). Fresh counts: Base 47,520 cosmetic + 2,576
extended-CSS rules; Tracking 273 + 47; Social 14,417 + 1,159; Cookie 13,108 + 312; Popups 15,684 +
1,027. Exact selector examples in Base:

```css
ins.adsbygoogle[data-ad-slot]      /* base2:38464 */
#ad-top-right-container             /* base2:38164 */
#advertisementTop                   /* base2:38324 */
#ad_google                          /* base2:38639 */
.ad-container > button.close-ad     /* base2:26033 */
```

SafeBlock cannot apply these outside YouTube: the only content script matches
`*://*.youtube.com/*` (`manifest.json:24-46`), `content/youtube.js:39-70` is the only selector set,
and `SECURITY_REVIEW.md` H1 (lines 63-90) records `<all_urls>` host access as a High release gate;
`tools/check_store_pack.py:89-96` and `.verify/check_scope.js:64-74` explicitly forbid host
permissions and non-YouTube content scripts. **Product decision required** before implementation:
either add `optional_host_permissions` + `scripting.registerContentScripts` only after explicit user
opt-in (the H1 remediation direction), or add a fixed per-site allowlist of hosts; both change the
store permission/listing and security review. Also avoid plain CSS `:has()` for the 2,576 extended
rules: `manifest.json` keeps Firefox `strict_min_version: 113.0`, and `:has()` shipped in Firefox
121 (`content/youtube.js:341-346` records the same constraint for the YouTube tile pass).

#### W5 — Scriptlets / anti-adblock / page-world JS on non-YouTube sites — **PRODUCT DECISION**, P2

AdGuard's anti-adblock and page-world fixes are prebuilt JS bodies bundled in the package (no remote
code): `filters/local_script_rules.json` has 496 bodies and 1,171 unique permitted domains (comment at
`:2` explains AMO review), and the filters contain 5,341 Base `#%#` rules + 522 Tracking + 2,853
Cookie + 1,433 Popups. AdGuard executes them in MAIN world via
`chrome.scripting.executeScript({ world: 'MAIN' })` (`pages/background.js:181937-181943`). Exact
examples from the Base filter:

```text
reporterpb.com.br#%#//scriptlet('set-constant', 'showModal', 'noopFunc')                     /* base2:15053 */
305sports.net,...,filecr.com#%#//scriptlet("abort-on-property-read", "mdp_deblocker")       /* base2:15057 */
toptenz.net,...,protrumpnews.com#%#//scriptlet("json-prune", "*", "ad_to_link")             /* base2:15297 */
31mag.nl,...,lewdsenpai.com#%#//scriptlet("set-constant", "adsbygoogle.length", "undefined") /* base2:15552 */
```

Cookie-consent scriptlets (e.g. `filter_18:2398` trusted-click-element on `qc-cmp2-summary-buttons`,
`:2443` Didomi `#didomi-notice-learn-more-button`; `:20566` `set-constant IsraTripConsent emptyObj`)
are the same mechanism. SafeBlock's only page-world file is YouTube `/watch` player-response pruning
(`content/page-world.js:54-61`, `:220-226`, `:246-267`); there is no generic scriptlet runner.
Implementing on other sites needs a MAIN-world content script and host access — the same H1
permission decision as W4, plus a bundled-body allowlist and no-remote-code review. **PRODUCT
DECISION**; if approved, start with a small fixed site list and bundled bodies (exact rules above),
not a remote scriptlet engine.

#### W6 — Pop-up / pop-under blocking (`$popup`) — **OUT OF SCOPE**, P3

AdGuard Base has 2,871 `$popup` modifier occurrences (e.g. `||runative-syndicate.com^$popup`
`base2:56`, `||supersedeaccolade.com^$popup` `base2:262`, `||doubleclick.net^$popup` `base2:140172`;
Popups filter adds 1 more). AdGuard does not express this as a DNR `block` of the popup URL alone: in
MV3 it observes `webRequest.onBeforeRequest` and closes the popup tab with
`browser.tabs.remove(data.tabId)` (`pages/background.js:185821-185874`, `closeTab` at `:185856`).
SafeBlock has no `tabs` permission and no background (`manifest.json:6-9`), and a DNR `main_frame`
block cannot distinguish a pop-up from a user navigation — it would show an error page instead of
closing a new tab. **OUT OF SCOPE** under the current permission model; if the product accepts
`tabs` + a background service worker, it becomes a new ticket and a product decision.

#### W7 — Exceptions, `main_frame`/third-party scoping, and per-site allowlist — **PRODUCT DECISION**, P1

AdGuard's rulesets carry 13,016 allow + 186 allowAllRequests rules and use `domainType` (14,811),
`initiatorDomains` (13,833), `excludedInitiatorDomains` (846) and `excludedRequestDomains` (589) to
avoid breaking sites. Examples of static exceptions SafeBlock would need once W1/W2 or its broad
domain rules apply:

```json
{ "id": 160, "priority": 2, "action": { "type": "allow" },
  "condition": { "urlFilter": "||googletagmanager.com/gtag/js",
    "initiatorDomains": ["decrypt.day"], "resourceTypes": ["script","xmlhttprequest"] } }
{ "id": 161, "priority": 2, "action": { "type": "allow" },
  "condition": { "urlFilter": "||google.com/pagead/landing",
    "initiatorDomains": ["godaddy.com"],
    "resourceTypes": ["sub_frame","script","image","xmlhttprequest","ping","other"] } }
{ "id": 162, "priority": 2, "action": { "type": "allow" },
  "condition": { "urlFilter": "||securepubads.g.doubleclick.net/tag/js/gpt.js",
    "initiatorDomains": ["crazygames.com","shellshock.io","minijuegos.com"],
    "resourceTypes": ["script","xmlhttprequest"] } }
```

Source exceptions: `base2:18027`, `:69098`, `:18318`; AdGuard's converted ruleset_2 has the same
shape (`allow` + `initiatorDomains` + high priority, e.g. priority 100201). SafeBlock's current rules
are unscoped and block whole domains — 132/136 include `main_frame` and 0 have `domainType` or an
initiator list — while AdGuard's converted plain network rules omit `main_frame` (74,090 of 77,211
ruleset_2 rules have no `resourceTypes`; `||ezojs.com^` and `||stickyadstv.com^` are condition-only
blocks; `||ads.yahoo.com^` excludes `["image","main_frame"]`). Removing `main_frame` from rules
1–132 (or restricting to third-party/subresource scope) would stop SafeBlock from replacing direct
navigation to an ad/tracker host with an error page; it requires changing
`tools/check_ad_rules.py`/`.verify/check_resource_types.js` expectations.

A **per-site allowlist** (user clicks "allow on this site") is a second, larger decision: SafeBlock
currently has only two booleans (`lib/settings.js:9-12`) and no UI for it (`popup/popup.html:12-19`).
If approved, a dynamic DNR rule from the popup/options page would be, e.g.:

```json
{ "id": 1, "priority": 3, "action": { "type": "allowAllRequests" },
  "condition": { "requestDomains": ["example.com"], "resourceTypes": ["main_frame"] } }
```

(with a new persistent storage key, UI, tests and privacy/store copy). **PRODUCT DECISION** because it
changes the all-block ruleset invariant, `tools/check_store_pack.py`, and user-facing settings; the
three static exceptions above can land immediately once the decision is made.

#### W8 — Annoyance / social / regional / security filter categories — **PRODUCT DECISION**, P3

AdGuard ships optional filter rulesets for categories SafeBlock does not have at all (all disabled by
default except Base; filter metadata in `filters/filters_i18n.json`):

| Category / filter | Active lines | Cosmetic + extended CSS | JS rules | Network | Exact examples |
| --- | --- | --- | --- | --- | --- |
| Social widgets (filter 4) | 16,747 | 14,417 + 1,159 | 59 | 961 | `##a[href^="https://twitter.com/share"]` (`filter_4:15034`), `##.sharedaddy` (`:14997`), `##a[title="Share on LinkedIn"]` (`:14987`) |
| Cookie Notices (filter 18) | 22,543 | 13,108 + 312 | 2,853 | 4,688 | `##.accept-cookie-outer` (`filter_18:30`), `##.cookie-consent-holder` (`:48`), `##.ck-banner` (`:55`), `||consentpro.com^$third-party` (`:1764`) |
| Mobile App Banners (filter 20) | 4,386 | 3,391 + 232 | 247 | 509 | `##.appBanner:not(body)` (`filter_20:28`), `##.smartbanner--ios` (`:31`) |
| Other Annoyances (filter 21) | 8,778 | 6,036 + 471 | 1,086 | 1,180 | `##.cta-welcome-bundle` (`filter_21:7982`) |
| Widgets (filter 22) | 2,783 | 1,737 + 140 | 13 | 858 | `##.plugin-rss` (`filter_22:67`), `##div[id^="blz_rss_"]` (`:69`) |
| Popups (filter 19) | 23,137 | 15,684 + 1,027 | 1,433 | 4,346 | see W6; 1,433 JS + 15k CSS overlap |
| Regional filters (groups 7, 20 lists) | — | — | — | — | e.g. AdGuard German/Japanese/Dutch/etc. |
| Security/malware/phishing (groups 5, filters 208/255/256/257/259) | — | — | — | — | rulesets 208 (24,577 rules), 255 (40,121), 259 (12,779) |

The network-only subset of Cookie/Popups/etc. (`||consentpro.com^$third-party` -> DNR block with
`domainType: "thirdParty"`, `SUBRES`) is reachable with the W1 mechanism; the cosmetic and scriptlet
parts need W4/W5's host-access decision. **PRODUCT DECISION** for annoyance/social categories and any
new settings toggle (each is a new product feature, not an ad-network gap); regional-language lists
and Security/malware/phishing blocklists are **OUT OF SCOPE** for this ad-blocker scope (different
product surface and list maintenance).

### 9.3 WG-2 handoff — prioritized concrete item list

1. **W1 (IMPLEMENT, P1):** add the 7 curated Base rules in 9.2.1; extend existing rules 1–132 with
   the missing resource types (`stylesheet`, `font`, `websocket`, `csp_report`, `webtransport`,
   `webbundle`, and `media` where missing). Update `tools/check_ad_rules.py` (`SAMPLES` + any shape
   assertions) and `.verify/check_resource_types.js`; run both plus `tools/check_store_pack.py`.
2. **W2 (IMPLEMENT, P1):** add the 14 curated tracker rules in 9.2.2. Keep `$cookie` deletion as a
   documented out-of-scope sub-item, not a silent omission.
3. **W3 (IMPLEMENT, P2):** add the exact `queryTransform.removeParams` rule for the 20 literal
   params; decide whether to add the `utm_*` rule with the 224-domain `excludedRequestDomains` list
   from evidence. Update all-block checkers/store copy; browser-verify DNR redirect support in
   Chrome and Firefox 113 before shipping.
4. **W7 (PRODUCT DECISION, P1):** decide on (a) the three static allow exceptions and
   `main_frame`/third-party scoping for existing rules, and (b) per-site allowlist UI/storage. The
   exact static rules are ready in 9.2.7.
5. **W4/W5 (PRODUCT DECISION, P2):** decide whether SafeBlock stays YouTube-only (then these are
   rejected, not half-built) or adopts opt-in `optional_host_permissions` + `scripting` for CSS and
   bundled scriptlet bodies. Exact selectors/scriptlet rules and H1 conflict are in 9.2.4/9.2.5.
6. **W6 (OUT OF SCOPE unless product accepts `tabs` + background):** popup closing (9.2.6).
7. **W8 (PRODUCT DECISION, P3; regional/security OUT OF SCOPE):** annoyance/social/mobile/widget
   filters (9.2.8); exact selectors and network examples are listed.
8. **Cross-cutting maintenance (PRODUCT DECISION):** AdGuard scales its 370k rules with 54 rulesets
   and a background filter-list updater (`pages/background.js:207924`; prebuilt script bodies in
   `filters/local_script_rules.json`). SafeBlock has no background and no remote list fetch; full-list
   ingestion/update is a separate architecture/security/store decision. WG-2 can land the curated
   static rules above without it; do not copy 370k rules into `ads_trackers.json` by hand.

### 9.4 Unverified claims and gaps (do not treat as proven)

- No browser run of AdGuard 5.6.3.12: everything in §9 is static package/filter text; no live
  ad-blocking efficacy, popup closing, cosmetic injection or scriptlet execution was observed.
- Package/filter drift: fresh capture is 5.6.3.12 / Base 2.5.11.62, not the 5.6.2.9 / 2.5.8.27 in
  §1–§8; old line numbers were not re-derived against the new files.
- DNR default `resourceTypes` semantics when omitted (AdGuard's converted rules) was not verified in
  Chrome/Firefox; the proposed rules specify `resourceTypes` explicitly.
- DNR `redirect` + `transform.queryTransform.removeParams` support in static rulesets on Chrome and
  Firefox 113 MV3, and DNR rule precedence against `block` at equal priority, were not browser-tested.
- `filter_17` regex `$removeparam` rules and the full `denyallow` exception handling were not
  converted; only literal params and the 224-domain union were derived.
- Selectors were not validated against live non-YouTube DOM; `:has()`/extended-CSS behavior on
  Firefox 113–120 is unverified/unsupported as noted in G2.
- The literal WG-1 ticket text (8 areas + acceptance criteria) was unavailable; §9's eight-area
  grouping is an assumption. If it differs, the evidence and exact rules in
  `.verify/adguard_gap_web.txt` still map cleanly to the AdGuard filter groups.
