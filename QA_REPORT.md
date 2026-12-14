# SafeBlock — QA verification report

Ticket: `tkt_ed9f3ee5-cb5e-4d7e-87d9-7fb793d908ed` (QA verification of the extension)
Developer: QA Engineer · Date: 2026-11-21 · Environment: Linux, Node v22.23.5, Python 3.12.3
Scope: **static verification only** — no browser is available in this environment. Everything below was
executed from the workspace root `/home/agentroost/safeblock`.

**Overall verdict: PASS WITH ISSUES** (0 blockers, 1 medium, 2 low defects; all acceptance criteria met)
**Production code changed by QA: none.** No trivial fixes were applied — every finding is filed as a defect.

---

## 1. Check results

| # | Check | Result | Evidence |
|---|-------|--------|----------|
| 1 | Tree inventory; every manifest-referenced path exists | **PASS** | inventory script, see §2.1 |
| 2 | All JSON files parse | **PASS** | `python3 -m json.tool` ×3, all exit 0 |
| 3 | DNR ruleset integrity (ids, actions, conditions, priorities) | **PASS with 1 finding** | integrity script, see §2.3 |
| 4 | `node --check` on every JS file | **PASS** | 7/7 exit 0 |
| 5 | Cross-browser API usage / manifest keys / script load order | **PASS** (see O4 for unverifiable runtime items) | see §2.5 |
| 6 | Privacy & resource checks (console, eval, remote URLs, timers, storage) | **PASS** | see §2.6 |
| 7 | Settings defaults, persistence, `updateEnabledRulesets` wiring | **PASS** (behavioural harness, 25 assertions, 0 failures) | see §2.7 |
| 8 | Report written with PASS/FAIL table + defect list | **PASS** | this file |

Acceptance criteria of the ticket:

1. Report lists each check with pass/fail — **met** (§1).
2. All `.json` files parse — **met** (§2.2).
3. Default ruleset states: `ads_trackers` `enabled: true`, `adult_filter` `enabled: false` — **met** (§2.2, §2.3).
4. `grep` for `console.*` and filesystem/log-writing APIs returns no matches — **met** (§2.6).
5. `manifest.json` `content_scripts` / `rule_resources` match expected files and matches — **met**, with one
   extra content-script entry beyond the brief (observation O1).
6. Report explicitly states issues found — **met** (§3).

---

## 2. Commands and results

### 2.1 Inventory and manifest reference resolution

Inventory (`find . -path ./.git -prune -o -type f -print` — 18 shipped files: 17 extension files plus `README.md`; 19 with this report. 192 KB of extension code, 208 KB with README, 228 KB with both docs):

```
manifest.json
lib/compat.js  lib/settings.js  lib/rules.js
content/youtube.js  content/adult.js
popup/popup.html  popup/popup.js  popup/popup.css
options/options.html  options/options.js  options/options.css
rules/ads_trackers.json  rules/adult_filter.json
icons/icon16.png  icons/icon48.png  icons/icon128.png
README.md          (added after the checks below; docs only, see §6)
QA_REPORT.md       (this report)
```

Reference resolution script (`python3`, walks `icons`, `action.default_popup`, `options_ui.page`,
`declarative_net_request.rule_resources[].path`, `content_scripts[].js`, plus every `src`/`href` in both
HTML pages): **13/13 manifest references OK, 10/10 HTML references OK, no MISS lines.**

Icons decode as valid RGBA PNGs at the declared sizes (16×16, 48×48, 128×128; each a single flat colour `#1b5e20`).

### 2.2 JSON parsing

```
$ python3 -m json.tool manifest.json > /dev/null            # exit 0
$ python3 -m json.tool rules/ads_trackers.json > /dev/null  # exit 0
$ python3 -m json.tool rules/adult_filter.json > /dev/null  # exit 0
```

Manifest `declarative_net_request.rule_resources` decoded:

```
ads_trackers : enabled=True   path=rules/ads_trackers.json
adult_filter : enabled=False  path=rules/adult_filter.json
```

### 2.3 DNR ruleset integrity

| Property | ads_trackers | adult_filter |
|---|---|---|
| top-level keys | `["rules"]` | `["rules"]` |
| rule count | 109 | 181 |
| id range / uniqueness | 1–109, 109 unique, no duplicates | 1000–1180, 181 unique, no duplicates |
| cross-file id collisions | **none** (1–109 vs 1000–1180) | — |
| action types | `block` ×109 | `block` ×181 |
| rules with `condition` | 109/109 | 181/181 |
| rules with `resourceTypes` | 109/109 | 181/181 |
| priorities | 1 (all) — as specified | 2 (all) — as specified |
| duplicate `urlFilter` in file | none | none |
| duplicate `urlFilter` across files | none | none |
| malformed filter shape | **1** (`||facebook.com/tr`, see D2) | none |

All ids are positive integers, all action types are valid DNR action types, no unknown condition keys,
no invalid `resourceTypes` values. Counts are far below the Chrome static-rule limit (30 000/ruleset).

### 2.4 JavaScript syntax

```
$ for f in lib/*.js content/*.js popup/*.js options/*.js; do node --check "$f"; done
OK  lib/compat.js      OK  content/adult.js    OK  popup/popup.js
OK  lib/rules.js       OK  content/youtube.js  OK  options/options.js
OK  lib/settings.js
```

### 2.5 Cross-browser and manifest surface

* No `background`, `service_worker`, `background.service_worker`, or `background.scripts` key.
  The only grep hit for "background" is a prose comment at `lib/rules.js:14`.
* `browser_specific_settings.gecko.id = "safeblock@example.com"` — present.
* `permissions` is exactly `["declarativeNetRequest","storage"]`; no `host_permissions`,
  no `optional_permissions`, no `web_accessible_resources`.
* No `chrome.*` API calls in shipped code except the guarded alias in `lib/compat.js:13,17`
  (`if (typeof chrome === "undefined") return; window.browser = chrome;`). No `chrome.tabs`,
  `chrome.scripting`, `chrome.webRequest`, `chrome.offscreen`, `chrome.alarms`.
* Page script order verified: `popup/popup.html:21-24` and `options/options.html:26-29` both load
  `lib/compat.js` → `lib/settings.js` → `lib/rules.js` → page script. Content scripts list
  `lib/compat.js`, `lib/settings.js` before their entry script.
* No inline `<script>` blocks and no inline event handlers in either HTML page (MV3 CSP safe).
* `compat.js` behaviour exercised in a sandbox (harness E): Firefox path leaves an existing `browser`
  intact; Chrome path sets `window.browser === chrome`; missing-both path does not throw.

### 2.6 Privacy and resource checks

```
$ grep -rn "console\." . --include='*.js' --include='*.html' --include='*.json' --include='*.css'   # exit 1, no matches
$ grep -rn "setInterval" . --include='*.js'                                                        # exit 1, no matches
$ grep -rn "requestAnimationFrame" . --include='*.js'                                              # exit 1, no matches
$ grep -rnE "\beval\s*\(|new Function|importScripts|innerHTML|document\.write" . --include='*.js' --include='*.html'  # exit 1
$ grep -rniE "downloads|FileWriter|showSaveFilePicker|indexedDB|filesystem|localStorage|sessionStorage|document.cookie|sendBeacon" . --include='*.js' --include='*.html'  # exit 1
$ grep -rnE "https?://" . --include='*.js' --include='*.html' --include='*.css'                     # exit 1, no matches
$ grep -nE "\"(background|service_worker|host_permissions|optional_permissions|web_accessible_resources)\"" manifest.json  # exit 1
$ grep -rnE "setInterval|setTimeout|requestAnimationFrame" . --include='*.js'                       # 1 hit: content/youtube.js:189 (see below)
```

* Only timer in the tree: `content/youtube.js:189` `setTimeout(..., DEBOUNCE_MS)` with
  `DEBOUNCE_MS = 250` — a mutation-driven debounce, not a polling interval; the script disconnects its
  observer and clears the timer when `adBlocking` is off (`stop()`, `content/youtube.js:236-249`).
  No `setInterval` anywhere, so the "no interval below 1000 ms" rule holds vacuously.
* Storage: only `browser.storage.local` in `lib/settings.js:9,15`, keys `adBlocking` and `adultFilter`;
  `content/youtube.js:279-292` only *reads* change events. No `storage.sync`, no unrelated keys, no disk I/O.
* No remote code, no remote script URLs, no telemetry endpoints in shipped code.

### 2.7 Settings behaviour (executable harness)

The real `lib/compat.js`, `lib/settings.js`, `lib/rules.js`, `popup/popup.js` and `options/options.js` were
run in a Node `vm` sandbox whose context mimics a shared classic-script global scope, with stubbed
`browser.storage.local` and `browser.declarativeNetRequest.updateEnabledRulesets` recording every call.
Harness: `/tmp/safeblock_qa/harness.js` (temporary artifact outside the workspace; not part of the shipped tree).

```
$ node /tmp/safeblock_qa/harness.js
=== A. popup page: load + both toggles ===
PASS  popup load: adBlocking checkbox checked (default true)
PASS  popup load: adultFilter checkbox unchecked (default false)
PASS  popup load: enables ads_trackers only
PASS  popup load: no settings write
PASS  adult ON: confirm() shown
PASS  adult ON: persisted {adBlocking:true,adultFilter:true}
PASS  adult ON: updateEnabledRulesets enable=[ads_trackers,adult_filter] disable=[]
PASS  adult OFF: persisted {adBlocking:true,adultFilter:false}
PASS  adult OFF: updateEnabledRulesets enable=[ads_trackers] disable=[adult_filter]
PASS  adBlocking OFF: persisted {adBlocking:false,adultFilter:false}
PASS  adBlocking OFF: updateEnabledRulesets enable=[] disable=[ads_trackers,adult_filter]
=== B. popup: adult-filter confirmation cancelled ===
PASS  cancel: checkbox reverted to unchecked
PASS  cancel: nothing persisted
PASS  cancel: no ruleset update
=== C. options page: load ===
PASS  options load: toggles match defaults
PASS  options load: enables ads_trackers only
=== D. persisted settings applied on reload ===
PASS  reload: checkboxes reflect stored settings
PASS  reload: rulesets match stored settings
=== E. compat shim ===
PASS  compat: Firefox path leaves browser global intact
PASS  compat: Chrome path sets window.browser === chrome
PASS  compat: neither chrome nor browser does not throw
=== F. rules.js failure paths ===
PASS  applyRuleState -> true on success
PASS  applyRuleState -> false (no throw) when API missing
PASS  applyRuleState -> false (no throw) when API throws
PASS  applyRuleState -> false (no throw) when API rejects
=== G. shared globals: lib/settings.js evaluated twice ===
NOTE  second evaluation throws -> SyntaxError: Identifier 'DEFAULT_SETTINGS' has already been declared
INFO  getSettings still defined after duplicate: function
RESULT failures=0
```

Defaults verified: `adBlocking: true` (`lib/settings.js:4`, ruleset ships `enabled: true`),
`adultFilter: false` (`lib/settings.js:5`, ruleset ships `enabled: false`). Both UI toggles persist through
`setSettings()` and then call `applyRuleState()` → `updateEnabledRulesets()` with mutually exclusive
enable/disable id lists. Negative path (API missing/throwing/rejecting, confirm cancelled) never throws.

`updateEnabledRulesets` arguments recorded by the harness, in order:

```
load                -> enable: ["ads_trackers"]                 disable: ["adult_filter"]
adult ON            -> enable: ["ads_trackers","adult_filter"]  disable: []
adult OFF           -> enable: ["ads_trackers"]                 disable: ["adult_filter"]
adBlocking OFF      -> enable: []                               disable: ["ads_trackers","adult_filter"]
reload (stored false/true) -> enable: ["adult_filter"]          disable: ["ads_trackers"]
```

---

## 3. Defects

### D1 — Medium — `lib/settings.js` is injected twice on YouTube, throwing a `SyntaxError` in every page console

* **Files:** `manifest.json:24-48` (two `content_scripts` entries), `lib/settings.js:3`, `lib/compat.js`, `content/youtube.js`, `content/adult.js`
* **Reproduction:** the YouTube entry (`*://*.youtube.com/*`, `*://m.youtube.com/*`) and the adult-filter
  entry (`<all_urls>`) both list `lib/compat.js` and `lib/settings.js`. On any YouTube page both entries
  match, so both files are evaluated in the same extension isolated world.
  Node emulation of that shared scope (harness G above) reproduces:
  `SyntaxError: Identifier 'DEFAULT_SETTINGS' has already been declared`.
* **Expected:** shared libraries are evaluated once per frame; no uncaught errors on page load.
* **Actual:** an uncaught `SyntaxError` per YouTube page load. Functionality survives only because
  `getSettings` from the first evaluation remains in the global scope; if injection order changed or the
  first script were skipped, `content/adult.js` would silently no-op.
* **Suggested fix (smallest):** merge the two entries where possible, or make the shared files
  re-entrant — e.g. wrap `lib/settings.js` in an IIFE that assigns `self.getSettings` / `self.setSettings`
  only when undefined (same for `lib/compat.js`), or use a `var`-based guard instead of top-level `const`.
  Re-check with `node --check` plus a browser smoke test on `www.youtube.com`.

### D2 — Low — over-broad DNR filter `||facebook.com/tr` blocks unrelated Facebook paths

* **File:** `rules/ads_trackers.json:1846` (rule id 109)
* **Reproduction:** `python3` integrity script; this is the only one of 290 filters that does not have the
  `||domain^` shape.
* **Expected:** `"urlFilter": "||facebook.com/tr^"` — anchor the pixel endpoint at a separator so only
  `facebook.com/tr?...` matches.
* **Actual:** `||facebook.com/tr` matches any URL containing that substring, e.g.
  `https://www.facebook.com/travel`, `/trending`, `/transparency`, `/tr…`. The rule applies to
  `main_frame`, `sub_frame`, `script`, `image`, `xmlhttprequest`, so those pages/requests are blocked
  outright for every user with ad blocking on (default).
* **Acceptance:** `||facebook.com/tr^` present, all 109 filters match `^\|\|[^ ]+\^$`, JSON parses,
  rule id 109 unchanged.

### D3 — Low — no Firefox `strict_min_version`; Firefox 109–112 installs but can never block

* **File:** `manifest.json:60-64`
* **Expected:** `"browser_specific_settings": { "gecko": { "id": "safeblock@example.com", "strict_min_version": "113.0" } }`
  (113 is the first Firefox release with static `declarativeNetRequest` rulesets and
  `updateEnabledRulesets`).
* **Actual:** the extension declares MV3 Firefox support with no minimum version. On Firefox releases that
  support MV3 but not DNR (~109–112) it would install successfully and silently block nothing, with the
  popup toggles appearing to work (`applyRuleState` correctly returns `false` and stays quiet).
* **Acceptance:** `strict_min_version` present; manifest still parses; Chrome still loads (unknown
  `browser_specific_settings` key is ignored — see O3).

---

## 4. Observations and residual risks (not defects)

* **O1 — extra content script beyond the brief.** `manifest.json:37-47` registers
  `content/adult.js` on `<all_urls>` (top frame only, `document_idle`), which is not in this ticket's
  expected-contents list. It is written correctly for an opt-in feature (single async settings read, early
  return before any DOM work when `adultFilter !== true`, no listeners/polling), but it does mean one
  storage read per top-level page load for every user, and it is the trigger for D1. Worth a product
  confirmation that the DOM-level guard is intended given that blocking is already done by the DNR ruleset.
  The parallel security review reached the same conclusion and filed it as `tkt_2dd3aad3` (High, remove the
  `<all_urls>` content script); see §5 for how that ticket and D1 interact.
* **O2 — unhandled storage write.** `popup/popup.js:23` and `options/options.js:23` call `setSettings()`
  without awaiting or handling rejection. A failed write (quota/IO) would surface as an unhandled promise
  rejection in the extension console and the UI would show a state that was not persisted. Low risk, no
  logging — noted only.
* **O3 — Chrome cosmetic warning.** Chrome logs `Unrecognized manifest key 'browser_specific_settings'`
  and still loads the extension. Expected for a cross-browser build; no action needed.
* **O4 — not verifiable without a browser.** None of the following could be exercised statically and must
  be covered by the manual smoke test before release: actual DNR enforcement on both engines
  (in particular whether Firefox needs host permissions for the `main_frame` resource type used by all 290
  rules — the manifest declares no `host_permissions` by design); `chrome.storage` promise support on the
  oldest supported Chrome; MV3 popup/options rendering in both browsers; the YouTube selectors
  (`.ytp-ad-skip-button*`, `.ad-interrupting video`, …) against the current YouTube DOM; and whether Firefox
  injects both content-script entries into the same isolated world exactly as emulated in D1.
* **O5 — icon artwork** is a valid but flat single-colour PNG set; acceptable as a placeholder, but the
  Release/Store submission may want real artwork.

---

## 5. Recommended follow-up

Filed and assigned to the Developer:

* `tkt_6d3b1c06-6701-407b-9d3e-bee582f4c280` — D1 (Medium), duplicate content-script lib injection.
* `tkt_41e32719-14bd-4556-ba35-eb98b3ac8df2` — D2 + D3 (Low), facebook filter + `strict_min_version`.

Interaction with the security-review tickets filed in parallel (`tkt_e015c4c3`):

* `tkt_2dd3aad3` (High, remove the `<all_urls>` content script = O1) **also removes the trigger for D1**.
  If that ticket is implemented by dropping the second `content_scripts` entry, D1 is fixed by the same
  change and only needs a re-verification of `lib/settings.js` being injected once. If instead the entry
  survives in any form, D1 still needs the re-entrancy fix.
* `tkt_ebe084c1` (Low, add `ping`/`object`/`other` to `resourceTypes`) edits both rulesets after this
  verification. Any such edit must re-run §2.2 and §2.3 (JSON parse, unique ids, `||domain^` shape,
  priorities 1/2) — the tighter filter-shape rule in D2 applies to new rules too.

O1 needs a product decision from the Project Manager (keep `content/adult.js` on `<all_urls>` or drop it),
and O4 must be executed as a browser smoke test by whoever can run Chrome and Firefox before packaging
(see `tkt_900cdd95`, Release Engineer).

---

## 6. Post-verification tree changes (checked, no re-verification needed)

While this report was being written, `README.md` was added by the Technical Writer (the extension files
themselves are unchanged — see the hash list recorded in §6.1). README claims were spot-checked against this
verification and agree with it: 109/181 rule counts and priorities, `permissions` = `declarativeNetRequest`
+ `storage`, "no `host_permissions`", "only timer is the 250 ms debounce", the `||domain^` filter
convention (which is exactly D2), no `strict_min_version` + "Firefox 113 or newer" (D3), and a "YouTube
console error" section that describes D1. README links to this report and lists D1–D3 under Known issues.
The new file is documentation only: it is not referenced by `manifest.json` and does not change any result
above.

### 6.1 Verification snapshot (md5 of the shipped files at verification time)

```
7fad8ca382e7cb96f3dba369a376a217  manifest.json
b32cdf92f0e12d7fbc709f58e3b60e63  rules/ads_trackers.json
3b7f7ba16bc01d289dc4d0f8fe7bb3a9  rules/adult_filter.json
11d10eb66aa6e28f1f2239ec41cba0f6  lib/compat.js
e90eca18ad85901e37bb4a67c6597879  lib/rules.js
2b1908ca61e1e8ac013b40b397cdce5d  lib/settings.js
2581c995f99259924aa5f0a058fd10b5  content/adult.js
d5f88f2f2b7cd59a8efa48154e421801  content/youtube.js
c3b68963c608ed759b70ddcad4602d0a  popup/popup.js      (identical to options/options.js)
```

---

## Addendum — 2026-11-22 — YouTube in-feed / promoted ad hiding

Ticket: `tkt_4de71cff-dc17-42fe-9f3d-b824bf518eed` (QA verification of YouTube in-feed ad hiding)
Change under test: `tkt_a1ad0cf9-9ae8-4fbd-ab07-cb7938d5da34` (Developer, completed)
Environment: Linux, Node v22.23.5, Python 3.12.3, workspace `/home/agentroost/safeblock`
Method: static diff review + independent stub-DOM execution of the real content-script chain in Node
`vm`. **No browser is available**, so nothing below is a live-YouTube result.

**Verdict: PASS for the source change; DO NOT SHIP the current packaged artifacts.**
One release-artifact defect (stale zip + stale git bundle, DEF-1/DEF-2) must be fixed by
`tkt_521ecd3b-e70a-44fc-8abe-0e1e0d8b5477` before the packaged deliverable is shipped. No source-code
defect was found in `content/youtube.js`.

### 1. PASS/FAIL table

| # | Check (from the ticket) | Command / script actually run | Output | Verdict |
|---|---|---|---|---|
| 1 | Coverage: stub document with every Developer renderer + real first-party containers; stylesheet hides every ad renderer (incl. the ad.jpg card shape) and no first-party container | `node .verify/qa_youtube_feed_dom.js` (QA-owned harness; 12 checks) | `all independent QA checks passed`, exit 0 | **PASS** |
| 1b | Coverage test is not vacuous (fails on the pre-change script) | `git show HEAD:content/youtube.js > .verify/old_youtube.js` then `SAFEBLOCK_YOUTUBE_SRC=… node .verify/qa_youtube_feed_dom.js` | 2 FAIL, exit 1 ("stylesheet is missing ytd-ad-slot-renderer", "card root is not hidden") | **PASS** (negative control) |
| 2 | Gating / self-termination: `adBlocking=false` boot → no style, no observer; toggle off → style removed, observer disconnected, nav listeners detached; toggle on → style returns; no polling, only 250 ms debounce | `node .verify/qa_youtube_feed_dom.js` (scenarios A–D) | 6 gating/timer PASS lines, exit 0 | **PASS** |
| 3a | Scope: `manifest.json` byte-identical to the pre-change version | `git diff --exit-code -- manifest.json`; `git show HEAD:manifest.json \| cmp -s - manifest.json` | both exit 0; md5 `3875ae270b51f9f1652ba47eaa65a07d` on both | **PASS** |
| 3b | Scope: no `<all_urls>`, permissions exactly `['declarativeNetRequest','storage']`, exactly one `content_scripts` entry matching `*://*.youtube.com/*` | `node -e 'const m=require("./manifest.json"); …'`; also `node .verify/check_scope.js` | see §4 | **PASS** |
| 4a | Regression: `node .verify/check_scope.js` | `node .verify/check_scope.js` | 8 PASS, `all checks passed`, exit 0 | **PASS** |
| 4b | Regression: `node .verify/check_resource_types.js` | `node .verify/check_resource_types.js` | 12 PASS, `all checks passed`, exit 0 | **PASS** |
| 4c | Regression: `node .verify/check_amo_manifest.js` | `node .verify/check_amo_manifest.js` | 6 PASS, `all checks passed`, exit 0 | **PASS** |
| 4d | Regression: `node .verify/check_youtube_feed.js` | `node .verify/check_youtube_feed.js` | 8 PASS, `all checks passed`, exit 0 | **PASS** |
| 4e | Every JSON file parses | `python3 -m json.tool` on `manifest.json`, `rules/ads_trackers.json`, `rules/adult_filter.json` | 3/3 exit 0 | **PASS** |
| 5 | Stale artifacts (zip/bundle vs. source) | `python3` `zipfile` entry comparison; `git bundle list-heads` + bare clone + `git show main:content/youtube.js` | zip and bundle both contain the old 4-selector file | **FAIL — DEF-1 / DEF-2** |

### 2. Independent stub-DOM coverage (check 1)

The harness is QA-owned and separate from the Developer's `.verify/check_youtube_feed.js`. It builds a
stub `document`/`window`/`MutationObserver`/`browser.storage` context, evaluates the real
`lib/compat.js` + `lib/settings.js` + `content/youtube.js` in `node:vm`, then parses the injected
`<style>` and **matches its selectors against the stub tree** (tag / id / class / descendant / comma
matching, including ancestor-aware visibility) instead of checking substrings.

Modeled tree (all of it real first-party shapes):

* `ytd-app` → `ytd-masthead` → `#masthead-container` → `#masthead-ad` → `ytd-banner-promo-renderer`
* `#movie_player` → `.ytp-ad-module` → `.ytp-ad-overlay-container` (+ a skip button), `#player-ads` →
  `ytd-display-ad-renderer`
* `ytd-page-manager` → `ytd-browse` → `ytd-two-column-browse-results-renderer` → `#primary` →
  `ytd-rich-grid-renderer` → `#contents`, with:
  * first-party `ytd-rich-item-renderer` / `#content` / `ytd-rich-grid-media` video cards;
  * the ad.jpg card: `ytd-rich-item-renderer` → `#content` → `ytd-ad-slot-renderer` →
    `ytd-in-feed-ad-layout-renderer` → `ytd-promoted-sparkles-web-renderer` with an `<img>` card, text
    `Sponsored · Fideliana`, and a kebab `yt-icon-button` (`aria-label="Action menu"`);
  * `ytd-promoted-video-renderer`, `ytd-companion-slot-renderer`, `ytd-banner-promo-renderer`,
    `ytd-statement-banner-renderer`, `ytd-brand-video-shelf-renderer`, `ytd-display-ad-renderer`,
    a standalone `ytd-in-feed-ad-layout-renderer`, and a `#secondary` `ytd-ad-slot-renderer`;
  * second first-party video card and `#secondary` as controls.

Verbatim output (`node .verify/qa_youtube_feed_dom.js`, current working tree):

```
PASS adBlocking=true injects exactly one style element
PASS stylesheet has one rule per HIDE_SELECTORS entry
PASS every Developer ad renderer is hidden by actual selector matching
PASS ad.jpg card shape (image + 'Sponsored . advertiser' + kebab) is hidden
PASS no first-party container is matched or hidden
PASS stylesheet and injected style survive repeated passes without duplicates
PASS observer watches the player subtree with childList+subtree+class
PASS navigation listeners are attached while running
PASS adBlocking=false at boot creates no style, observer, listener or timer
PASS runtime toggle-off removes style, disconnects observer, detaches navigation
PASS runtime toggle-on re-injects the style, observer and navigation listeners
PASS only timer in source is the 250 ms debounce; no polling or console/network

all independent QA checks passed
[exit code: 0]
```

What the assertions actually prove:

* The injected stylesheet has exactly 13 rules, one per `HIDE_SELECTORS` entry
  (`content/youtube.js:26-43`), including all 9 added in-feed/promoted selectors.
* Every ad element is hidden by real matching, not by textual coincidence: `#player-ads`,
  `.ytp-ad-overlay-container`, `ytd-display-ad-renderer`, `.ytp-ad-module`, `ytd-ad-slot-renderer`,
  `ytd-in-feed-ad-layout-renderer`, `ytd-promoted-sparkles-web-renderer`,
  `ytd-promoted-video-renderer`, `ytd-companion-slot-renderer`, `ytd-banner-promo-renderer`,
  `ytd-statement-banner-renderer`, `ytd-brand-video-shelf-renderer`, `#masthead-ad`.
* The ad.jpg card is hidden at the `ytd-ad-slot-renderer` / `ytd-in-feed-ad-layout-renderer` /
  `ytd-promoted-sparkles-web-renderer` levels; the `<img>`, the `Sponsored · Fideliana` text and the
  kebab menu are all inside a hidden subtree.
* No stylesheet selector matches **any** element with tag `ytd-rich-item-renderer` or
  `ytd-rich-grid-renderer`, or id `content` or `primary` — a structural sweep over the tree, not just
  a check of the literal selector list. First-party video cards remain visible.
* Repeated mutation passes do not duplicate the `<style>`: exactly one `<style>` in `<head>`.

Negative control — the same harness pointed at `git show HEAD:content/youtube.js` (pre-change source,
old 4-selector `HIDE_SELECTORS`):

```
PASS adBlocking=true injects exactly one style element
PASS stylesheet has one rule per HIDE_SELECTORS entry
FAIL every Developer ad renderer is hidden by actual selector matching - stylesheet is missing ytd-ad-slot-renderer
FAIL ad.jpg card shape (image + 'Sponsored . advertiser' + kebab) is hidden - card root is not hidden
PASS no first-party container is matched or hidden
PASS stylesheet and injected style survive repeated passes without duplicates
PASS observer watches the player subtree with childList+subtree+class
PASS navigation listeners are attached while running
PASS adBlocking=false at boot creates no style, observer, listener or timer
PASS runtime toggle-off removes style, disconnects observer, detaches navigation
PASS runtime toggle-on re-injects the style, observer and navigation listeners
PASS only timer in source is the 250 ms debounce; no polling or console/network

2 check(s) failed
  - every Developer ad renderer is hidden by actual selector matching: stylesheet is missing ytd-ad-slot-renderer
  - ad.jpg card shape (image + 'Sponsored . advertiser' + kebab) is hidden: card root is not hidden
[exit code: 1]
```

This proves the coverage assertions fail when the 9 new selectors are absent, i.e. the green run above
is not a vacuous pass.

### 3. Gating and self-termination (check 2)

The same harness, with a controllable `browser.storage` mock and an instrumented
`setTimeout`/`MutationObserver`:

* **`adBlocking=false` at boot:** no `<style>` (and `<head>` has zero children), no
  `MutationObserver` instance, zero document/window navigation listeners, zero timers. Exactly one
  passive `storage.onChanged` listener remains registered by design, so re-enabling works without a
  page reload.
* **Toggle off after start:** the injected `<style>` is removed from `<head>`; the observer's
  `disconnect()` is called and it is no longer connected; both `yt-navigate-finish` (document) and
  `popstate` (window) listeners are detached; a pending 250 ms debounce timer is cleared and never
  fires; no new observer is created.
* **Toggle back on:** the style returns with all 13 rules, a fresh observer is connected to
  `#movie_player` with `{childList:true, subtree:true, attributes:true, attributeFilter:["class"]}`,
  and both navigation listeners are re-attached.
* **Timer hygiene:** source contains exactly one `setTimeout(` call, whose delay is `DEBOUNCE_MS = 250`;
  `setInterval`, `requestAnimationFrame`, `console.*`, `fetch` and `XMLHttpRequest` are absent. Every
  instrumented timer observed during the run had delay `250`; two synchronous mutation callbacks
  coalesced into one timer, and a third pass after firing created none.

`content/youtube.js` was not modified by QA. The only extension-source change is the Developer's
selector addition (`git diff`: 1 file, +13/−1). (The `git status` snapshot above was taken before this
report was appended; `QA_REPORT.md` is now modified as well.)

### 4. Scope discipline (check 3)

```
$ git diff --exit-code -- manifest.json
[exit code: 0]
$ git show HEAD:manifest.json | cmp -s - manifest.json
[exit code: 0]
$ md5sum manifest.json /tmp/manifest.head.json
3875ae270b51f9f1652ba47eaa65a07d  manifest.json
3875ae270b51f9f1652ba47eaa65a07d  /tmp/manifest.head.json
$ git status --porcelain=v1 --untracked-files=all
 M content/youtube.js
```

`manifest.json` sha256 `b6ca1cb3b78757356fcb82f577ea436fb2dfb32d7e919545df17835d16d296df` in both the
working tree and `HEAD`; the Developer's change did not touch it.

```
$ node -e 'const m=require("./manifest.json"); console.log("permissions:", JSON.stringify(m.permissions)); console.log("content_scripts entries:", m.content_scripts.length); console.log("matches:", JSON.stringify(m.content_scripts[0].matches)); console.log("js:", JSON.stringify(m.content_scripts[0].js)); console.log("run_at:", m.content_scripts[0].run_at); console.log("host_permissions:", m.host_permissions); console.log("has <all_urls>:", JSON.stringify(m).includes("<all_urls>"));'
permissions: ["declarativeNetRequest","storage"]
content_scripts entries: 1
matches: ["*://*.youtube.com/*"]
js: ["lib/compat.js","lib/settings.js","content/youtube.js"]
run_at: document_idle
host_permissions: undefined
has <all_urls>: false
```

Exactly one content-script entry, matching only `*://*.youtube.com/*` (the old `m.youtube.com` entry is
gone, subsumed by the wildcard); no host permissions; no `<all_urls>`. Note: the manifest is unchanged
by design, so this check is a guard against accidental scope creep, not a property this change created.

### 5. Regression suite and JSON (checks 4a–4e)

All four scripts were run from the workspace root **after** the last source edit; every one exited 0.
Verbatim output:

```
===== node .verify/check_scope.js =====
PASS manifest declares exactly one content_scripts entry
PASS content script matches only *://*.youtube.com/*
PASS manifest has no broad host access
PASS permissions are exactly declarativeNetRequest + storage
PASS content/adult.js is gone
PASS no shipped file or README references adult.js
PASS adult filter remains opt-in through the DNR ruleset
PASS YouTube content script chain evaluates once without error

all checks passed
[exit code: 0]

===== node .verify/check_resource_types.js =====
PASS rules/ads_trackers.json is a non-empty array
PASS rules/ads_trackers.json ids are unchanged and unique
PASS rules/ads_trackers.json urlFilters are unchanged
PASS rules/ads_trackers.json no field except condition.resourceTypes changed
PASS rules/ads_trackers.json every rule covers ping, object and other
PASS rules/ads_trackers.json spot-checked rules list the new types
PASS rules/adult_filter.json is a non-empty array
PASS rules/adult_filter.json ids are unchanged and unique
PASS rules/adult_filter.json urlFilters are unchanged
PASS rules/adult_filter.json no field except condition.resourceTypes changed
PASS rules/adult_filter.json every rule covers ping, object and other
PASS rules/adult_filter.json spot-checked rules list the new types

all checks passed
[exit code: 0]

===== node .verify/check_amo_manifest.js =====
PASS manifest.json parses
PASS gecko data_collection_permissions is declared
PASS required collection is exactly ['none']
PASS declared collection categories are valid
PASS gecko id and minimum version are unchanged
PASS extension still requests only declarativeNetRequest + storage

all checks passed
[exit code: 0]

===== node .verify/check_youtube_feed.js =====
PASS HIDE_SELECTORS declares at least one selector
PASS HIDE_SELECTORS contains every required ad selector
PASS HIDE_SELECTORS contains no first-party container selector
PASS adBlocking=true injects a rule for every HIDE_SELECTORS entry
PASS injected stylesheet never hides first-party containers
PASS adBlocking=false injects no style
PASS storage.onChanged adBlocking=false removes the injected style
PASS content script keeps one debounce timer and no console/network calls

all checks passed
[exit code: 0]
```

JSON validation (all JSON files in the tree, `.git` excluded):

```
$ for f in ./manifest.json ./rules/ads_trackers.json ./rules/adult_filter.json; do python3 -m json.tool "$f" > /dev/null; echo "$f -> exit $?"; done
./manifest.json -> exit 0
./rules/ads_trackers.json -> exit 0
./rules/adult_filter.json -> exit 0
```

`node --check` also passed for every shipped JS file (6/6) and every `.verify` script including the QA
harness (6/6 at the time, including the temporary old-copy file; exit 0 each).

The Developer's `.verify/check_youtube_feed.js` is a useful second opinion but is **not** the primary
evidence above: it checks the stylesheet text with `String.includes`, not selector matching. The QA
harness complements it with real matching and the negative control.

### 6. Stale packaged artifacts — DEFECT (check 5)

**DEF-1 — Medium — `safeblock-extension.zip` does not contain the in-feed fix.**
**DEF-2 — Low — `safeblock-main.bundle` does not contain the in-feed fix.**
Both are covered by `tkt_521ecd3b-e70a-44fc-8abe-0e1e0d8b5477` (Release Engineer, high).

Evidence (source vs. artifacts):

```
source content/youtube.js: bytes=8713 sha256=678242a5df6ddaddbabeb7be9d4e8c2c9a2604b4fb10525b7a60f3000625f61d
zip entry content/youtube.js: bytes=8229 sha256=7a51e27f0a9a4adeba18954087d9ccc9528d3589ba4230f5951e406545e6d144
zip HIDE_SELECTORS:
const HIDE_SELECTORS = [
    "#player-ads",
    ".ytp-ad-overlay-container",
    "ytd-display-ad-renderer",
    ".ytp-ad-module"
  ];

safeblock-main.bundle refs/heads/main: 03e81ee5835988c222cc102efe774f8922a1cb12
bundle main content/youtube.js sha256: 7a51e27f0a9a4adeba18954087d9ccc9528d3589ba4230f5951e406545e6d144
bundle HIDE_SELECTORS: same 4-entry block as the zip
workspace HEAD: 03e81ee (the fix is an uncommitted working-tree edit)
```

* `safeblock-extension.zip` → `content/youtube.js:26-31`: old 4-selector block, missing all 9 new
  selectors. Zip timestamp 2026-11-21 17:30; source mtime 2026-11-22 12:53. All other 15 zip entries
  are byte-identical to the working tree, so `content/youtube.js` is the only stale entry.
* `safeblock-main.bundle` → git bundle, `refs/heads/main` = `03e81ee` (workspace `HEAD`), so it can
  only contain committed history; `git show main:content/youtube.js` is the same 8229-byte old file.
  Bundle timestamp 2026-11-21 18:54.
* Severity rationale: the zip is the distributable, so a store/user install would not get in-feed
  blocking at all — release-blocking for the packaged deliverable (Medium, DEF-1). The bundle is a
  local source snapshot regenerated from a commit, so it becomes correct as soon as the change is
  committed and the bundle is rebuilt (Low, DEF-2). **QA did not rebuild either artifact**, per the
  ticket.

### 7. Defects and must-fix list

| ID | Severity | File:line | Problem | Fix |
|---|---|---|---|---|
| DEF-1 | **Medium** | `safeblock-extension.zip` → `content/youtube.js:26-31` | Distributable zip ships the pre-change 4-selector script; in-feed/promoted ads are not hidden for anyone installing the zip. | Rebuild the zip from the post-change tree; verify the entry sha256 equals `678242a5…` and all 13 selectors are present. `tkt_521ecd3b-e70a-44fc-8abe-0e1e0d8b5477`. |
| DEF-2 | Low | `safeblock-main.bundle` → `refs/heads/main 03e81ee`, `content/youtube.js:26-31` | Git bundle predates the uncommitted fix and carries the old script. | Rebuild the bundle after committing the change; verify `git show main:content/youtube.js` sha256 equals `678242a5…`. Same ticket. |

No source-code defect was found: the diff is limited to `HIDE_SELECTORS` (`content/youtube.js:32-42`,
+13/−1), the rule set is correct, gating and self-termination behave as documented, and the regression
suite is green.

### 8. Residual risks / not verified

1. **No browser/DOM fixture of live YouTube.** The stub tree is modeled from the renderer names and the
   ad.jpg description. Real YouTube markup can differ (attribute-level selectors, shadow DOM, renamed
   tags), and the `display: none !important` rules were not exercised against a real page. A browser
   smoke test remains required before release.
2. **Possible blank grid cell.** In the real home feed an ad slot is usually wrapped in a first-party
   `ytd-rich-item-renderer`. Hiding the inner `ytd-ad-slot-renderer` removes the card content, but the
   wrapper (and therefore possibly a grid cell) is intentionally left visible, so a gap may remain.
   This is a consequence of the ticket's explicit "do not hide first-party containers" rule; visual
   confirmation is needed.
3. **Renderer variants not listed.** `ytd-compact-promoted-video-renderer` (watch sidebar),
   `ytd-promoted-sparkles-text-search-renderer` (search ads) and similar tags are not explicit
   selectors. Some are likely nested under covered wrappers (`ytd-ad-slot-renderer`,
   `ytd-in-feed-ad-layout-renderer`), but that is unverified; treat as a follow-up if a real ad slips
   through.
4. **First-party promos may also hide.** `ytd-banner-promo-renderer` and
   `ytd-statement-banner-renderer` can carry YouTube's own promotional banners, not just paid ads. This
   matches the ticket's requested list but is a product trade-off.
5. **Passive listener remains while disabled.** One `storage.onChanged` listener stays registered when
   `adBlocking` is off (by design, to re-enable without reload). It performs no work and no polling; not
   a leak, but it is a listener the "self-terminating" comment should be read as allowing.
6. **Artifacts** (DEF-1/DEF-2) are stale and are the only ship blocker.

### 9. Acceptance criteria mapping

1. Dated section with one PASS/FAIL row per ticket check, naming the command/script — **met** (§1).
2. Stub-DOM evidence that all in-feed/promoted ad renderers (incl. the card shape) are matched and no
   first-party container selector is emitted — **met** (§2; 13/13 ad selectors, structural sweep of
   `ytd-rich-item-renderer` / `ytd-rich-grid-renderer` / `#content` / `#primary`).
3. `adBlocking=false` boot creates no style/observer, and runtime toggle-off removes the style —
   **met** (§3, PASS lines 9–11).
4. All four `.verify` scripts quoted verbatim with exit codes — **met** (§5, all exit 0).
5. Stale-artifact status stated as PASS or defect with severity — **met** (§6; DEF-1 Medium, DEF-2 Low).
6. Explicit ship / do-not-ship recommendation and defect ids — **met** (§10, §12).

### 10. Recommendation

**The source change is verified and may land.** The current packaged deliverables must **not** ship:
`safeblock-extension.zip` and `safeblock-main.bundle` still contain the old `content/youtube.js`, so
the advertised in-feed ad fix would be absent from what users install.

* **Do not ship** the current `safeblock-extension.zip` / `safeblock-main.bundle` as-is.
* **Fix first:** DEF-1 and DEF-2 via `tkt_521ecd3b-e70a-44fc-8abe-0e1e0d8b5477` (rebuild both
  artifacts from the post-change tree, verify the 13 selectors and matching sha256).
* After that rebuild, the source + artifacts pair is ready for the manual browser smoke test (live
  YouTube home feed and a watch page, Chrome + Firefox), which this environment cannot run.

### 11. QA self-review

* **Changed files:** `content/youtube.js` — Developer's change only (1 file, +13/−1; verified with
  `git diff`). `QA_REPORT.md` — this addendum. `.verify/qa_youtube_feed_dom.js` — new QA harness in the
  gitignored `.verify/` scratch directory; `.verify/old_youtube.js` and output captures are scratch and
  were deleted after the run. No source, manifest, rules or artifact file was edited by QA.
* **Diff review:** the only hunk adds a comment split and the 9 in-feed/promoted selectors to
  `HIDE_SELECTORS`; no dead code, debug output, secrets, network calls, new timers, or unrelated
  refactors. The pre-existing gating/observer code is unchanged and was exercised as-is.
* **Reproduction:**
  `node .verify/qa_youtube_feed_dom.js` (expect exit 0);
  `git show HEAD:content/youtube.js > .verify/old_youtube.js && SAFEBLOCK_YOUTUBE_SRC="$PWD/.verify/old_youtube.js" node .verify/qa_youtube_feed_dom.js`
  (expect exit 1 — negative control).

### 12. Final ship / do-not-ship decision

**DO NOT SHIP the current packaged artifacts.** `safeblock-extension.zip` (DEF-1, Medium) and
`safeblock-main.bundle` (DEF-2, Low) still contain the pre-change `content/youtube.js`; anyone
installing them would not get the in-feed/promoted ad fix. Both must be rebuilt under
`tkt_521ecd3b-e70a-44fc-8abe-0e1e0d8b5477` **before** release.

**The source change itself is PASS and approved to land.** No source-code defect was found; after the
artifact rebuild, the pair is ready for the manual Chrome + Firefox YouTube smoke test.

---

## Addendum — 2026-11-24 — Icon artwork follow-up (QA_REPORT O5)

**Scope.** Independent verification of the Developer's artwork change (`tkt_be15f144`, run
`run_b49d3351`) against the QA ticket `tkt_2bcfb67d`. Every figure below was re-derived by QA from
the bytes on disk with a decoder written for this check (`.verify/qa_icons.py`, `zlib` + `struct`
only — `PIL` is **not** installed in this environment, so no third-party decoder was involved).
Nothing in the Developer's report was taken on trust.

**O5 (`QA_REPORT.md` §4, line 276) is CLOSED.** The icon set is no longer a flat single-colour fill.

### 1. Verdict

**PASS.** All seven acceptance checks pass, no defect is filed. Residual risk is limited to the
browser rendering check, which this environment cannot run (see §10).

| # | Acceptance check | Command / method | Observed | Result |
|---|---|---|---|---|
| 1 | Four icons decode as 16/32/48/128 px, 8-bit, colour type 6, IHDR first, all CRCs valid, full IDAT decode | `python3 .verify/qa_icons.py .` | 4/4 pass; 3 chunks each (IHDR/IDAT/IEND), 3/3 CRCs valid, exact inflated IDAT size | **PASS** |
| 2 | Non-flat evidence per icon (unique colours, transparent share, dominant colour share); a flat fill must fail | same script, plus re-run on the `HEAD` icons as a negative control | unique 30/43/43/49; dominant `#1b5e20` 30.5/40.8/42.5/45.9 % (guard threshold 95 %); `HEAD` icons measured 100 % and **failed** the guard | **PASS** |
| 3 | Old flat files replaced, not supplemented; four icons not byte-identical | `sha256sum icons/*.png`, `git show HEAD:icons/…` | 3 old files overwritten (82/126/300 B → 326/781/1988 B), `icon32.png` new; 4 distinct sha256 | **PASS** |
| 4 | `manifest.json` parses; `action.default_icon` exactly 16/32/48/128, paths resolve; `icons` has 32; permissions unchanged; DNR/content_scripts/popup/options/version unchanged vs HEAD | `python3 .verify/qa_manifest.py .`, `python3 -m json.tool manifest.json`, `git diff manifest.json` | 5 added keys, 0 removed, 0 changed; 9 protected sections identical; `json.tool` exit 0 | **PASS** |
| 5 | Every icon reference in manifest, `popup/`, `options/` resolves | `qa_manifest.py` reference walk | 8 manifest icon paths + 10 HTML/CSS/JS references all resolve; no `icons/` path hard-coded outside the manifest | **PASS** |
| 6 | `tools/make_icons.py` is stdlib-only and reproduces the shipped icons byte-for-byte in a temp dir | AST import scan vs `sys.stdlib_module_names`; run copied script in `tmp/qa_icons_repro/` | imports `math`, `os`, `struct`, `zlib` (all stdlib); 4/4 sha256 identical; two runs identical | **PASS** |
| 7 | Scope: only `manifest.json`, `README.md`, `icons/`, `tools/make_icons.py`; runtime dirs and artifacts untouched | `git status --porcelain`, `git diff --stat`, `git diff --name-only -- content lib popup options rules` | exactly those paths; runtime dirs empty diff; stale artifacts are the known release item | **PASS** |

### 2. Icon decode — size, format, chunks

`python3 .verify/qa_icons.py .` (exit 0, 0 failures). Each file: PNG signature `89 50 4E 47 0D 0A 1A 0A`,
chunk order `IHDR IDAT IEND` (IHDR first, IEND last), colour type 6, bit depth 8, compression 0,
filter 0, interlace 0, every chunk CRC recomputed and matching, and the IDAT zlib stream inflated to
exactly `height × (1 + 4 × width)` bytes with all five PNG filter types implemented in the decoder.

| File | Bytes | Dimensions | IHDR | Chunks / CRCs | Inflated IDAT | sha256 |
|---|---|---|---|---|---|---|
| `icons/icon16.png` | 326 | 16×16 | 8-bit, type 6 | 3 / 3 valid | 1040 B | `4571aa833699bb60b001b1ec0eecb981c7baf1d78d136a5aa6aaf42960564234` |
| `icons/icon32.png` | 557 | 32×32 | 8-bit, type 6 | 3 / 3 valid | 4128 B | `c41a2491e4489ec4ae45179552d7f599fe093eebb404b058ba70e86258a82319` |
| `icons/icon48.png` | 781 | 48×48 | 8-bit, type 6 | 3 / 3 valid | 9264 B | `6c3eff8808d75bc9371b6ed818637f35570cd307ec6fb0cc95897601d8a4b592` |
| `icons/icon128.png` | 1988 | 128×128 | 8-bit, type 6 | 3 / 3 valid | 65664 B | `eae0ed307681fc972b6f42596dd23a059e3fdda9ca3745ef4c643708cf9beedd` |

No ancillary chunks are present (no `tEXt`, `pHYs`, `iCCP`), so nothing but geometry and pixels is
shipped. The four sha256 values are pairwise distinct, and no file matches any other: these are four
independent renders, not one bitmap copied to four names.

### 3. Non-flat evidence

Rule applied: a flat fill would show one unique colour covering ~100 % of pixels. The guard fails any
icon whose dominant non-transparent colour reaches ≥ 95 % of **all** pixels.

| Icon | Unique RGBA | Unique RGB | Fully transparent | Anti-aliased edge px | Dominant RGB | Share of all px | Guard |
|---|---|---|---|---|---|---|---|
| `icon16.png` | 30 | 22 | 32/256 = 12.5 % | 46 | `#1b5e20` | 78/256 = **30.5 %** | OK |
| `icon32.png` | 43 | 28 | 158/1024 = 15.4 % | 88 | `#1b5e20` | 418/1024 = **40.8 %** | OK |
| `icon48.png` | 43 | 29 | 434/2304 = 18.8 % | 76 | `#1b5e20` | 980/2304 = **42.5 %** | OK |
| `icon128.png` | 49 | 33 | 3150/16384 = 19.2 % | 340 | `#1b5e20` | 7513/16384 = **45.9 %** | OK |

Palette composition (exact colours only; `other` is the anti-aliased blend band):

| Icon | `#1b5e20` green | `#0f3d14` rim | white mark | other | clear |
|---|---|---|---|---|---|
| 16 px | 30.5 % | 12.5 % | 15.6 % (40 px) | 28.9 % | 12.5 % |
| 32 px | 40.8 % | 10.9 % | 19.0 % (195 px) | 13.8 % | 15.4 % |
| 48 px | 42.5 % | 8.3 % | 19.4 % (448 px) | 10.9 % | 18.8 % |
| 128 px | 45.9 % | 10.9 % | 20.7 % (3388 px) | 3.4 % | 19.2 % |

The brand green is still the dominant single colour (so the toolbar identity is unchanged), but it
covers less than half of every canvas: **the icons are artwork, not placeholders.** The small-size
"other" share (28.9 % at 16 px) is the expected anti-aliasing cost of a 1 px rim plus a diagonal bar
on a 16×16 canvas.

**Negative control (the check can fail).** The pre-change blobs were extracted with
`git show HEAD:icons/icon{16,48,128}.png > .verify/old_icons/…` and decoded with the same code:

| HEAD icon | Bytes | Unique colours | Dominant colour | Share | Guard |
|---|---|---|---|---|---|
| `icon16.png` | 82 | 1 | `#1b5e20` | 256/256 = 100.0 % | **FAIL** |
| `icon48.png` | 126 | 1 | `#1b5e20` | 2304/2304 = 100.0 % | **FAIL** |
| `icon128.png` | 300 | 1 | `#1b5e20` | 16384/16384 = 100.0 % | **FAIL** |

`icons/icon32.png` has no `HEAD` entry at all (`git cat-file -e HEAD:icons/icon32.png` → *exists on
disk, but not in HEAD*). So the three old flat files were **replaced** (same paths, new bytes,
new sizes) and the 32 px file is genuinely new — the set was not supplemented with a fourth blob
beside the old ones.

### 4. ASCII previews and legibility at 16 px

`python3 .verify/qa_icons.py .`, preview drawn from the decoded pixels (`@` = white block mark,
`#` = brand green, `+` = dark rim `#0f3d14`, `.` = transparent).

```
  icon16.png (16x16)                    icon32.png (32x32)
  .++++++++++++++.                      ...++++++++++++++++++++++++++...
  +##############+                      ..++########################++..
  +##############+                      .++##########################++.
  +####@@@@@#####+                      .+############################+.
  +###@@@@@######+                      .+############################+.
  +###@@@@###@###+                      .+##########@@@@@@@@##########+.
  +###@@@###@@###+                      .+########@@@@@@@@@@@#########+.
  +###@@###@@@###+                      .+#######@@@@@@@@@@@##########+.
  +###@###@@@@###+                      .+######@@@@@@@@@@@###########+.
  +######@@@@@###+                      .+######@@@@@@@@@@############+.
  .+####@@@@@###+.                      .+#####@@@@@@@@@@######@@#####+.
  ..############..                      .+#####@@@@@@@@@######@@@#####+.
  ...+########+...                      .+#####@@@@@@@@######@@@@#####+.
  ....+######+....                      .+#####@@@@@@@######@@@@@#####+.
  .....+####+.....                      .+#####@@@@@@######@@@@@@#####+.
  .......++.......                      .+#####@@@@@######@@@@@@@#####+.
                                        .+#####@@@@######@@@@@@@@#####+.
                                        .+#####@@@######@@@@@@@@@#####+.
                                        .+######@######@@@@@@@@@######+.
                                        .+############@@@@@@@@@@######+.
                                        .++##########@@@@@@@@@@######++.
                                        ..++########@@@@@@@@@@######++..
                                        ...+########@@@@@@@@########+...
                                        ....+######################+....
                                        .....++##################++.....
                                        ......++################++......
                                        .......++##############++.......
                                        .........+############+.........
                                        ..........++########++..........
                                        ...........++######++...........
                                        .............++##++.............
                                        ..............++++..............
```

**Judgement, stated explicitly:**

* **Shield silhouette — legible at 16 px.** Yes. Rounded shoulders, full-width body for the upper
  two thirds, an even taper to a single-pixel tip on the last row, and a darker rim (`#0f3d14`,
  0.035 of the canvas — sub-pixel at 16 px, so it reads as the outermost pixel ring) that separates
  it from a light or dark toolbar. The shape is unmistakable at 16×16 and matches the 128 px render
  (normalised ink box 0.02–0.98 wide at 48/128 px, full-bleed at 16/32 px).
* **White block mark — legible at 16 px.** Yes, with a caveat worth recording rather than filing:
  the mark reads as a white disc split by a diagonal slash (the "no entry" idiom). At 16 px the
  mark's bounding box is 8×8 px (half the canvas) and the green slash through it is 3 px wide, so the
  two white lobes are only ~4–5 px each; at 32 px the box is 18×18 px and the slash 6 px. It is
  recognisable as a blocked/prohibited mark at 100 % zoom, but it is coarse — the small-size
  reading is "white mark on a green shield" more than a crisp icon glyph.
  That is a normal 16 px trade-off, not a defect, and it is decisively no longer a plain green square.
* **Design consistency across sizes.** The white mark's normalised centre is identical at all four
  sizes — (0.500, 0.438) — and the mark box grows only slightly with resolution
  (0.500 / 0.562 / 0.583 / 0.594 of the canvas at 16/32/48/128). One design, four renders.

### 5. `manifest.json`

`python3 -m json.tool manifest.json` → **exit 0** (66 pretty-printed lines, empty stderr).
`python3 .verify/qa_manifest.py .` → **exit 0**, 0 failures.

`git diff manifest.json` — the complete change (one hunk, +8/−1; `git diff --stat` prints 9 as the total changed lines):

```diff
@@ -35,13 +35,20 @@
     }
   ],
   "action": {
-    "default_popup": "popup/popup.html"
+    "default_popup": "popup/popup.html",
+    "default_icon": {
+      "16": "icons/icon16.png",
+      "32": "icons/icon32.png",
+      "48": "icons/icon48.png",
+      "128": "icons/icon128.png"
+    }
   },
   "options_ui": {
     "page": "options/options.html"
   },
   "icons": {
     "16": "icons/icon16.png",
+    "32": "icons/icon32.png",
     "48": "icons/icon48.png",
     "128": "icons/icon128.png"
   },
```

Structural comparison of the flattened objects (not just the textual diff):

* **added (5):** `action.default_icon.16`, `.32`, `.48`, `.128`, `icons.32`.
* **removed (0), changed values (0).**
* **Protected sections identical to HEAD** (key-order-normalised structural compare, not text):
  `manifest_version`, `name`, `version`,
  `description`, `declarative_net_request` (both rulesets, ids, `enabled` flags, paths),
  `content_scripts` (YouTube-only entry, js list, `document_idle`), `options_ui`,
  `browser_specific_settings`, `action.default_popup`.
* **Permissions:** `["declarativeNetRequest", "storage"]` — unchanged, still exactly two; no
  `host_permissions` key was introduced.

Path resolution — 8/8 manifest icon references exist on disk:

| Key | Path | Resolves |
|---|---|---|
| `action.default_icon.16` / `icons.16` | `icons/icon16.png` | yes |
| `action.default_icon.32` / `icons.32` | `icons/icon32.png` | yes |
| `action.default_icon.48` / `icons.48` | `icons/icon48.png` | yes |
| `action.default_icon.128` / `icons.128` | `icons/icon128.png` | yes |

`popup/` and `options/` were walked for `url(...)` and `src=`/`href=` references: 10 local references
(`popup.css`, `options.css`, `../lib/compat.js`, `../lib/settings.js`, `../lib/rules.js`,
`popup.js`, `options.js`) all resolve, and **no** popup/options asset hard-codes an `icons/` path, so
the manifest is the single source of truth for icon wiring.

Negative control for the manifest checker: a copy of the tree in `tmp/neg/` with
`action.default_icon.32` pointed at `icons/icon32-missing.png` produced
`FAIL: action.default_icon[32] -> icons/icon32-missing.png does not resolve` and **exit 1** — the
path-resolution check is live, not vacuous. (Note the honest limitation: a value changed *inside a
key that did not exist at HEAD* cannot be caught by the HEAD structural diff — it shows up as
"added"; the path-resolution check is what guards those values.)

### 6. `tools/make_icons.py`

* **Imports** (`grep -nE '^\s*(import|from)\s' tools/make_icons.py`): `math`, `os`, `struct`, `zlib`.
  Checked against `sys.stdlib_module_names`: all four stdlib, **non-stdlib imports: none**. No
  `subprocess`, `socket`, `urllib`, `eval`, `exec`, `os.system` or network reference appears in the
  file.
* **Byte-for-byte reproduction into a temp directory** (the shipped `icons/` was not touched; mtimes
  stayed at 19:06 and the hashes after the run still match §2):

```
rm -rf tmp/qa_icons_repro && mkdir -p tmp/qa_icons_repro/tools
cp tools/make_icons.py tmp/qa_icons_repro/tools/
cd tmp/qa_icons_repro && python3 tools/make_icons.py
# wrote icons/icon16.png (326 bytes) / icon32.png (557) / icon48.png (781) / icon128.png (1988)
```

| Icon | Shipped sha256 | Reproduced sha256 | Match |
|---|---|---|---|
| `icon16.png` | `4571aa83…4234` | `4571aa83…4234` | identical |
| `icon32.png` | `c41a2491…2319` | `c41a2491…2319` | identical |
| `icon48.png` | `6c3eff88…b592` | `6c3eff88…b592` | identical |
| `icon128.png` | `eae0ed30…eadd` | `eae0ed30…eadd` | identical |

* **Determinism:** a second run in the same temp dir reproduced the same four hashes
  (`diff tmp/repro_run1.sha tmp/repro_run2.sha` → no output). The generator is deterministic, so the
  committed PNGs can be regenerated by anyone without producing spurious diffs.

### 7. Scope

`git status --porcelain`:

```
 M README.md
 M icons/icon128.png
 M icons/icon16.png
 M icons/icon48.png
 M manifest.json
?? icons/icon32.png
?? tools/
```

`git diff --stat`: 5 tracked files, `9 insertions(+), 2 deletions(-)` (`README.md` +1/−1 in the file
map, the three PNGs binary, `manifest.json` +8/−1). The one `README.md` hunk updates the file map to
`icon16.png, icon32.png, icon48.png, icon128.png; tools/make_icons.py regenerates them` — accurate.
`git diff --name-only -- content lib popup options rules` → **empty**: no runtime source changed.
`icons/` holds exactly the four PNGs; `tools/` holds exactly `make_icons.py`.

**Stale packaged artifacts — expected-pending, not a new defect.** `safeblock-extension.zip`
(12,579 B, sha256 `5094a04305201020857dadc1f2a6deee9adcbc5cc400c085e49bd85fdb92ede8`) and
`safeblock-main.bundle` (53,537 B, sha256 `7d7e5ed15b29fca4d5f39c86298b55e0310674fcbcd74db75a62aef998c604ac`)
both date from 2026-11-22 12:59 and are gitignored by design. The zip still carries the **old flat
icons** (82/126/300 B, matching the `HEAD` blobs), has **no** `icons/icon32.png`, and its
`manifest.json` has `action = {"default_popup": …}` with no `default_icon`. This is exactly the
work already queued for the Release Engineer in `tkt_9dc31de9` — no defect is filed here, but the
release rebuild must:
(1) add `icons/icon32.png` to the archive (16 → 17 entries) **and** ship the new 16/48/128 renders;
(2) **exclude** `tools/make_icons.py` (build tooling, not extension runtime) as it already excludes
`.verify/`, `tmp/` and the workspace documents.

### 8. QA-added files

All are inside the gitignored `.verify/` and `tmp/` scratch paths (`.gitignore`: `.verify/`, `/tmp/`), so
the source tree under review is untouched by QA — the only QA edit to a tracked file is this
`QA_REPORT.md` addendum:

| Path | Purpose |
|---|---|
| `.verify/qa_icons.py` | Independent PNG decoder + non-flat guard + previews (§2–§4) |
| `.verify/qa_manifest.py` | Manifest structure/path/permission checks vs HEAD (§5) |
| `.verify/decode_one.py` | Small helper used to decode the `HEAD` blobs for the negative control |
| `.verify/qa_icons.out`, `.verify/qa_manifest.out` | Captured output of the two runs above |
| `.verify/old_icons/icon{16,48,128}.png` | `git show HEAD:…` blobs, negative-control input |
| `tmp/qa_icons_repro/`, `tmp/out/` | Temp reproduction output (regenerated from a copy of the script) and node harness logs; the `tmp/neg/` manifest negative-control copy was deleted after the run |

### 9. Broader checks re-run after the change

The four existing `.verify` harnesses were re-run against the new manifest; all still pass and print
`all checks passed`:

| Harness | Exit |
|---|---|
| `node .verify/check_amo_manifest.js` | 0 |
| `node .verify/check_scope.js` | 0 |
| `node .verify/check_resource_types.js` | 0 |
| `node .verify/check_youtube_feed.js` | 0 |

### 10. Residual risks / not verified

* **No browser in this environment** (carried over from O4). Actual toolbar rendering — Firefox's
  pick of the 16/32 px asset when pinned, Chrome's HiDPI 32 px selection, and appearance against a
  light vs dark theme — is verified **statically only**. The manifest wiring is correct on paper and
  every referenced file exists in the tree; only a UI smoke test can confirm the pinned icon no
  longer looks like a green square.
* The packaged artifacts still contain the old icons until `tkt_9dc31de9` rebuilds them, so
  *installed-from-zip* users would still see the flat square in the meantime.
* `tools/make_icons.py` writes to `<repo>/icons` unconditionally (no `--out` flag). Running it in
  place is proven idempotent (identical sha256), so it cannot silently drift the committed PNGs, but
  it is a build step a contributor can trigger unintentionally.
* Legibility at 16 px is a judgement call recorded in §4: shield yes, block mark yes-but-coarse. If
  the mark were judged too small for store artwork, the design change would be a product decision,
  not a QA defect.

### 11. QA self-review

* **Diff reviewed:** `manifest.json` (one hunk, +8/−1), `README.md` (one line), three replaced PNGs
  (binary) and two new files (`icons/icon32.png`, `tools/make_icons.py`). Nothing else in the tree
  changed; no runtime source, rules, popup, options or lib file was touched.
* **No secrets, no debug output, no network code** in `make_icons.py`; the only output is the
  four `wrote …` progress lines on stdout.
* **No test was weakened:** the `HEAD` icon set still *fails* the flat-fill guard under the same
  code (§3), and the manifest checker was shown to fail on a bad path (§5).
* **Commands re-run after the last edit:** `python3 .verify/qa_icons.py .`,
  `python3 .verify/qa_manifest.py .`, the four `node .verify/check_*.js` harnesses, and the
  temp-dir reproduction; all recorded above with exit codes.

### 12. O5 status

**O5 — CLOSED (2026-11-24).** The placeholder flat `#1b5e20` set has been replaced by generated
shield artwork with a white block mark, at 16/32/48/128 px, wired through both `action.default_icon`
and top-level `icons`. No defect filed. The only open follow-up is the Release Engineer's artifact
rebuild (`tkt_9dc31de9`), which must add `icons/icon32.png` to the zip and exclude `tools/`.

---

## Addendum — 2026-11-24 — Whole-tile sponsored ad hiding (QA verification)

Ticket: `tkt_2f539c62-89ef-4849-a278-4e5c370d9231` (QA verification of whole-tile sponsored ad hiding)
Change under test: `tkt_51cb2776-2eb2-4f13-80bd-b7b598cdbf5a` (Developer, "Hide whole YouTube sponsored feed
tiles"), committed as `2a48baf Block sponsored tiles in youtube` (SafeBlock Release Engineer,
2026-11-24 19:19). The ticket assumed the change was an uncommitted working-tree edit; it is committed,
so `HEAD` **is** the post-change tree and the pre-change script is `HEAD~1`, not `HEAD` (see §2.2).
Environment: Linux, Node v22.23.5, Python 3.12.3, workspace `/home/agentroost/safeblock`.
Method: QA-owned harnesses in `.verify/` (gitignored). They boot the real
`lib/compat.js` + `lib/settings.js` + `content/youtube.js` chain in `node:vm` against a stub YouTube
tree, then **evaluate the injected stylesheet by real selector matching** (tag / `#id` / `.class` /
descendant), never by substring. The matcher *throws* on `:has(`, `>`, `+`, `~` and attribute selectors
instead of faking a match. **No browser is available in this environment, so nothing below is a
live-YouTube result.**

**Verdict: PASS on every check the ticket lists (1–7). FAIL on one extra probe the ticket does not
cover: the wrapper pass can hide first-party search results and shelves (DEF-1, High).**
The primary home-feed defect is genuinely fixed — the ad.jpg-shaped tile is now hidden at the outer
`ytd-rich-item-renderer`, so no empty grid cell is left — but the wrapper list also targets
container-level tags, and that can blank far more than one ad. See §3.

### 1. PASS/FAIL table

| # | Check (ticket item) | Command actually run | Observed output | Verdict |
|---|---|---|---|---|
| 1 | Stub tree models the required ad surfaces + negatives (home-feed ad tile, rich-section ad tile, watch `#secondary` promoted card, search promoted unit; normal video card, merch shelf, organic rich-section shelf, plain `#content` video) | `node .verify/qa_tiles_dom.js` | `PASS stub tree models the ticket's ad tiles and negative controls`; four `INFO … tile:` chain dumps (§2.1) | **PASS** |
| 2 | Stylesheet selectors matched for real (tag/id/class/descendant), not substrings; every expected ad rule present | `node .verify/qa_tiles_dom.js` | `PASS selector engine does real matching, not substring matching`; `INFO stylesheet rules: 17`; `PASS adBlocking=true injects one stylesheet that parses and covers every ad rule` | **PASS** |
| 3 | ad.jpg tile hidden **including its outer wrapper** (no leftover empty grid cell) | `node .verify/qa_tiles_dom.js` | `INFO ad-cell wrapper: marker=true hidden_by=".safeblock-hidden-tile"`; `PASS ad.jpg-shaped tile is hidden at the OUTER ytd-rich-item-renderer (no empty cell)` | **PASS** |
| 4 | `ytd-rich-section-renderer` ad tile hidden at the section level | `node .verify/qa_tiles_dom.js` | `INFO rich-section ad tile: marker=true hidden_by=".safeblock-hidden-tile"`; `PASS ytd-rich-section-renderer ad tile is hidden at the section level` | **PASS** |
| 5 | Watch `#secondary` + search promoted units hidden | `node .verify/qa_tiles_dom.js` | `INFO watch sidebar ad hidden_by="ytd-compact-promoted-video-renderer"`, `INFO search text ad hidden_by="ytd-promoted-sparkles-text-search-renderer"`; `PASS watch-page and search promoted units are hidden by their own rules` | **PASS** |
| 6 | Negative controls explicitly NOT hidden and not marked (normal video card, merch shelf, organic rich-section shelf, plain `#content` video, real `ytd-rich-grid-media` card) | `node .verify/qa_tiles_dom.js` | nine `INFO control …: hidden_by=null marker=false` lines + eight structural sweeps; `PASS negative controls are NOT hidden and carry no marker class` | **PASS** |
| 7 | Negative control **with teeth**: same harness against the pre-change script must fail | `node .verify/qa_tiles_dom.js --script .verify/old_youtube.js` | exit **1**, `8 check(s) failed`, incl. `outer ytd-rich-item-renderer (#ad-cell) has no safeblock-hidden-tile marker` (§2.2) | **PASS** (control fails as required) |
| 8 | Gating: `adBlocking=false` at boot → no style element, no `safeblock-hidden-tile` class | `node .verify/qa_tiles_dom.js` | `INFO off-boot: style=false markers=0 observers=0 timers=0 docListeners=0 windowListeners=0 storageListeners=1`; `PASS gating: adBlocking=false at boot …` | **PASS** |
| 9 | Gating: runtime toggle-off removes the style **and** strips the marker class from every wrapper | `node .verify/qa_tiles_dom.js` | `INFO toggle-off: pendingTimersBefore=1 pendingTimersAfter=0 style=false markers=0 observers connected=0 …`; `PASS gating: toggle off …` | **PASS** |
| 10 | Gating: toggle-on re-applies style + markers | `node .verify/qa_tiles_dom.js` | `INFO toggle-on: style=true markers=<ytd-rich-item-renderer id=ad-cell>,<ytd-rich-section-renderer id=rich-section-ad>,<ytd-item-section-renderer id=search-ad-section> …`; both toggle-on checks `PASS` | **PASS** |
| 11 | Hygiene: no new timers/polling vs HEAD; MutationObserver behaviour unchanged; `stop()` leaves no marker | `node .verify/qa_tiles_static.js`; `node .verify/qa_tiles_dom.js` | `setTimeout: new=1 pre-change=1`, `setInterval: new=0 pre-change=0`, `requestAnimationFrame: new=0 pre-change=0`; `PASS MutationObserver wiring is byte-identical…`; marker count 0 after `stop()` (§2.3, §2.1) | **PASS** |
| 12 | Static review: only `content/youtube.js` changed; no `eval`/`new Function`/remote fetch; no page-data logging; no first-party content selector in `HIDE_SELECTORS`; no `:has(` | `node .verify/qa_tiles_static.js` | `changed paths: ["content/youtube.js"]`; `eval/new Function: 0`, `fetch/…: 0`, `console.*: 0`; `PASS HIDE_SELECTORS contains no first-party content selector`; `PASS no :has( …` | **PASS** |
| 13 | **Extra probe (QA-added):** container-level wrapper tags must not hide first-party content that shares the container | `node .verify/qa_tiles_section_probe.js` | exit **1**; `FAIL P1 search … organic result is hidden (section marked: true)`; `FAIL P2 rich section … shelf … is hidden` (§2.4) | **FAIL — DEF-1 (High)** |
| 14 | Packaging state: zip / bundle vs post-change source | `python3 .verify/qa_tiles_artifacts.py` (exit 0 — the script compares and reports, it does not assert) | `RESULT: STALE -> zip content/youtube.js is stale; bundle refs/heads/main 331517e predates the change` (§2.5) | **FAIL — DEF-2 (Medium), DEF-3 (Low)** |
| 15 | Broader checks re-run after the change | `node .verify/check_scope.js`; `node .verify/check_resource_types.js`; `node .verify/check_amo_manifest.js`; `node .verify/check_youtube_feed.js`; `python3 -m json.tool` ×3; `node --check` ×10 | 8 / 12 / 6 / 8 PASS, all exit 0; JSON 3/3 exit 0; `node --check` 10/10 exit 0 (§2.6) | **PASS** |

### 2. Commands and verbatim output

#### 2.1 Main harness — `node .verify/qa_tiles_dom.js` (exit 0, 14 checks passed)

```
$ node .verify/qa_tiles_dom.js
script under test: content/youtube.js
INFO engine sanity: exact tag/#id/class/descendant match; lookalike tag, id text and class text do not
PASS selector engine does real matching, not substring matching
INFO ad.jpg tile: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-browse> > <ytd-two-column-browse-results-renderer> > <div id=primary> > <ytd-rich-grid-renderer> > <div id=contents> > <ytd-rich-item-renderer id=ad-cell>
INFO rich-section ad tile: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-browse> > <ytd-two-column-browse-results-renderer> > <div id=primary> > <ytd-rich-grid-renderer> > <div id=contents> > <ytd-rich-section-renderer id=rich-section-ad>
INFO watch sidebar ad: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-browse> > <ytd-two-column-browse-results-renderer> > <div id=secondary> > <ytd-compact-promoted-video-renderer id=watch-sidebar-ad>
INFO search text ad: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-search> > <div id=container> > <ytd-two-column-search-results-renderer> > <div id=primary> > <ytd-section-list-renderer> > <div id=contents> > <ytd-item-section-renderer id=search-ad-section> > <div id=contents> > <ytd-promoted-sparkles-text-search-renderer id=search-text-ad>
INFO control normal video card: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-browse> > <ytd-two-column-browse-results-renderer> > <div id=primary> > <ytd-rich-grid-renderer> > <div id=contents> > <ytd-rich-item-renderer id=fp-video-1> > <div id=content> > <ytd-video-renderer id=fp-video-renderer>
INFO control merch shelf: <html> > <body> > <ytd-app> > <div id=below> > <ytd-watch-metadata> > <div id=merch-shelf> > <ytd-merch-shelf-renderer id=merch-shelf-renderer>
INFO control ordinary rich-section shelf: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-browse> > <ytd-two-column-browse-results-renderer> > <div id=primary> > <ytd-rich-grid-renderer> > <div id=contents> > <ytd-rich-section-renderer id=rich-section-organic> > <div id=content> > <ytd-shelf-renderer id=organic-shelf>
INFO control plain #content video: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-search> > <div id=container> > <ytd-two-column-search-results-renderer> > <div id=primary> > <ytd-section-list-renderer> > <div id=contents> > <ytd-item-section-renderer id=search-organic-section> > <div id=contents> > <ytd-video-renderer id=search-organic-1>
PASS stub tree models the ticket's ad tiles and negative controls
INFO stylesheet rules: 17
PASS adBlocking=true injects one stylesheet that parses and covers every ad rule
INFO ad-cell wrapper: marker=true hidden_by=".safeblock-hidden-tile"
INFO ad-cell inner: ad-slot hidden_by="ytd-ad-slot-renderer" in-feed hidden_by="ytd-in-feed-ad-layout-renderer" sparkles hidden_by="ytd-promoted-sparkles-web-renderer" img hidden_by="ytd-promoted-sparkles-web-renderer"
PASS ad.jpg-shaped tile is hidden at the OUTER ytd-rich-item-renderer (no empty cell)
INFO rich-section ad tile: marker=true hidden_by=".safeblock-hidden-tile"
PASS ytd-rich-section-renderer ad tile is hidden at the section level
INFO watch sidebar ad hidden_by="ytd-compact-promoted-video-renderer"
INFO search text ad hidden_by="ytd-promoted-sparkles-text-search-renderer"
INFO masthead ad hidden_by="#masthead-ad"
INFO player-ads hidden_by="#player-ads"
PASS watch-page and search promoted units are hidden by their own rules
INFO control ordinary grid video card (ytd-rich-item-renderer): hidden_by=null marker=false
INFO control ordinary video renderer: hidden_by=null marker=false
INFO control real grid card (ytd-rich-item-renderer > #content > ytd-rich-grid-media): hidden_by=null marker=false
INFO control merch shelf: hidden_by=null marker=false
INFO control rich-section holding an ordinary shelf: hidden_by=null marker=false
INFO control ordinary shelf: hidden_by=null marker=false
INFO control shelf's own grid cell: hidden_by=null marker=false
INFO control plain ytd-video-renderer in a #content: hidden_by=null marker=false
INFO control second plain video: hidden_by=null marker=false
INFO control watch page related video: hidden_by=null marker=false
INFO sweep <ytd-video-renderer>: 3 element(s), none matched by a rule
INFO sweep <ytd-merch-shelf-renderer>: 1 element(s), none matched by a rule
INFO sweep <ytd-rich-grid-media>: 1 element(s), none matched by a rule
INFO sweep <ytd-shelf-renderer>: 1 element(s), none matched by a rule
INFO sweep <ytd-compact-video-renderer>: 1 element(s), none matched by a rule
INFO sweep <ytd-rich-grid-renderer>: 1 element(s), none matched by a rule
INFO sweep #content: 5 element(s), none matched by a rule
INFO sweep #primary: 2 element(s), none matched by a rule
INFO sweep #related: 1 element(s), none matched by a rule
INFO sweep #items: 1 element(s), none matched by a rule
INFO marker set: ["<ytd-rich-item-renderer id=ad-cell>","<ytd-rich-section-renderer id=rich-section-ad>","<ytd-item-section-renderer id=search-ad-section>"]
PASS negative controls are NOT hidden and carry no marker class
INFO observer target=<div id=movie_player> options={"childList":true,"subtree":true,"attributes":true,"attributeFilter":["class"]}
PASS observer behaviour: one observer on #movie_player, childList+subtree+attributes[class]
INFO console calls during coverage scenario: 0
PASS no console output anywhere during the run (no page-data logging)
INFO marker class writes during boot pass: 3
INFO flush #1 deliveries=1 timers created=1 delay=250
INFO class writes after the debounced pass: 3 (boot 3)
INFO flush #2 deliveries=0 timers created=1
PASS feedback loop settles: a mutation pass converges and creates no further timers
INFO off-boot: style=false markers=0 observers=0 timers=0 docListeners=0 windowListeners=0 storageListeners=1
INFO toggle-on: style=true markers=<ytd-rich-item-renderer id=ad-cell>,<ytd-rich-section-renderer id=rich-section-ad>,<ytd-item-section-renderer id=search-ad-section> observers=1 docListeners=1 windowListeners=1
PASS gating: toggle on -> style + markers + observer + nav listeners return
INFO toggle-off: pendingTimersBefore=1 pendingTimersAfter=0 style=false markers=0 observers connected=0 docListeners=0 windowListeners=0
PASS gating: toggle off -> style removed AND marker class stripped from every wrapper
INFO toggle-on#2: style=true markers=<ytd-rich-item-renderer id=ad-cell>,<ytd-rich-section-renderer id=rich-section-ad>,<ytd-item-section-renderer id=search-ad-section>
PASS gating: toggle on again -> style and markers restored
PASS gating: adBlocking=false at boot -> no style, no marker, no observer, no timer

14 checks passed
[exit code: 0]
```

What this proves, check by check:

* **Outer wrapper, not just the inner renderer.** `#ad-cell` (`ytd-rich-item-renderer`) carries the
  marker and is itself matched by `.safeblock-hidden-tile { display: none !important; }`, so the grid
  cell collapses and no empty tile is left. The inner `ytd-ad-slot-renderer`,
  `ytd-in-feed-ad-layout-renderer`, `ytd-promoted-sparkles-web-renderer` and the `img` inside it are all
  hidden as well, so the card cannot paint either way.
* **Rich-section tile.** `#rich-section-ad` (`ytd-rich-section-renderer`) is marked and hidden.
  The marker set is exactly three ad-only wrappers: `#ad-cell`, `#rich-section-ad`, and the search text
  ad's own ad-only `ytd-item-section-renderer` (`#search-ad-section`). Nothing else in the tree is
  marked.
* **Negative controls.** Nine controls (ordinary grid cell + `ytd-video-renderer` card, a real
  `ytd-rich-grid-media` card, merch shelf, organic rich-section + shelf, shelf's own cell, both search
  organic results, watch-page related video) report `hidden_by=null marker=false`. Structural sweeps
  over `<ytd-video-renderer>` (3), `<ytd-merch-shelf-renderer>` (1), `<ytd-rich-grid-media>` (1),
  `<ytd-shelf-renderer>` (1), `<ytd-compact-video-renderer>` (1), `<ytd-rich-grid-renderer>` (1) and the
  ids `#content` (4), `#primary` (2), `#related`, `#items` confirm **no injected rule matches any of
  them** — this is a tree sweep, not a re-statement of the selector list.
* **Idempotent marking.** Boot writes the marker class exactly 3 times, one per ad wrapper; the
  debounced pass that follows the marking mutations writes **zero** further classes, and a second
  mutation flush after settling delivers 0 records and creates 0 timers. The observer feedback loop
  dies out instead of spinning.
* **Gating.** Off at boot: no style, no marker, no observer, no timer, no nav listener, one passive
  `storage.onChanged` listener (by design). Toggle on: style + three markers + observer + both nav
  listeners return. Toggle off: style gone (`<head>` emptied), **0** elements still carrying
  `safeblock-hidden-tile`, observer disconnected, both nav listeners detached, pending 250 ms debounce
  timer cleared.

#### 2.2 Negative control with teeth — `node .verify/qa_tiles_dom.js --script .verify/old_youtube.js` (exit 1; excerpt — the trailing summary repeats the failures)

The pre-change script had to be taken from `HEAD~1`: the ticket's literal
`git show HEAD:content/youtube.js` now returns the **post-change** file because the change is committed.

```
$ git show HEAD:content/youtube.js | sha256sum; sha256sum content/youtube.js
44008004ff5d2cc9b4c516bd57c9811de2ffbde20462ffc141b1217aefb71fb3  -
44008004ff5d2cc9b4c516bd57c9811de2ffbde20462ffc141b1217aefb71fb3  content/youtube.js

$ git show HEAD~1:content/youtube.js > .verify/old_youtube.js   # 322 lines, 678242a5…
$ node .verify/qa_tiles_dom.js --script .verify/old_youtube.js
FAIL adBlocking=true injects one stylesheet that parses and covers every ad rule - stylesheet is missing ad rules: ytd-compact-promoted-video-renderer, ytd-promoted-sparkles-text-search-renderer, ytd-search-pyv-renderer
FAIL ad.jpg-shaped tile is hidden at the OUTER ytd-rich-item-renderer (no empty cell) - outer ytd-rich-item-renderer (#ad-cell) has no safeblock-hidden-tile marker
FAIL ytd-rich-section-renderer ad tile is hidden at the section level - outer ytd-rich-section-renderer (#rich-section-ad) has no marker
FAIL watch-page and search promoted units are hidden by their own rules - ytd-compact-promoted-video-renderer is not hidden
FAIL negative controls are NOT hidden and carry no marker class - #ad-cell (feed ad tile) missing from marker set
FAIL feedback loop settles: a mutation pass converges and creates no further timers - marked tiles produced no observable mutation - the flush is vacuous
FAIL gating: toggle on -> style + markers + observer + nav listeners return - expected 3 marked ad-only wrappers after toggle-on, got 0
FAIL gating: toggle on again -> style and markers restored - expected 3 marked ad-only wrappers after second toggle-on, got 0
8 check(s) failed
[exit code: 1]
```

Key evidence that the old script leaves the outer tile visible:

```
INFO stylesheet rules: 13
INFO ad-cell wrapper: marker=false hidden_by=null
INFO rich-section ad tile: marker=false hidden_by=null
INFO marker set: []
```

The same harness therefore distinguishes the two scripts: green (exit 0) on `HEAD`, red (exit 1, 8
failures) on `HEAD~1`. The negative control is not vacuous, and the old script reproduces the reported
bug (outer wrapper visible ⇒ blank grid cell).

#### 2.3 Static review — `node .verify/qa_tiles_static.js` (exit 0, 10 checks passed)

```
HIDE_SELECTORS (16): ["#player-ads",".ytp-ad-overlay-container","ytd-display-ad-renderer",".ytp-ad-module","ytd-ad-slot-renderer","ytd-in-feed-ad-layout-renderer","ytd-promoted-sparkles-web-renderer","ytd-promoted-video-renderer","ytd-compact-promoted-video-renderer","ytd-promoted-sparkles-text-search-renderer","ytd-search-pyv-renderer","ytd-companion-slot-renderer","ytd-banner-promo-renderer","ytd-statement-banner-renderer","ytd-brand-video-shelf-renderer","#masthead-ad"]
TILE_WRAPPER_TAGS (4): ["ytd-rich-item-renderer","ytd-rich-section-renderer","ytd-rich-grid-media","ytd-item-section-renderer"]
INFO changed paths: ["content/youtube.js"]
INFO diffstat: content/youtube.js | 153 +++++++++++++++++++++++++++++++++++++++++++++++++++--
 1 file changed, 150 insertions(+), 3 deletions(-)
PASS only content/youtube.js changed between HEAD~1 and HEAD
INFO eval/new Function occurrences: 0
PASS no eval / new Function / dynamic code in content/youtube.js
INFO fetch/XMLHttpRequest/WebSocket/importScripts/sendBeacon occurrences: 0
PASS no remote fetch or network API in content/youtube.js
INFO console.* occurrences: 0
PASS no console logging of page data
INFO forbidden selectors ["ytd-video-renderer","ytd-merch-shelf-renderer","ytd-rich-grid-media","*"] absent from HIDE_SELECTORS
PASS HIDE_SELECTORS contains no first-party content selector
INFO :has( occurrences: 0; 4 wrapper tags are collapsed in JS instead
PASS no :has( parent selector anywhere in the file
INFO setTimeout: new=1 pre-change=1
INFO setInterval: new=0 pre-change=0
INFO requestAnimationFrame: new=0 pre-change=0
INFO clearTimeout: new=1 pre-change=1
INFO clearInterval: new=0 pre-change=0
INFO DEBOUNCE_MS: 250
PASS no new timers or polling versus the pre-change script
INFO addEventListener(: new=0 pre-change=0
INFO removeEventListener(: new=0 pre-change=0
INFO document/window[method]( registration site: new=2 pre-change=2
INFO yt-navigate-finish listener: new=1 pre-change=1
INFO popstate listener: new=1 pre-change=1
INFO storage.onChanged.addListener: new=2 pre-change=2
PASS no new event listeners versus the pre-change script
INFO observe options: childList: true, subtree: true, attributes: true, attributeFilter: ["class"]
PASS MutationObserver wiring is byte-identical to the pre-change script
INFO node --check content/youtube.js: exit 0
PASS content/youtube.js still parses (node --check)

10 static checks passed
[exit code: 0]
```

Diff shape: 150 insertions, 3 deletions in one file — marker plumbing (`hasTileMarker`/`addTileMarker`/
`removeTileMarker`/`isTileWrapper`/`nearestTileWrapper`/`containsAdRenderer`/`hideAdTiles`/
`stripTileMarkers`), the `TILE_*` constants, three added `HIDE_SELECTORS` entries, the `STYLE_SELECTORS`
rule list, one `hideAdTiles()` call in `runChecks()`, `stripTileMarkers()` in `stop()`, and comments.
No dead code, no debug output, no unrelated refactor, no new timer, interval, `requestAnimationFrame`,
listener or observer option.

#### 2.4 Extra probe — `node .verify/qa_tiles_section_probe.js` (exit 1; excerpt — the trailing summary repeats the two failures)

```
INFO section: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-search> > <div id=container> > <ytd-two-column-search-results-renderer> > <div id=primary> > <ytd-section-list-renderer> > <div id=contents> > <ytd-item-section-renderer id=search-mixed-section>
INFO ad hidden_by="ytd-promoted-sparkles-text-search-renderer"
INFO organic result <ytd-video-renderer id=search-organic-1>: hidden_by=".safeblock-hidden-tile" marker_on_section=true
INFO organic result <ytd-video-renderer id=search-organic-2>: hidden_by=".safeblock-hidden-tile" marker_on_section=true
FAIL P1 search: promoted ad hidden without hiding the organic results in the same section - first-party organic result <ytd-video-renderer id=search-organic-1> is hidden (section marked: true)
INFO section: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-browse> > <ytd-two-column-browse-results-renderer> > <div id=primary> > <ytd-rich-grid-renderer> > <div id=contents> > <ytd-rich-section-renderer id=rich-section-ad>
INFO organic shelf hidden_by=".safeblock-hidden-tile" section marker=true
FAIL P2 rich section: ad tile hidden without hiding an organic shelf in the same section - first-party shelf in the same rich section is hidden (section marked: true)
INFO P3 ad anchor nested inside ytd-rich-grid-media:
INFO   marker on ytd-rich-grid-media=true
INFO   outer ytd-rich-item-renderer hidden_by=null
DEMONSTRATED P3: the walk stops at ytd-rich-grid-media, so the outer grid cell is left visible (blank cell)

2 probe case(s) failed
[exit code: 1]
```

#### 2.5 Packaging state — `python3 .verify/qa_tiles_artifacts.py` (exit 0, reported STALE)

```
source content/youtube.js: bytes=13934 sha256=44008004ff5d2cc9b4c516bd57c9811de2ffbde20462ffc141b1217aefb71fb3
source has hideAdTiles(): True | has safeblock-hidden-tile: True
zip content/youtube.js: bytes=8713 sha256=678242a5df6ddaddbabeb7be9d4e8c2c9a2604b4fb10525b7a60f3000625f61d
zip has hideAdTiles(): False | has safeblock-hidden-tile: False
zip matches source: False
zip other entries: compared=17 mismatching=['content/youtube.js', 'manifest.json']
bundle heads: 331517e8bf98fd30009d0f2d24e88c617952ff85 refs/heads/main
bundle refs/heads/main: 331517e8bf98fd30009d0f2d24e88c617952ff85
bundle main:content/youtube.js: bytes=8713 sha256=678242a5df6ddaddbabeb7be9d4e8c2c9a2604b4fb10525b7a60f3000625f61d
bundle has hideAdTiles(): False
bundle matches source: False

RESULT: STALE -> zip content/youtube.js is stale; bundle refs/heads/main 331517e predates the change
[exit code: 0]
```

The zip entry and the bundle's `main` are byte-identical to the **pre-change** script
(`678242a5…`, 8713 bytes = `HEAD~1`'s file), i.e. the whole-tile fix is absent from both. The zip also
predates the change (19:11 vs. source 19:19) and the bundle's `refs/heads/main` is two commits behind
`HEAD` (`331517e` = `HEAD~2`).

#### 2.6 Broader checks re-run after the change

```
$ node .verify/check_scope.js            -> exit 0 (8 PASS lines)
$ node .verify/check_resource_types.js   -> exit 0 (12 PASS lines)
$ node .verify/check_amo_manifest.js     -> exit 0 (6 PASS lines)
$ node .verify/check_youtube_feed.js     -> exit 0 (8 PASS lines)
$ python3 -m json.tool manifest.json rules/ads_trackers.json rules/adult_filter.json  -> 3/3 exit 0
$ node --check content/youtube.js lib/compat.js lib/settings.js lib/rules.js popup/popup.js \
    options/options.js .verify/qa_tiles_lib.js .verify/qa_tiles_dom.js \
    .verify/qa_tiles_static.js .verify/qa_tiles_section_probe.js   -> 10/10 exit 0
```

(The Developer's `.verify/dev_youtube_tile.js` was **not** used as evidence; it is not part of the
results above.)

### 3. Defects

Numbered within this addendum.

| ID | Severity | File:line | Problem | Evidence | Fix |
|---|---|---|---|---|---|
| **DEF-1** | **High** (browser-unverified) | `content/youtube.js:54-59` (`TILE_WRAPPER_TAGS`), `:255-266`, `:268-277`, `:282-293` | The wrapper walk stops at the *nearest* tag in `TILE_WRAPPER_TAGS`, which includes two **container** tags: `ytd-item-section-renderer` (search-results list) and `ytd-rich-section-renderer`. `containsAdRenderer()` keeps the marker whenever the container holds any ad renderer, so a container that holds an ad **and** first-party items is hidden in full. | `node .verify/qa_tiles_section_probe.js` → `FAIL P1` (organic search results hidden) and `FAIL P2` (organic shelf hidden), exit 1 | Drop the container tags, or only mark a container when it contains no first-party content (`ytd-video-renderer`, `ytd-rich-grid-media`, `ytd-compact-video-renderer`, `ytd-shelf-renderer`). Filed as `tkt_582388e8-6c7d-404a-8120-3de46005d079` (Developer, High). |
| **DEF-2** | Medium | `safeblock-extension.zip` → `content/youtube.js:26-70` | Distributable zip still ships the pre-change `content/youtube.js`: no `hideAdTiles()`, no `TILE_MARKER_CLASS`, no marker rule, three missing ad selectors. Installers get no whole-tile fix at all. | §2.5 (`zip matches source: False`, sha `678242a5…` = `HEAD~1`) | Rebuild the zip from the post-change tree and verify the entry sha256 equals `44008004…`. Covered by `tkt_a4e5d20e-c281-417d-b734-b511c3869804` (Release Engineer). |
| **DEF-3** | Low | `safeblock-main.bundle` → `refs/heads/main 331517e` | Git bundle points at `HEAD~2` and carries the old 8713-byte script. It becomes correct as soon as a bundle is rebuilt from the post-change history. | §2.5 (`bundle main:content/youtube.js sha256: 678242a5…`) | Rebuild the bundle from `main` after the change; verify `git show refs/heads/main:content/youtube.js` sha256 is `44008004…`. Same ticket as DEF-2. |

Not a defect, but recorded because the artifact check surfaced it: the zip's `manifest.json` is
`"version": "0.1.0"` while the working tree now says `0.1.1`. The working tree change
(`M manifest.json`, one line, unstaged, mtime 19:25) appeared **during** this verification and was
**not** made by QA — see §7. It is outside the change under test and does not affect any verdict here.

### 4. Firefox-113 reasoning for avoiding `:has(` — I agree

`manifest.json` declares `browser_specific_settings.gecko.strict_min_version = "113.0"` (verified with
`node -e 'const m=require("./manifest.json"); …'`), and `:has()` only shipped in Firefox 121. On
Firefox 113–120 the whole rule containing `:has(...)` is dropped by the CSS parser, so a
`:has()`-based collapse would not degrade to "hides the inner card but leaves the cell" — it would
not hide anything at all on those versions. The JS walk plus a class-based rule has no such cliff, and
the cost is bounded (`MAX_WRAPPER_DEPTH = 16`, one anchor query per selector, measured 3 class writes at
boot and 0 on the following pass). The comment at `content/youtube.js:186-193` is accurate.

The trade-off I would flag is not Firefox support but *which* tags the walk may stop at — that is DEF-1.

### 5. Residual risks / not verified

1. **No browser, no live YouTube.** Every statement above comes from a stub tree modeled on the
   renderer names in the ticket and in `content/youtube.js`. Shadow DOM, renamed tags, attribute-level
   selectors and real ad markup variants were not exercised. A Chrome + Firefox smoke test on the home
   feed, a watch page and `youtube.com/results` is still required.
2. **DEF-1's real-world trigger is unverified.** The stub shows the mechanism (a container with an ad
   plus first-party items is hidden wholesale). Whether live YouTube really puts the search promoted
   unit in the same `ytd-item-section-renderer` as the organic results needs a live check; if it does,
   the symptom is "all search results disappear", which is worse than the ad it fixes.
3. **`ytd-rich-grid-media` in `TILE_WRAPPER_TAGS`** (probe P3): if an ad anchor is ever nested inside a
   real grid card, the walk stops at the card and the outer `ytd-rich-item-renderer` cell stays
   visible — the exact blank-cell symptom this change fixes. Low severity (markup-dependent), included
   in DEF-1's ticket.
4. **Marker pruning depends on a pass being scheduled.** A recycled `ytd-rich-item-renderer` is
   un-marked by the next `hideAdTiles()` pass, and the observer watches `#movie_player` when it exists
   (else `<body>`), so on a page with a player, feed mutations are not what triggers the pass. Verified
   only in the stub; a stale marker would show as a hidden first-party tile.
5. **`ytd-banner-promo-renderer` / `ytd-statement-banner-renderer` / `ytd-brand-video-shelf-renderer`**
   can carry YouTube's own (non-paid) promos. That predates this change and matches the earlier
   ticket's requested list; still a product trade-off.
6. **One passive `storage.onChanged` listener** stays registered while ad blocking is off, by design.
   Everything else is detached by `stop()` (verified in §2.1).
7. **Artifacts** (DEF-2/DEF-3) are stale; QA did not rebuild them.

### 6. Acceptance criteria mapping

1. Dated addendum with one PASS/FAIL row per check and the exact command — **met** (§1, 15 rows).
2. Stub evidence that the ad.jpg tile is hidden at the outer `ytd-rich-item-renderer` and that the
   `ytd-rich-section-renderer` ad tile is likewise — **met** (§2.1: `marker=true
   hidden_by=".safeblock-hidden-tile"` for both, plus inner-renderer proof).
3. Negative controls explicitly shown NOT hidden — **met** (§2.1: nine `hidden_by=null marker=false`
   controls and eight structural sweeps).
4. Negative-control run against the pre-change script fails — **met** (§2.2: exit 1, 8 failures, outer
   wrapper visible in the old script). Note the command uses `HEAD~1`, not `HEAD`, and §2.2 shows why.
5. Gating rows (off at boot; toggle off strips style **and** markers; toggle on restores both) —
   **met** (§2.1, rows 8–10).
6. Artifact staleness stated as a defect with severity, and the recommendation distinguishes source
   from artifacts — **met** (§3 DEF-2/DEF-3; §8).
7. Every quoted command was actually run with its exit code; nothing unrun is marked PASS — **met**;
   the browser smoke test is listed as *not verified* (§5.1) rather than as a pass.

### 7. QA self-review

* **Tracked files changed by QA:** `QA_REPORT.md` only (this addendum). `content/youtube.js`,
  `manifest.json`, `rules/*`, `popup/*`, `options/*` were **not** touched by QA.
* **Out-of-scope working-tree change present during this run:** `git status --porcelain` shows
  ` M manifest.json` — a one-line unstaged `"version": "0.1.0"` → `"0.1.1"` bump with mtime 19:25,
  which appeared while this verification was running and was not authored by QA. It is left untouched
  and is unrelated to the change under test (`git diff HEAD~1 HEAD` still contains only
  `content/youtube.js`). Whoever owns it must fold it into the Release Engineer rebuild, or the
  artifact version will not match the manifest.
* **QA-added files (all gitignored scratch):** `.verify/qa_tiles_lib.js` (stub DOM + real selector
  matcher + tree fixtures), `.verify/qa_tiles_dom.js` (main harness), `.verify/qa_tiles_static.js`
  (static review), `.verify/qa_tiles_section_probe.js` (DEF-1 probe), `.verify/qa_tiles_artifacts.py`
  (artifact comparison), plus `.verify/old_youtube.js`, `.verify/zip_manifest.json` and the
  `out_*.txt` captures.
* **Reproduction, in order:**
  `node .verify/qa_tiles_dom.js` (expect exit 0);
  `git show HEAD~1:content/youtube.js > .verify/old_youtube.js && node .verify/qa_tiles_dom.js --script .verify/old_youtube.js`
  (expect exit 1);
  `node .verify/qa_tiles_static.js` (expect exit 0);
  `node .verify/qa_tiles_section_probe.js` (expect exit 1 — DEF-1);
  `python3 .verify/qa_tiles_artifacts.py` (expect `RESULT: STALE`).
* **Self-review of my own harness:** the matcher refuses `:has(`/`>` instead of faking a match; the
  flush is proven non-vacuous (`assert(deliveries >= 1, …)`, which is exactly the assertion that fails
  on the old script); the negative-control run is green on `HEAD` and red on `HEAD~1`; the
  `ytd-item-section-renderer` sweep entry was removed from the *first-party* list only because that tag
  is an intentional wrapper target (its behaviour is covered by DEF-1 instead). One harness bug was
  found and fixed during this run: `content/youtube.js` was being evaluated twice per env, which
  double-counted observers and listeners; after the fix the counts are 1 observer / 1 storage listener.

### 8. Recommendation

* **Source change (`content/youtube.js` @ `2a48baf`): PASS on the requested behaviour, but DO NOT SHIP
  as-is.** The whole-tile fix works for the ad.jpg home-feed case and for the rich-section ad tile; all
  seven requested checks pass and the negative control fails on the old script as required. However
  DEF-1 (High) means the same pass can hide first-party search results and shelves. It is a small,
  local fix (`tkt_582388e8-6c7d-404a-8120-3de46005d079`) — do it before this reaches users.
* **Packaged artifacts: DO NOT SHIP.** `safeblock-extension.zip` (DEF-2, Medium) and
  `safeblock-main.bundle` (DEF-3, Low) still contain the pre-change 8713-byte script; the whole-tile fix
  is simply not in them. Rebuild after DEF-1 is fixed, under
  `tkt_a4e5d20e-c281-417d-b734-b511c3869804`, and re-run
  `python3 .verify/qa_tiles_artifacts.py` until it prints `RESULT: MATCH`.
* **Not a ship gate, but required before release:** the manual Chrome + Firefox smoke test on the home
  feed, a watch page and `youtube.com/results` (this environment cannot run it).

## Addendum 2 — 2026-11-24 — DEF-1 re-verification: container wrappers must not hide organic results

Ticket: `tkt_e4756f40-b2bd-4e62-8b79-06a982b92c87` (QA re-verification before the Release Engineer repackages)
Fix under test: `tkt_582388e8-6c7d-404a-8120-3de46005d079` (Developer, closes **DEF-1** from the addendum above),
committed as `602c7e2ec6bcdc563e8d307d0e638d7251d9eadd "fix"` (SafeBlock Release Engineer, 2026-11-24 19:35).
The pre-fix script is **`2a48baf3115cfa1fb3a515ce74ea5c679751d285`** (`HEAD~1`), not `HEAD`.
Environment: Linux, Node v22.23.5, Python 3.12.3, workspace `/home/agentroost/safeblock`, working tree clean at
`602c7e2` when the runs below were made.
Method: **QA's own** harnesses (`.verify/qa_tiles_*`), not the Developer's `.verify/dev_*.js`. They boot the real
`lib/compat.js` + `lib/settings.js` + `content/youtube.js` chain in `node:vm` against a stub YouTube tree and
evaluate the injected stylesheet by real selector matching (tag / `#id` / `.class` / descendant); the matcher throws
on `:has(`, `>`, `+`, `~` and attribute selectors rather than faking a match. **No browser is available in this
environment, so nothing below is a live-YouTube result — the live-browser gap is not verified (§5.1).**

**Verdict: PASS for the DEF-1 source fix.** The four reported shapes behave correctly on the current source, the
probe that failed before the fix now passes, the negative control still fails on the pre-fix script, and gating,
pruning and hygiene are intact. Two things are **not** clean and neither is caused by the fix itself:
DEF-2/DEF-3 (the packaged zip and bundle) are still stale and must be rebuilt by the Release Engineer, and one
**new Low defect (DEF-4)** was found — the container guard is an allowlist of five renderers, so a container holding
an ad plus a first-party renderer *outside* that list is still hidden in full (§4).

### 1. PASS/FAIL table

| # | Check | Command actually run | Observed output | Verdict |
|---|---|---|---|---|
| 1 | Probe exits 0 on the current source (it exited 1 with `FAIL P1/P2` before the fix) | `node .verify/qa_tiles_section_probe.js` | exit **0**, `9 probe case(s) passed` (§2.1) | **PASS** |
| 2 | P1 — `ytd-item-section-renderer` holding an ad + organic results is **not** hidden; organics visible | same command | `PASS P1 search: …`; `organic … hidden_by=null marker_on_section=false` (§2.1) | **PASS** |
| 3 | P2 — `ytd-rich-section-renderer` holding an ad + a first-party shelf is **not** hidden | same command | `PASS P2 rich section: …`; `section marker=false shelf hidden_by=null ad hidden_by="ytd-ad-slot-renderer"` (§2.1) | **PASS** |
| 4 | The ad renderer inside those containers is still hidden **by its own selector** | same command | `ad hidden_by="ytd-promoted-sparkles-text-search-renderer"` (P1), `ad hidden_by="ytd-ad-slot-renderer"` (P2) | **PASS** |
| 5 | A single-cell `ytd-rich-item-renderer` holding only an ad is still hidden in full (no empty cell) | same command | `PASS N3 …`; `cell marker=true cell hidden_by=".safeblock-hidden-tile"` (§2.1) | **PASS** |
| 6 | New stub case (1): item-section, 1 ad + 3 organic `ytd-video-renderer` → organics visible, ad hidden by own rule, container unmarked | same command | `PASS N1 …`; three `organic … hidden_by=null`, `section marker=false` (§2.1) | **PASS** |
| 7 | New stub case (2): rich-section, ad + first-party shelf → same | same command | `PASS N2 …`; `shelf hidden_by=null section marker=false` (§2.1) | **PASS** |
| 8 | New stub case (3): single-cell item-renderer, ad only → fully hidden, no empty cell | same command | `PASS N3 …` (§2.1) | **PASS** |
| 9 | New stub case (4): cell holding an ad **and** a first-party card — record what happens, judge it | same command | `PASS N4 …`: the whole cell is hidden, so the card sharing it is hidden too; the affected set inside `#contents` is exactly the two ad-bearing cells + the ad-only section, no organic cell touched → **acceptable** (§2.1, §3.1) | **PASS** (judged acceptable) |
| 10 | Stale-marker pruning on a recycled node | same command | `PASS N5 …`: `marker before recycle=true after pass=false new card hidden_by=null` (§2.1) | **PASS** |
| 11 | Gating re-check with the new container logic: off at boot / toggle off / toggle on | `node .verify/qa_tiles_section_probe.js`; `node .verify/qa_tiles_dom.js` | `PASS N6 …` + the four `gating:` rows of the dom harness (§2.4) | **PASS** |
| 12 | Observer-target limitation re-checked (measured, not an assertion) | `node .verify/qa_tiles_section_probe.js` | `DEMONSTRATED N7: feed mutations do not reach a player-scoped observer; the container keeps its boot-time marker until some other trigger schedules a pass` (§2.5) | **DOCUMENTED — residual risk L-1 (Low, pre-existing)** |
| 13 | `node .verify/qa_tiles_dom.js` exits 0 on the current source | `node .verify/qa_tiles_dom.js` | exit **0**, `15 checks passed` (§2.2) | **PASS** |
| 14 | Negative control against the **pre-fix** script exits 1 (harness still has teeth) | `node .verify/qa_tiles_dom.js --script .verify/prefix_youtube.js` | exit **1**, `1 check(s) failed` — `the ytd-item-section-renderer holding organic results was marked` (§2.2) | **PASS** (control fails as required) |
| 15 | Negative control against the older pre-whole-tile script still exits 1 | `node .verify/qa_tiles_dom.js --script .verify/old_youtube.js` | exit **1**, `9 check(s) failed` (§2.2) | **PASS** |
| 16 | `node .verify/qa_tiles_static.js` exits 0; diff review of the DEF-1 fix only | `node .verify/qa_tiles_static.js` | exit **0**, `14 static checks passed` (§2.3) | **PASS** |
| 17 | Static review itself has teeth (the DEF-1 checks fail on the pre-fix script) | `node .verify/qa_tiles_static.js --script .verify/prefix_youtube.js` | exit **1**, `4 static check(s) failed` (§2.3) | **PASS** |
| 18 | Diff of the fix touches no product source except `content/youtube.js` | `node .verify/qa_tiles_static.js`; `git diff --name-only 2a48baf 602c7e2` | `changed paths in fix commit: ["QA_REPORT.md","README.md","content/youtube.js","manifest.json"]`; `changed paths under content/ lib/ popup/ options/ rules/ or manifest.json: ["content/youtube.js","manifest.json"]` (§2.3) | **PASS** |
| 19 | `TILE_CONTAINER_TAGS` still contains `ytd-rich-section-renderer` + `ytd-item-section-renderer`; the walk no longer marks a container holding first-party content; `ytd-rich-grid-media` gone from the wrapper tags | same command | `TILE_CONTAINER_TAGS (2): ["ytd-rich-section-renderer","ytd-item-section-renderer"]`; `TILE_WRAPPER_TAGS (3)` without `ytd-rich-grid-media`; `shouldHideTile` body dumps `isTileContainer` + `!containsFirstPartyContent` (§2.3) | **PASS** |
| 20 | No new timers/polling, `eval`, remote fetch or `:has(` introduced | same command | `setTimeout: new=1 pre-fix=1`, `setInterval: new=0 pre-fix=0`, `requestAnimationFrame: new=0 pre-fix=0`; `eval/new Function: 0`; `fetch/…: 0`; `:has( occurrences: 0` (§2.3) | **PASS** |
| 21 | Packaging state: zip / bundle vs current source | `python3 .verify/qa_tiles_artifacts.py` | exit 0 (compares, does not assert) — `RESULT: STALE …`; zip `manifest.json` still `"version": "0.1.0"` (§2.6) | **FAIL — DEF-2 (Medium), DEF-3 (Low) still open** |
| 22 | Broader regressions re-run | `node .verify/check_scope.js`; `check_resource_types.js`; `check_amo_manifest.js`; `check_youtube_feed.js` | exit 0 each; `8 / 12 / 6 / 8` PASS lines, 0 FAIL (§2.7) | **PASS** |
| 23 | JSON validity after the change | `python3 -m json.tool manifest.json` ×1 and `rules/ads_trackers.json`, `rules/adult_filter.json` | 3/3 exit 0 (§2.7) | **PASS** |
| 24 | `node --check` batch | `node --check` on 6 product files + 4 QA harness files | `ok=10 bad=0` (§2.7) | **PASS** |
| 25 | New defect search (containers with a first-party renderer outside the allowlist) | `node .verify/qa_tiles_section_probe.js` | `DEMONSTRATED N8 (DEF-4): a container holding an ad plus a ytd-channel-renderer is still hidden in full` (§2.5) | **DEFECT — DEF-4 (Low)** |

### 2. Commands and verbatim output

#### 2.1 Probe — `node .verify/qa_tiles_section_probe.js` (exit 0, 9 probe case(s) passed)

```
$ node .verify/qa_tiles_section_probe.js
INFO section: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-search> > <div id=container> > <ytd-two-column-search-results-renderer> > <div id=primary> > <ytd-section-list-renderer> > <div id=contents> > <ytd-item-section-renderer id=search-mixed-section>
INFO ad hidden_by="ytd-promoted-sparkles-text-search-renderer"
INFO organic result <ytd-video-renderer id=search-organic-1>: hidden_by=null marker_on_section=false
INFO organic result <ytd-video-renderer id=search-organic-2>: hidden_by=null marker_on_section=false
PASS P1 search: promoted ad hidden without hiding the organic results in the same section
INFO section: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-browse> > <ytd-two-column-browse-results-renderer> > <div id=primary> > <ytd-rich-grid-renderer> > <div id=contents> > <ytd-rich-section-renderer id=rich-section-ad>
INFO marker at boot=true observer deliveries=0 timers fired by yt-navigate-finish=1
INFO after re-evaluation: section marker=false shelf hidden_by=null ad hidden_by="ytd-ad-slot-renderer"
PASS P2 rich section: ad tile hidden without hiding an organic shelf in the same section
INFO marker on ytd-rich-grid-media=false outer cell marker=true outer cell hidden_by=".safeblock-hidden-tile"
PASS P3 ad anchor nested inside ytd-rich-grid-media collapses the OUTER ytd-rich-item-renderer
INFO section: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-search> > <div id=container> > <ytd-two-column-search-results-renderer> > <div id=primary> > <ytd-section-list-renderer> > <div id=contents> > <ytd-item-section-renderer id=n1-mixed-section>
INFO section marker=false hidden_by=null
INFO ad hidden_by="ytd-promoted-sparkles-text-search-renderer"
INFO organic <ytd-video-renderer id=n1-organic-1> hidden_by=null
INFO organic <ytd-video-renderer id=n1-organic-2> hidden_by=null
INFO organic <ytd-video-renderer id=n1-organic-3> hidden_by=null
PASS N1 ytd-item-section-renderer: 1 ad + 3 organic results -> organics visible, ad hidden by its own rule, container unmarked
INFO section: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-browse> > <ytd-two-column-browse-results-renderer> > <div id=primary> > <ytd-rich-grid-renderer> > <div id=contents> > <ytd-rich-section-renderer id=n2-mixed-rich-section>
INFO section marker=false hidden_by=null
INFO shelf hidden_by=null ad hidden_by="ytd-ad-slot-renderer"
PASS N2 ytd-rich-section-renderer: ad + first-party shelf -> shelf visible, ad hidden by its own rule, section unmarked
INFO cell: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-browse> > <ytd-two-column-browse-results-renderer> > <div id=primary> > <ytd-rich-grid-renderer> > <div id=contents> > <ytd-rich-item-renderer id=ad-cell>
INFO cell marker=true cell hidden_by=".safeblock-hidden-tile" inner ad hidden_by="ytd-ad-slot-renderer"
PASS N3 single-cell ytd-rich-item-renderer holding only an ad -> fully hidden, no empty cell
INFO cell: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-browse> > <ytd-two-column-browse-results-renderer> > <div id=primary> > <ytd-rich-grid-renderer> > <div id=contents> > <ytd-rich-item-renderer id=fp-video-1>
INFO cell marker=true cell hidden_by=".safeblock-hidden-tile" first-party card hidden_by=".safeblock-hidden-tile" ad hidden_by="ytd-ad-slot-renderer"
INFO sibling cells: ad-cell marker=true other organic cell hidden_by=null
INFO marked nodes inside #contents: ["<ytd-rich-item-renderer id=ad-cell>","<ytd-rich-item-renderer id=fp-video-1>","<ytd-rich-section-renderer id=rich-section-ad>"]
PASS N4 a single cell holding an ad + a first-party card hides the whole cell, siblings untouched (judged acceptable)
INFO marker before recycle=true after pass=false new card hidden_by=null
PASS N5 stale-marker pruning: a recycled cell is unmarked and its new first-party card is visible
INFO off at boot: {"style":false,"markers":0,"observers":0,"timers":0}
INFO after toggle on: {"style":true,"cellMarked":true,"sectionMarked":false,"organicsHidden":0}
INFO after toggle off: {"style":false,"markers":0}
INFO after toggle on again: {"style":true,"cellMarked":true,"sectionMarked":false}
PASS N6 gating: off at boot = no style/marker; on = ad-only cell marked, mixed container not; off strips style + all markers; on restores
INFO N7 observer target=<div id=movie_player>
INFO N7 feed mutation delivered=0 timers=0 section still marked=true late shelf hidden_by=".safeblock-hidden-tile"
DEMONSTRATED N7: feed mutations do not reach a player-scoped observer; the container keeps its boot-time marker until some other trigger schedules a pass
INFO N7 after yt-navigate-finish: section marked=false late shelf hidden_by=null
INFO N8 section: <html> > <body> > <ytd-app> > <ytd-page-manager> > <ytd-search> > <div id=container> > <ytd-two-column-search-results-renderer> > <div id=primary> > <ytd-section-list-renderer> > <div id=contents> > <ytd-item-section-renderer id=n8-channel-section>
INFO N8 section marker=true channel result hidden_by=".safeblock-hidden-tile" ad hidden_by="ytd-promoted-sparkles-text-search-renderer"
DEMONSTRATED N8 (DEF-4): a container holding an ad plus a ytd-channel-renderer is still hidden in full - FIRST_PARTY_CONTENT_SELECTOR is an allowlist

9 probe case(s) passed
[exit code: 0]
```

What this proves, case by case:

* **P1/P2 (the two rows that failed before the fix).** Both containers are now left visible
  (`marker=false`, `hidden_by=null`) while the ad inside them is still hidden by its own selector. The organic
  results and the organic shelf remain visible. Before the fix these same two rows printed
  `first-party organic result <ytd-video-renderer id=search-organic-1> is hidden (section marked: true)` and
  `first-party shelf in the same rich section is hidden (section marked: true)` (§2.4 of the addendum above).
* **P3.** `ytd-rich-grid-media` is no longer a wrapper tag, so an ad anchor nested inside a grid card is collapsed
  at the outer `ytd-rich-item-renderer` cell (`outer cell marker=true`), not at the card. This was
  residual risk §5.3 of the addendum above and it is now fixed.
* **N1/N2 (new stub cases 1 and 2).** Container unmarked, all three organic results visible, ad hidden by its own
  rule — the fix holds for a freshly built shape as well as for the fixtures.
* **N3 (new stub case 3).** An ad-only single cell is still fully collapsed: the cell carries the marker and is
  matched by the marker rule, so no empty grid cell is left and the primary whole-tile behaviour did not regress.
* **N4 (new stub case 4).** One cell holding an ad **and** a first-party card hides the whole cell, so the card
  sharing that cell disappears with the ad (`first-party card hidden_by=".safeblock-hidden-tile"`). The blast
  radius is one cell: the marked set inside `#contents` is exactly `#ad-cell`, `#fp-video-1` and the ad-only
  `#rich-section-ad`, and the untouched organic cell `#fp-video-2` reports `hidden_by=null`. **QA judges this
  acceptable**: `ytd-rich-item-renderer` is one grid cell = one card on YouTube, so nothing beyond that one card
  can be lost, which is precisely the container-level failure DEF-1 was about. Recorded as an observation, not a
  defect.
* **N5.** A marked cell that YouTube recycles for an ordinary card is unmarked by the next pass and the new card is
  visible (`after pass=false new card hidden_by=null`) — the prune step is live, not just documented.

#### 2.2 Main harness and both negative controls

```
$ node .verify/qa_tiles_dom.js
… 15 PASS lines, incl.
PASS DEF-1 regression: a container holding an ad plus first-party items is not marked or hidden
PASS gating: adBlocking=false at boot -> no style, no marker, no observer, no timer
15 checks passed
[exit code: 0]

$ sha256sum .verify/prefix_youtube.js
44008004ff5d2cc9b4c516bd57c9811de2ffbde20462ffc141b1217aefb71fb3  .verify/prefix_youtube.js   (= git show 2a48baf:content/youtube.js)
$ node .verify/qa_tiles_dom.js --script .verify/prefix_youtube.js
FAIL DEF-1 regression: a container holding an ad plus first-party items is not marked or hidden - the ytd-item-section-renderer holding organic results was marked
1 check(s) failed
[exit code: 1]

$ node .verify/qa_tiles_dom.js --script .verify/old_youtube.js      # pre-whole-tile script, sha 678242a5…
9 check(s) failed
[exit code: 1]
```

The failure lines that show the pre-fix script really does hide organic content (same harness, `--script` = `2a48baf`):

```
INFO item section: marker=true hidden_by=".safeblock-hidden-tile" ad hidden_by="ytd-promoted-sparkles-text-search-renderer"
INFO organic <ytd-video-renderer id=def1-organic-1> hidden_by=".safeblock-hidden-tile"
INFO organic <ytd-video-renderer id=def1-organic-2> hidden_by=".safeblock-hidden-tile"
INFO organic <ytd-video-renderer id=def1-organic-3> hidden_by=".safeblock-hidden-tile"
INFO rich section: marker=true shelf hidden_by=".safeblock-hidden-tile" ad hidden_by="ytd-ad-slot-renderer"
```

**A harness gap had to be closed first, and it is reported rather than hidden:** the dom harness as it stood after
the first addendum was **green on the pre-fix script** —
`node .verify/qa_tiles_dom.js --script .verify/prefix_youtube.js` returned exit **0** / `14 checks passed` before I
added the `DEF-1 regression` case, because no fixture in it put an ad and first-party items in the same container.
That made the required negative control vacuous for this fix, so the case was added (§3.2). With it, the harness is
green at `602c7e2` and red at `2a48baf`.

#### 2.3 Static review — `node .verify/qa_tiles_static.js` (exit 0, 14 static checks passed)

```
$ node .verify/qa_tiles_static.js
script under review: content/youtube.js
fix commit: 602c7e2ec6bcdc563e8d307d0e638d7251d9eadd (fix)
baseline (pre-fix) commit: 2a48baf3115cfa1fb3a515ce74ea5c679751d285 (Block sponsored tiles in youtube)
HIDE_SELECTORS (16): ["#player-ads",".ytp-ad-overlay-container","ytd-display-ad-renderer",".ytp-ad-module","ytd-ad-slot-renderer","ytd-in-feed-ad-layout-renderer","ytd-promoted-sparkles-web-renderer","ytd-promoted-video-renderer","ytd-compact-promoted-video-renderer","ytd-promoted-sparkles-text-search-renderer","ytd-search-pyv-renderer","ytd-companion-slot-renderer","ytd-banner-promo-renderer","ytd-statement-banner-renderer","ytd-brand-video-shelf-renderer","#masthead-ad"]
TILE_WRAPPER_TAGS (3): ["ytd-rich-item-renderer","ytd-rich-section-renderer","ytd-item-section-renderer"]
INFO changed paths in fix commit: ["QA_REPORT.md","README.md","content/youtube.js","manifest.json"]
INFO diffstat: QA_REPORT.md       | 405 +++++++++++++++++++++++++++++++++++++++++++++++++++++
 README.md          |  63 ++++++---
 content/youtube.js |  85 +++++++++--
 manifest.json      |   2 +-
 4 files changed, 530 insertions(+), 25 deletions(-)
INFO changed paths under content/ lib/ popup/ options/ rules/ or manifest.json: ["content/youtube.js","manifest.json"]
INFO non-code paths in the commit: ["QA_REPORT.md","README.md"]
PASS the fix changes no product source file except content/youtube.js
INFO ytd-rich-grid-media removed from the wrapper list; the walk now reaches the outer cell
PASS TILE_WRAPPER_TAGS still lists the two container tags and no longer holds ytd-rich-grid-media
INFO TILE_CONTAINER_TAGS (2): ["ytd-rich-section-renderer","ytd-item-section-renderer"]
PASS TILE_CONTAINER_TAGS contains ytd-rich-section-renderer and ytd-item-section-renderer
INFO shouldHideTile body: { if (!containsAdRenderer(tile)) { return false; } if (!isTileContainer(tile)) { return true; } return !containsFirstPartyContent(tile); }
PASS the walk no longer marks a container that holds first-party content
INFO FIRST_PARTY_CONTENT_SELECTOR: ["ytd-video-renderer","ytd-rich-grid-media","ytd-compact-video-renderer","ytd-shelf-renderer","ytd-grid-video-renderer"]
PASS FIRST_PARTY_CONTENT_SELECTOR covers the first-party renderers that share a container with an ad
INFO eval/new Function occurrences: 0
PASS no eval / new Function / dynamic code in content/youtube.js
INFO fetch/XMLHttpRequest/WebSocket/importScripts/sendBeacon occurrences: 0
PASS no remote fetch or network API in content/youtube.js
INFO console.* occurrences: 0
PASS no console logging of page data
INFO forbidden selectors ["ytd-video-renderer","ytd-merch-shelf-renderer","ytd-rich-grid-media","ytd-shelf-renderer","*"] absent from HIDE_SELECTORS
PASS HIDE_SELECTORS contains no first-party content selector
INFO :has( occurrences: 0; 3 wrapper tags are collapsed in JS instead
PASS no :has( parent selector anywhere in the file
INFO setTimeout: new=1 pre-fix=1
INFO setInterval: new=0 pre-fix=0
INFO requestAnimationFrame: new=0 pre-fix=0
INFO clearTimeout: new=1 pre-fix=1
INFO clearInterval: new=0 pre-fix=0
INFO DEBOUNCE_MS: 250
PASS no new timers or polling versus the pre-fix script
INFO addEventListener(: new=0 pre-fix=0
INFO removeEventListener(: new=0 pre-fix=0
INFO document/window[method]( registration site: new=2 pre-fix=2
INFO yt-navigate-finish listener: new=1 pre-fix=1
INFO popstate listener: new=1 pre-fix=1
INFO storage.onChanged.addListener: new=2 pre-fix=2
PASS no new event listeners versus the pre-fix script
INFO observe options: childList: true, subtree: true, attributes: true, attributeFilter: ["class"]
PASS MutationObserver wiring is byte-identical to the pre-fix script
INFO node --check content/youtube.js: exit 0
PASS content/youtube.js still parses (node --check)

14 static checks passed
[exit code: 0]
```

(The `baseline (pre-fix) commit` line is the script's own `git rev-parse HEAD^` output; `2a48baf` is the pre-fix
script, `602c7e2` is the fix. The four DEF-1 checks the script adds are listed below and would fail on the pre-fix
source — see the teeth run.)

The same script run against the pre-fix source, to show the DEF-1 checks are not vacuous:

```
$ node .verify/qa_tiles_static.js --script .verify/prefix_youtube.js
FAIL TILE_WRAPPER_TAGS still lists the two container tags and no longer holds ytd-rich-grid-media - ytd-rich-grid-media is still a wrapper tag (the walk stops at the card, not the cell)
FAIL TILE_CONTAINER_TAGS contains ytd-rich-section-renderer and ytd-item-section-renderer - TILE_CONTAINER_TAGS array not found
FAIL the walk no longer marks a container that holds first-party content - shouldHideTile not found
FAIL FIRST_PARTY_CONTENT_SELECTOR covers the first-party renderers that share a container with an ad - FIRST_PARTY_CONTENT_SELECTOR array not found
4 static check(s) failed
[exit code: 1]
```

**Diff review of the DEF-1 fix (`git diff 2a48baf 602c7e2 -- content/youtube.js`, 85 lines changed).** Read hunk by
hunk: (a) header comment now explains the container rule; (b) `TILE_WRAPPER_TAGS` loses `ytd-rich-grid-media` and the
comment explains why; (c) `TILE_CONTAINER_TAGS` and `FIRST_PARTY_CONTENT_SELECTOR` are added; (d) `isTileContainer()`
is added next to `isTileWrapper()`; (e) `containsFirstPartyContent()` and `shouldHideTile()` are added and
`hideAdTiles()` now gates *both* the marking and the pruning on `shouldHideTile()`. No dead code, no debug output, no
unrelated refactor, no new timer/interval/`requestAnimationFrame`/listener/observer option, no `eval`, no remote
fetch, no `:has(`. The only other paths in the commit are `manifest.json` (version 0.1.0 → 0.1.1, a different
ticket), `README.md` (docs, `tkt_a1741f2c`) and `QA_REPORT.md` (the addendum above, authored by QA and committed by
the Release Engineer) — none of them is a product source file.

#### 2.4 Gating re-run (off at boot / toggle off / toggle on)

Probe (`N6`, container-aware):

```
INFO off at boot: {"style":false,"markers":0,"observers":0,"timers":0}
INFO after toggle on: {"style":true,"cellMarked":true,"sectionMarked":false,"organicsHidden":0}
INFO after toggle off: {"style":false,"markers":0}
INFO after toggle on again: {"style":true,"cellMarked":true,"sectionMarked":false}
PASS N6 gating: off at boot = no style/marker; on = ad-only cell marked, mixed container not; off strips style + all markers; on restores
```

Dom harness (four rows, unchanged assertions):

```
INFO off-boot: style=false markers=0 observers=0 timers=0 docListeners=0 windowListeners=0 storageListeners=1
PASS gating: adBlocking=false at boot -> no style, no marker, no observer, no timer
INFO toggle-on: style=true markers=<ytd-rich-item-renderer id=ad-cell>,<ytd-rich-section-renderer id=rich-section-ad>,<ytd-item-section-renderer id=search-ad-section> observers=1 docListeners=1 windowListeners=1
PASS gating: toggle on -> style + markers + observer + nav listeners return
INFO toggle-off: pendingTimersBefore=1 pendingTimersAfter=0 style=false markers=0 observers connected=0 docListeners=0 windowListeners=0
PASS gating: toggle off -> style removed AND marker class stripped from every wrapper
INFO toggle-on#2: style=true markers=<ytd-rich-item-renderer id=ad-cell>,<ytd-rich-section-renderer id=rich-section-ad>,<ytd-item-section-renderer id=search-ad-section>
PASS gating: toggle on again -> style and markers restored
```

#### 2.5 Pruning and the observer-target limitation (measured)

`N5` (pruning on a recycled node) is quoted in §2.1. `N7` is the observer-target limitation the ticket asked me to
re-check; it is a **measured demonstration, not a pass/fail expectation**, because the behaviour predates this fix
(addendum above, §5.4):

```
INFO N7 observer target=<div id=movie_player>
INFO N7 feed mutation delivered=0 timers=0 section still marked=true late shelf hidden_by=".safeblock-hidden-tile"
DEMONSTRATED N7: feed mutations do not reach a player-scoped observer; the container keeps its boot-time marker until some other trigger schedules a pass
INFO N7 after yt-navigate-finish: section marked=false late shelf hidden_by=null
```

Reading: when a `#movie_player` exists the observer watches the player subtree, so a first-party item that appears
later in a feed section is not what triggers a pass; until something else does (SPA navigation, `popstate`, a toggle,
or a player mutation) the container keeps the marker it earned while it held only the ad. `yt-navigate-finish` then
prunes it correctly. Severity **Low**: the watch page is the only surface with a player, its feed sections are
`#secondary`/related, and SPA navigation is the normal path by which those sections change. No ticket filed — the
behaviour is unchanged by this fix and was already recorded; it is listed as L-1 in §5.

#### 2.6 Packaging state — `python3 .verify/qa_tiles_artifacts.py` (exit 0, reported STALE)

```
source content/youtube.js: bytes=16495 sha256=87f9f8b7fed6d6c27e59c1a15e712ae22de9c9f1d3cd3a38aca1c5dfe5e3e4d4
source has hideAdTiles(): True | has safeblock-hidden-tile: True
zip content/youtube.js: bytes=8713 sha256=678242a5df6ddaddbabeb7be9d4e8c2c9a2604b4fb10525b7a60f3000625f61d
zip has hideAdTiles(): False | has safeblock-hidden-tile: False
zip matches source: False
zip other entries: compared=17 mismatching=['content/youtube.js', 'manifest.json']
bundle heads: 331517e8bf98fd30009d0f2d24e88c617952ff85 refs/heads/main
bundle refs/heads/main: 331517e8bf98fd30009d0f2d24e88c617952ff85
bundle main:content/youtube.js: bytes=8713 sha256=678242a5df6ddaddbabeb7be9d4e8c2c9a2604b4fb10525b7a60f3000625f61d
bundle has hideAdTiles(): False
bundle matches source: False

RESULT: STALE -> zip content/youtube.js is stale; bundle refs/heads/main 331517e predates the change
[exit code: 0]
```

Independently confirmed on the archive itself:

```
$ python3 -c 'import zipfile,json; print(json.loads(zipfile.ZipFile("safeblock-extension.zip").read("manifest.json"))["version"])'
0.1.0
```

So the zip still ships the pre-whole-tile script **and** manifest version 0.1.0, and the bundle's `main` is
`331517e`. **DEF-2 (Medium) and DEF-3 (Low) remain open**; they are the Release Engineer's job under
`tkt_a4e5d20e-c281-417d-b734-b511c3869804`, not QA's, and QA did not touch either artifact.

#### 2.7 Broader checks re-run after the fix

```
$ node .verify/check_scope.js             -> exit 0 (8 PASS, 0 FAIL)
$ node .verify/check_resource_types.js    -> exit 0 (12 PASS, 0 FAIL)
$ node .verify/check_amo_manifest.js      -> exit 0 (6 PASS, 0 FAIL)
$ node .verify/check_youtube_feed.js      -> exit 0 (8 PASS, 0 FAIL)
$ python3 -m json.tool manifest.json rules/ads_trackers.json rules/adult_filter.json -> 3/3 exit 0
$ node --check content/youtube.js lib/compat.js lib/settings.js lib/rules.js popup/popup.js \
    options/options.js .verify/qa_tiles_lib.js .verify/qa_tiles_dom.js \
    .verify/qa_tiles_static.js .verify/qa_tiles_section_probe.js -> ok=10 bad=0
```

(The Developer's `.verify/dev_container_probe.js` / `.verify/dev_youtube_tile.js` were **not** used as evidence.)

### 3. QA harness changes made for this re-verification (disclosed in full)

These are QA-owned, gitignored files under `.verify/`; no product file was touched.

1. **`qa_tiles_section_probe.js` rewritten.** P1 kept as-is. P2's trigger was corrected: it previously appended the
   shelf after boot and then relied on the harness mutation flush, but the observer is on `#movie_player` on that
   fixture, so the flush delivered **0** records and the assertion measured a *stale* marker rather than the fix
   (measured in `N7`). P2 now re-evaluates through `yt-navigate-finish`, the event the script really listens for, and
   keeps the strict assertion (section unmarked, shelf visible, ad still hidden). P3 changed from a "risk demo" into
   an assertion, since the risk it modelled is now fixed. New cases N1–N6 are the ticket's four stub cases plus
   pruning and container-aware gating; N7 (observer limitation) and N8 (DEF-4) are measured demonstrations that do
   not fail the run and are labelled as such.
2. **`qa_tiles_dom.js`: one check added** (`DEF-1 regression`). Without it the harness was green on the pre-fix
   script (§2.2), so the required negative control proved nothing about DEF-1. The rest of the harness is unchanged;
   all 14 earlier checks still pass with their assertions untouched.
3. **`qa_tiles_static.js`: rebaselined and extended.** The old file compared `HEAD~1..HEAD`, which after the fix is
   the pre-fix-vs-fix pair and would compare the wrong revision pair; it now takes `--fix <rev>` (default `HEAD`) and
   compares against that commit's parent, and it adds four DEF-1 checks (wrapper list, container list, `shouldHideTile`
   guard + prune usage, first-party allowlist) plus a `--script` switch so the checks can be run against a historical
   copy. No assertion was weakened: the old checks are byte-for-byte the same tests with a new baseline.
4. Scratch diagnostics `.verify/qa_scratch_p2.js` and `.verify/qa_scratch_cases.js` were used to characterise the P2
   trigger and the new cases before they were written into the probe; they are not part of the evidence chain.

### 4. Defects

| ID | Severity | File:line | Problem | Evidence | Status |
|---|---|---|---|---|---|
| **DEF-1** | High (was) | `content/youtube.js` `TILE_WRAPPER_TAGS` / `shouldHideTile()` | Container tags in the wrapper list hid a search-results list or feed section that held one ad plus organic items | `node .verify/qa_tiles_section_probe.js` → **exit 0**, P1/P2 PASS; `node .verify/qa_tiles_dom.js --script .verify/prefix_youtube.js` → exit 1 | **CLOSED — verified fixed** |
| **DEF-2** | Medium | `safeblock-extension.zip` → `content/youtube.js`, `manifest.json` | Zip still ships the pre-whole-tile script (`678242a5…`, 8713 bytes) and `manifest.json` version **0.1.0** | §2.6 (`zip matches source: False`, `python3` version read `0.1.0`) | **STILL OPEN** — `tkt_a4e5d20e` (Release Engineer) |
| **DEF-3** | Low | `safeblock-main.bundle` → `refs/heads/main 331517e` | Bundle points at `331517e` and carries the same old script | §2.6 (`bundle matches source: False`) | **STILL OPEN** — same release ticket |
| **DEF-4** | **Low** (browser-unverified) | `content/youtube.js:74-80` (`FIRST_PARTY_CONTENT_SELECTOR`), `:320-329`, `:334-342` | The "container holds first-party content" guard is an **allowlist of five renderers** (`ytd-video-renderer`, `ytd-rich-grid-media`, `ytd-compact-video-renderer`, `ytd-shelf-renderer`, `ytd-grid-video-renderer`). A container holding an ad plus a first-party renderer outside that list — a search **channel** result, playlist, radio/mix, reel shelf, etc. — still gets marked and hidden in full, i.e. the DEF-1 symptom with a different tag. | `node .verify/qa_tiles_section_probe.js` → `INFO N8 section marker=true channel result hidden_by=".safeblock-hidden-tile"`, `DEMONSTRATED N8 (DEF-4)` | **NEW — filed as `tkt_3a07a348-c810-4d2a-895e-64dbaa93dade`** (Developer, Low, non-blocking) |

Not defects, recorded for the Release Engineer:

* The `manifest.json` version bump to `0.1.1` is inside the fix commit `602c7e2` (it was an out-of-scope working-tree
  change during the previous run, §7 of the addendum above, now committed).
* `git status --short` is **clean** at `602c7e2`; the only tracked file QA changed in this run is `QA_REPORT.md`.

### 5. Residual risks / not verified

1. **Live browser: NOT VERIFIED.** There is no Chrome and no Firefox in this environment and no network access to
   youtube.com. Every result above comes from a stub tree modelled on the renderer names in the code. Shadow DOM,
   renamed tags, attribute-level selectors, the real DOM nesting of a promoted unit inside a results list, and the
   timing of YouTube's own rendering are all untested. A Chrome + Firefox smoke test on the home feed, a watch page
   and `youtube.com/results` is still required before release.
2. **L-1 (Low, pre-existing):** the observer watches `#movie_player` when it exists, so a first-party item that
   arrives later in a feed section does not itself schedule the pass that would prune the marker (§2.5, N7). The pass
   still happens on SPA navigation/`popstate`/toggle, and pruning itself is proven (N5).
3. **DEF-4 (Low):** the allowlist gap above; real impact depends on whether live YouTube places an ad in the same
   `ytd-item-section-renderer`/`ytd-rich-section-renderer` as a non-listed renderer type.
4. **N4 trade-off:** a single cell holding an ad *and* a first-party card loses the card with the ad. QA judges this
   acceptable because `ytd-rich-item-renderer` is one grid cell = one card, but it is a judgement, not a measurement
   of real markup.
5. **Prompt-click policy** (`ytd-banner-promo-renderer`, `ytd-statement-banner-renderer`,
   `ytd-brand-video-shelf-renderer`) is unchanged by this fix and remains a product trade-off.
6. **Artifacts** DEF-2/DEF-3 are stale and were not rebuilt by QA.

### 6. Acceptance criteria mapping

1. Dated 2026-11-24 second addendum with one PASS/FAIL row per check and the exact command — **met** (§1, 25 rows;
   the addendum above is the first one for today).
2. Probe exits 0 and its rows show: item-section with ad + organic results not hidden and organics visible;
   rich-section with ad + first-party shelf not hidden; ad inside both still hidden by its own selector; ad-only
   single cell still hidden in full — **met** (§2.1: P1, P2, N1, N2, N3).
3. `qa_tiles_dom.js` exits 0 on the current source and the negative control against the pre-change script exits 1 —
   **met** (§2.2: 15 checks / exit 0 at `602c7e2`; exit 1 for `2a48baf` **and** for the older `678242a5`). Note the
   harness gap that had to be closed for this to be true (§2.2, §3.2).
4. `qa_tiles_static.js` exits 0; the diff review confirms the fix changes no product source except
   `content/youtube.js`, that `TILE_CONTAINER_TAGS` still holds both container tags while the walk no longer marks a
   container with first-party content, and that no new timers/polling, `eval`, remote fetch or `:has(` appeared —
   **met** (§2.3, plus a teeth run showing the four DEF-1 checks fail on the pre-fix script).
5. Gating rows re-run — **met** (§2.4: off at boot, toggle off strips style + every marker, toggle on restores).
6. Final sha256 of `content/youtube.js` and `manifest.json` (version 0.1.1) recorded, DEF-2/DEF-3 stated as still
   open with severity — **met** (§2.6, §7).
7. Explicit verdict, new defects with severity, every quoted command actually run with its exit code, live-browser
   gap stated as not verified — **met** (§1, §4, §5.1, §9).
8. QA edited `QA_REPORT.md` only — **met** (§8).

### 7. Hashes the Release Engineer must package

Measured with `sha256sum` at `602c7e2` on 2026-11-24, working tree clean:

```
87f9f8b7fed6d6c27e59c1a15e712ae22de9c9f1d3cd3a38aca1c5dfe5e3e4d4  content/youtube.js   (16495 bytes)
725ddacc318700e5b8c00c183917e647900cf6e72297e9027b82cfe2fb52df31  manifest.json        ("version": "0.1.1")
```

The rebuilt `safeblock-extension.zip` must contain `content/youtube.js` with sha256 `87f9f8b7…` and `manifest.json`
with sha256 `725ddacc…` / `"version": "0.1.1"`, and the rebuilt `safeblock-main.bundle` must have `refs/heads/main`
at `602c7e2` (or later). `python3 .verify/qa_tiles_artifacts.py` must then print `RESULT: MATCH`; it currently
prints `RESULT: STALE` (§2.6).

### 8. QA self-review

* **Tracked files changed by QA:** `QA_REPORT.md` only (this addendum). `content/youtube.js`, `manifest.json`,
  `README.md`, `RELEASE_REPORT.md`, `rules/*`, `popup/*`, `options/*`, `safeblock-extension.zip` and
  `safeblock-main.bundle` were **not** touched — `git status --short` is clean apart from this report.
* **QA-owned scratch changed:** `.verify/qa_tiles_section_probe.js` (rewritten, see §3.1),
  `.verify/qa_tiles_dom.js` (one check added, §3.2), `.verify/qa_tiles_static.js` (rebaselined + four checks + two
  switches, §3.3), plus gitignored captures `out_probe3.txt`, `out_dom_new3.txt`, `out_dom_prefix2.txt`,
  `out_dom_old2.txt`, `out_static3.txt`, `out_static_prefix.txt`, `out_artifacts2.txt`, `out_reg2_*.txt`,
  `prefix_youtube.js`. All are inside `.verify/`, which `.gitignore` excludes.
* **Test weakening check:** no assertion from the previous addendum was removed or relaxed. The two changes that
  could look like weakening are disclosed with the measurement that justifies them: P2's trigger (the old trigger
  delivered 0 mutation records, so the old P2 was measuring a stale marker) and the static harness baseline (the old
  `HEAD~1` is now the pre-fix script). The negative control gained a case instead of losing one.
* **Honesty check:** every command in this addendum was executed in this run and its exit code is quoted as observed.
  Nothing unrun is marked PASS; the browser smoke test is listed as *not verified*.

### 9. Verdict

* **DEF-1 fix (`content/youtube.js` @ `602c7e2`): PASS.** The reported shapes — a `ytd-item-section-renderer` holding
  an ad plus organic results, and a `ytd-rich-section-renderer` holding an ad plus a first-party shelf — are no
  longer hidden, the ad inside them is still hidden by its own rule, an ad-only `ytd-rich-item-renderer` cell is
  still hidden in full, and the pass now prunes stale markers. `ytd-rich-grid-media` is out of the wrapper list, so
  the blank-cell case is fixed too. Gating, timer/listener hygiene and the broad regressions are clean.
* **One new defect: DEF-4 (Low, browser-unverified)** — the first-party guard is an allowlist; a container holding an
  ad plus a non-listed renderer (e.g. a channel result) is still hidden whole. Filed as `tkt_3a07a348-c810-4d2a-895e-64dbaa93dade` for the
  Developer. It does not block packaging.
* **Packaged artifacts: DO NOT SHIP yet** — DEF-2 (Medium) and DEF-3 (Low) are still open: the zip ships the old
  script and manifest 0.1.0. The Release Engineer can proceed as soon as the rebuild uses the hashes in §7.
* **Not a ship gate, but required before release:** the manual Chrome + Firefox smoke test on the home feed, a watch
  page and `youtube.com/results` (this environment cannot run it).

---

## Addendum 3 (mid-roll ad fix) — 2026-11-24 — QA re-verification of 0.1.2

Ticket: `tkt_97e570c3-c0b7-4cfa-b85c-db335a4e4c7b` (QA Engineer). Developer ticket
`tkt_b5e32ec8-a645-4273-8954-295b3975cec8` was already `done` when this run started; nothing in the Developer's
report or in `.verify/dev_midroll_ad.js` was taken on trust. Every number below was re-derived with QA's own
harness (`.verify/qa_midroll_ad.js`, written for this verification, sharing no code with the Developer's).

**No live-browser YouTube test was performed.** This environment has no browser, no YouTube account and no network
access to youtube.com. Every result below is a stub-DOM / static result. The user-visible mid-roll behaviour (a real
mid-roll ad on a real watch page in Chrome and Firefox) is **not verified** and is listed in §6.

### 1. Tree under test (measured, not quoted from the Developer)

Measured in the close-out run (`run_55092448`, ticket `tkt_4594b778-0cdd-436a-95d3-3c6ddedbf5ea`), after the
Developer's one-shot `play()` recovery (`tkt_c3dffc6f-21b9-4e6b-99c5-5014e10643c2`) landed in the working tree:

```
$ git status --short
 M QA_REPORT.md
 M README.md
 M content/youtube.js
 M manifest.json

$ git diff --stat
 QA_REPORT.md       | 509 +++++++++++++++++++++++++++++++++++++++++++++++++++++
 README.md          |  20 ++-
 content/youtube.js | 125 ++++++++++++++-
 manifest.json      |   2 +-
 4 files changed, 641 insertions(+), 15 deletions(-)

$ sha256sum content/youtube.js manifest.json README.md .verify/pre_midroll_youtube.js .verify/qa_midroll_ad.js
16332677535d309df5722f0f5cd8a57631b5bfcbf6944624e3ea49faf9d7b78b  content/youtube.js
8a22a0e86eef608a933795f579306cc50bca7545f100fb1077754b07f444e63c  manifest.json
de5f9cfb5f7d247fcd68fba5f23e5dbce75583c7f12d772e45b2008088728dbc  README.md
87f9f8b7fed6d6c27e59c1a15e712ae22de9c9f1d3cd3a38aca1c5dfe5e3e4d4  .verify/pre_midroll_youtube.js
781f9da823531e7496fe9b6a3f7754c18f249e0a2748566d890f8c8b51ef831f  .verify/qa_midroll_ad.js

$ git rev-parse HEAD
a6416fd978f1c1c534216e0c2ddc74dd9cc170b9        # "Record the 0.1.1 zip and bundle rebuild in the release report"

$ git show HEAD:content/youtube.js | diff - .verify/pre_midroll_youtube.js && echo IDENTICAL
IDENTICAL (pre-fix copy == committed HEAD version)
```

So the negative-control input `.verify/pre_midroll_youtube.js` is byte-identical to the pre-fix script that is
committed at `HEAD`, i.e. it really is "the code before the fix" and not a file the Developer edited to make the
control fail. The current `content/youtube.js` is a different file (`16332677…` vs `87f9f8b7…`), uncommitted: it is
the mid-roll fix as first measured here (`6650c2e5…`) plus the Developer's one-shot `play()` recovery, which is why
the `content/youtube.js` diff grew from 99 to 125 changed lines.

`.verify/` is listed in `.gitignore`, so QA harness edits never appear in `git status`; the only tracked changes in
the tree are `QA_REPORT.md` (this report, QA's own) and the Developer's three files above. QA did not edit any
product file (§8).

### 2. PASS/FAIL table

| # | Acceptance check | Evidence (command / check id) | Result |
|---|---|---|---|
| 1(i) | seek target bounded by the seekable range | `node .verify/qa_midroll_ad.js` → I1, I3, I4, I5 | **PASS** (red on pre-fix: I4, I5) |
| 1(ii) | no seek when the target is outside the range | I2, I5 (4 and 6 passes, playhead untouched) | **PASS** (red on pre-fix: I2, I5) |
| 1(iii) | no repeated seek inside the cooldown | I6 (passes at +50 / +950 / +999 / +1000 ms) | **PASS** (red on pre-fix: I6) |
| 1(iv-a) | an abandoned/stalled seek stops seeking | I7 (2 attempts, then 17 passes with none) | **PASS** (red on pre-fix: I7) |
| 1(iv-b) | …and calls `play()` once | I8 (exit 0: `INFO I8 playCalls=1`; red on the pre-fix control: `video.play() calls = 0`) | **PASS** — one `play()` per abandoned ad, guarded by `state.recovered`; resolves F1 (`tkt_c3dffc6f-21b9-4e6b-99c5-5014e10643c2`) |
| 1(v) | skip-button clicks still happen on later passes (and the button is visible) | I9 | **PASS** (red on pre-fix: the clicked button was inside the hidden `.ytp-ad-module`) |
| 2 | DEF-1 guard: mixed container never hidden, organic-only container never hidden, single-cell ad tile still hidden | `node .verify/qa_tiles_dom.js` → "DEF-1 regression…", "negative controls…", "ad.jpg-shaped tile…" (16 checks, exit 0); pre-DEF-1 control fails the DEF-1 case | **PASS** |
| 3 | Gating unchanged: off at boot → nothing created; toggle-off mid-ad disconnects and stops seeking; toggle-on restores; only timer is the 250 ms debounce; no console/eval/network; permissions unchanged | I12, I13, I14, I15; `node .verify/qa_youtube_feed_dom.js` (gating + timer rows); `node .verify/qa_tiles_static.js --fix 602c7e2` (no new timers/listeners); `node .verify/qa_manifest_rules.js` (permissions) | **PASS** |
| 4 | manifest.json + both rulesets parse; version 0.1.2; every referenced path resolves; enabled flags unchanged (ads_trackers true, adult_filter false); measured rule counts | `node .verify/qa_manifest_rules.js` (7 checks, exit 0): **109 / 181 rules**, all paths resolve | **PASS** |
| 5 | This addendum exists with the table, commands, verbatim output, red/green control and the no-browser statement | this section, §3, §4, §6 | **PASS** |
| 6 | Findings listed with severity; no source file edited by QA | §5 and §8 (`git status --short` shows `QA_REPORT.md` plus the Developer's three files) | **PASS** |
| 7 | Handoff states the zip/bundle staleness and who rebuilds | §3.7 and §9 | **PASS** |

Overall: **the mid-roll fix PASSES every required check, including `play()` recovery (1(iv-b))**: 15 of 15 checks pass
on the current script, and the same harness still fails 9 checks on the pre-fix control (`I8` among them), so the
green is not vacuous. F1 is resolved (§5); the DEF-1 tile guard is re-confirmed green with its own red control (§3.4).
Packaged artifacts are still stale (§3.7) and must be rebuilt (§9).

### 3. Commands and verbatim output

All commands were run from `/home/agentroost/safeblock`. Exit codes are quoted as observed. Full captures are kept in
the gitignored files named at the end of each block.

#### 3.1 Main harness on the current tree — `node .verify/qa_midroll_ad.js` (exit 0)

Re-captured in the close-out run against `content/youtube.js` `16332677…`, after the `play()` recovery landed:

```
qa mid-roll harness, script under test: content/youtube.js
seek end margin expected: 0.1s, cooldown 1000ms, attempt cap 2, debounce 250ms
INFO I1 seekWrites=[29.9] currentTime=29.9
PASS [I1] a reachable ad end is seeked exactly once to duration - 0.1, inside seekable
INFO I2 duration=312 seekable=[0,120] playhead=95 -> seekWrites=[]
PASS [I2] an ad end outside every seekable range is never seeked (mid-roll case)
PASS [I3] a seekable window that starts after the playhead is still honoured
INFO I4 end=89.85 writes=[] end=89.9 writes=[89.9]
PASS [I4] boundary: range end below the target -> no seek; end at the target -> seek
INFO I5 after widening seekWrites=[311.9]
PASS [I5] no seek while unreachable, playhead untouched, seek once the range grows
INFO I6 failing-seek writes=[29.9,29.9]
PASS [I6] a failing seek is not re-issued inside the 1000 ms cooldown
INFO I7 stalled-seek writes=[29.9,29.9] playCalls=1
PASS [I7] a stalled seek stops seeking after 2 attempts
INFO I8 playCalls=1
PASS [I8] an abandoned seek calls video.play() exactly once
INFO I9 click count after 3 spaced passes=3 skipButton_hidden_by=null
PASS [I9] skip-button clicks still happen on later passes and the button stays visible
INFO I10 rules=16 module_hidden_by=null playerAds_hidden_by="#player-ads" overlay_hidden_by=".ytp-ad-overlay-container"
PASS [I10] ad UI visible: .ytp-ad-module/badge/countdown/skip button not hidden, #player-ads and .ytp-ad-overlay-container still hidden
INFO I11 HIDE_SELECTORS 16 -> 15 removed=[".ytp-ad-module"] added=[]
PASS [I11] HIDE_SELECTORS differs from the pre-fix copy only by .ytp-ad-module
INFO I12 off-boot: style=null observers=0 timers=0 docListeners=0 windowListeners=0 storageListeners=1 seekWrites=[] clicks=0
PASS [I12] adBlocking=false at boot: no style, observer, listener or timer, and no seek/click
INFO I13 toggle-off: writes=[29.9] clicks=1 style=null observerConnected=false
PASS [I13] toggle-off mid-ad disconnects, clears the debounce and stops seeking and clicking
INFO I14 toggle-on: rules=16 observers=2 docListeners=1 windowListeners=1
PASS [I14] toggle-on restores the style, the observer and the navigation listeners
INFO I15 setTimeout=1 delay=250 setInterval=0 raf=0 console=0 fetch=0 XMLHttpRequest=0 eval=0 newFunction=0 urlLiterals=0
PASS [I15] source hygiene: one 250ms debounce; no polling, console, network or eval

15 check(s) passed
```

Captured in `.verify/out_qa_closeout_midroll_current.txt` (the earlier 14/15 capture of the pre-recovery tree is kept in
`.verify/out_qa_midroll_current.txt`). **15 of 15 checks pass, exit 0, `INFO I8 playCalls=1`.**

#### 3.2 Negative control — `QA_YOUTUBE_SRC=.verify/pre_midroll_youtube.js node .verify/qa_midroll_ad.js` (exit 1)

```
qa mid-roll harness, script under test: .verify/pre_midroll_youtube.js
INFO I1 seekWrites=[29.9] currentTime=29.9
PASS [I1] ...
FAIL [I2] an ad end outside every seekable range is never seeked (mid-roll case) - unreachable ad end was seeked: [311.9]
PASS [I3] ...
FAIL [I4] boundary: range end below the target -> no seek; end at the target -> seek - target 89.9 was seeked although the range ends at 89.85: [89.9]
FAIL [I5] no seek while unreachable, playhead untouched, seek once the range grows - unreachable end was seeked across 6 passes: [311.9]
FAIL [I6] a failing seek is not re-issued inside the 1000 ms cooldown - pass at +50ms re-seeked: 2 writes
FAIL [I7] a stalled seek stops seeking after 2 attempts - 12 later passes produced 13 seeks, expected exactly 2
FAIL [I8] an abandoned seek calls video.play() exactly once - video.play() calls = 0, expected 1 after the seek was abandoned (no play() recovery exists in the script under test)
INFO I9 click count after 3 spaced passes=3
FAIL [I9] skip-button clicks still happen on later passes and the button stays visible - the skip button that was clicked is hidden by rule .ytp-ad-module
FAIL [I10] ad UI visible ... - .ytp-ad-module is still in HIDE_SELECTORS
FAIL [I11] HIDE_SELECTORS differs from the pre-fix copy only by .ytp-ad-module - removed entries = []
PASS [I12] / PASS [I13] / PASS [I14] / PASS [I15] (gating and hygiene identical to the fixed script)

9 check(s) failed
```

Captured in `.verify/out_qa_midroll_prefix.txt`. The pre-fix script seeks a mid-roll ad whose end is 192 s outside
the buffered range (`[311.9]` with `seekable = [0,120]`), re-seeks on **every** 250 ms pass (13 seeks in 12 passes),
and hides the ad module the user needs. This is the black-screen symptom, reproduced in a stub.

#### 3.3 Feed-DOM harness — `node .verify/qa_youtube_feed_dom.js` (exit 0, 13 checks)

```
PASS adBlocking=true injects exactly one style element
PASS stylesheet has one rule per HIDE_SELECTORS entry plus the tile-marker rule
PASS every Developer ad renderer is hidden by actual selector matching
PASS ad UI stays usable: .ytp-ad-module is NOT hidden while #player-ads and .ytp-ad-overlay-container still are
PASS ad.jpg card shape (image + 'Sponsored . advertiser' + kebab) is hidden
PASS no first-party container is matched or hidden
PASS stylesheet and injected style survive repeated passes without duplicates
PASS observer watches the player subtree with childList+subtree+class
PASS navigation listeners are attached while running
PASS adBlocking=false at boot creates no style, observer, listener or timer
PASS runtime toggle-off removes style, disconnects observer, detaches navigation
PASS runtime toggle-on re-injects the style, observer and navigation listeners
PASS only timer in source is the 250 ms debounce; no polling or console/network

all independent QA checks passed
```

Its new case against the pre-fix script (`SAFEBLOCK_YOUTUBE_SRC=.verify/pre_midroll_youtube.js …`, exit 1):

```
FAIL ad UI stays usable: .ytp-ad-module is NOT hidden while #player-ads and .ytp-ad-overlay-container still are - HIDE_SELECTORS still lists .ytp-ad-module
1 check(s) failed
```

Captured in `.verify/out_qa_feed_dom_current.txt` and `.verify/out_qa_feed_dom_prefix.txt`.

#### 3.4 DEF-1 tile guard — `node .verify/qa_tiles_dom.js` (exit 0, 16 checks)

```
INFO stylesheet rules: 16
PASS adBlocking=true injects one stylesheet that parses and covers every ad rule
INFO module hidden_by=null video-ads hidden_by=null badge hidden_by=null skip button hidden_by=null
INFO player-ads hidden_by="#player-ads" overlay hidden_by=".ytp-ad-overlay-container"
PASS ad UI stays usable: .ytp-ad-module is NOT hidden, #player-ads and .ytp-ad-overlay-container still are
INFO ad-cell wrapper: marker=true hidden_by=".safeblock-hidden-tile"
PASS ad.jpg-shaped tile is hidden at the OUTER ytd-rich-item-renderer (no empty cell)
PASS ytd-rich-section-renderer ad tile is hidden at the section level
PASS negative controls are NOT hidden and carry no marker class
INFO item section: marker=false hidden_by=null ad hidden_by="ytd-promoted-sparkles-text-search-renderer"
INFO organic <ytd-video-renderer id=def1-organic-1> hidden_by=null
INFO organic <ytd-video-renderer id=def1-organic-2> hidden_by=null
INFO organic <ytd-video-renderer id=def1-organic-3> hidden_by=null
INFO rich section: marker=false shelf hidden_by=null ad hidden_by="ytd-ad-slot-renderer"
PASS DEF-1 regression: a container holding an ad plus first-party items is not marked or hidden
PASS gating: adBlocking=false at boot -> no style, no marker, no observer, no timer
PASS gating: toggle on / toggle off / toggle on again (3 rows)
16 checks passed
```

Teeth check — `node .verify/qa_tiles_dom.js --script .verify/prefix_youtube.js` (pre-DEF-1 script, exit 1):

```
FAIL ad UI stays usable: .ytp-ad-module is NOT hidden, #player-ads and .ytp-ad-overlay-container still are - .ytp-ad-module is hidden by .ytp-ad-module
FAIL DEF-1 regression: a container holding an ad plus first-party items is not marked or hidden - the ytd-item-section-renderer holding organic results was marked
2 check(s) failed
```

So the DEF-1 guard is not vacuous: the pre-DEF-1 script fails it, the current script passes it. The three shapes the
ticket names are covered explicitly — a container holding organic results **next to** an ad is not marked/hidden and
the ad inside it is still hidden by its own rule, an organic-only rich section (shelf) is neither marked nor hidden,
and the single-cell `ytd-rich-item-renderer` ad tile is hidden at the outer cell. Captured in
`.verify/out_qa_tiles_dom_current.txt` and `.verify/out_qa_tiles_dom_prefix.txt`.

#### 3.5 Static review — `node .verify/qa_tiles_static.js --fix 602c7e2` (exit 0, 14 checks)

Used to prove the gating/hygiene half of acceptance check 3 against a real commit pair (the DEF-1 fix commit and its
parent); its `NEW_SRC` is the current working-tree `content/youtube.js`.

```
INFO setTimeout: new=1 pre-fix=1
INFO setInterval: new=0 pre-fix=0
INFO requestAnimationFrame: new=0 pre-fix=0
INFO DEBOUNCE_MS: 250
PASS no new timers or polling versus the pre-fix script
INFO addEventListener(: new=0 pre-fix=0
INFO document/window[method]( registration site: new=2 pre-fix=2
PASS no new event listeners versus the pre-fix script
PASS MutationObserver wiring is byte-identical to the pre-fix script
PASS no eval / new Function / dynamic code in content/youtube.js
PASS no remote fetch or network API in content/youtube.js
PASS no console logging of page data
PASS content/youtube.js still parses (node --check)
14 static checks passed
```

With its default `--fix HEAD` the same harness now reports one failure — `the fix changes no product source file
except content/youtube.js: the fix does not touch content/youtube.js` — because `HEAD` is the release-report commit
`a6416fd`, not the DEF-1 fix. That is harness staleness, not a product finding (F3). Captured in
`.verify/out_qa_tiles_static_602c7e2.txt` (and `out_qa_tiles_static_current.txt` for the stale default).

#### 3.6 Manifest and rules — `node .verify/qa_manifest_rules.js` (exit 0, 7 checks)

```
manifest.json: 1380 bytes
rules/ads_trackers.json: 36862 bytes, 109 rules
rules/adult_filter.json: 61380 bytes, 181 rules

PASS all three JSON files parse (JSON.parse) and are non-empty documents
INFO version = "0.1.2"
PASS manifest version is 0.1.2
INFO permissions = ["declarativeNetRequest","storage"]
PASS permissions are exactly declarativeNetRequest + storage and no host_permissions
INFO   rule_resources:ads_trackers -> rules/ads_trackers.json EXISTS
INFO   rule_resources:adult_filter -> rules/adult_filter.json EXISTS
INFO   content_scripts[0].js -> lib/compat.js EXISTS / lib/settings.js EXISTS / content/youtube.js EXISTS
INFO   action.default_popup -> popup/popup.html EXISTS
INFO   action.default_icon.16/32/48/128 -> icons/icon16.png … EXISTS
INFO   icons.16/32/48/128 -> icons/icon16.png … EXISTS
INFO   options_ui.page -> options/options.html EXISTS
PASS every path referenced by the manifest resolves on disk
INFO rule_resources = [{"id":"ads_trackers","enabled":true,...},{"id":"adult_filter","enabled":false,...}]
PASS rule_resources enabled flags are unchanged: ads_trackers true, adult_filter false
INFO measured rule counts = {"ads_trackers":109,"adult_filter":181}
PASS measured rule counts equal the counts in the files and every rule id is unique and numeric
INFO   version: "0.1.1" -> "0.1.2"
PASS manifest structure differs from HEAD only in version
7 manifest/rules check(s) passed
```

**Measured rule counts: `ads_trackers` = 109 rules, `adult_filter` = 181 rules.** The manifest structure change
against `HEAD` is exactly one key: `version` `0.1.1` → `0.1.2`. Captured in `.verify/out_qa_manifest_rules.txt`.

#### 3.7 Packaged artifacts are stale (reported as fact; Release Engineer rebuilds)

```
$ python3 - <<PY  (zip + bundle staleness)
safeblock-extension.zip entries: 17
zip manifest.json version: 0.1.1
zip manifest.json sha256: 725ddacc318700e5b8c00c183917e647900cf6e72297e9027b82cfe2fb52df31
zip content/youtube.js sha256: 87f9f8b7fed6d6c27e59c1a15e712ae22de9c9f1d3cd3a38aca1c5dfe5e3e4d4
working-tree content/youtube.js sha256: 16332677535d309df5722f0f5cd8a57631b5bfcbf6944624e3ea49faf9d7b78b
pre-fix .verify/pre_midroll_youtube.js sha256: 87f9f8b7fed6d6c27e59c1a15e712ae22de9c9f1d3cd3a38aca1c5dfe5e3e4d4
zip content/youtube.js == working tree : False
zip content/youtube.js == pre-fix copy : True
zip content/youtube.js has video.play( : False

$ git clone -q safeblock-main.bundle tmp/bundlecheck && (cd tmp/bundlecheck && git checkout -q a6416fd)
warning: remote HEAD refers to nonexistent ref, unable to checkout
bundle HEAD: a6416fd Record the 0.1.1 zip and bundle rebuild in the release report
  "version": "0.1.1",
87f9f8b7fed6d6c27e59c1a15e712ae22de9c9f1d3cd3a38aca1c5dfe5e3e4d4  content/youtube.js
isSeekTargetAvailable occurrences: 0
```

Both artifacts still ship the **pre-fix** `content/youtube.js` (`87f9f8b7…`, the same bytes as the negative-control
input, and no `video.play(` anywhere in the packaged file) and manifest **0.1.1**. The bundle's `refs/heads/main` is
`a6416fd`, i.e. it predates the uncommitted 0.1.2 work. `safeblock-extension.zip` and `safeblock-main.bundle` must be
rebuilt by the Release Engineer (`tkt_3e29adc3-4654-4741-9994-d74d4c43aba8`) once the tree is committed. Re-measured
in the close-out run (the working-tree hash above is the post-recovery `content/youtube.js`); captured in
`.verify/out_qa_closeout_artifacts.txt`, with the earlier capture kept in `.verify/out_qa_artifacts.txt`.

#### 3.8 Direct source facts used above

```
$ node --check content/youtube.js && echo ok
ok

$ grep -n "\.play(" content/youtube.js
227:      const pending = video.play();

$ grep -rn "\.play(" lib content popup options ; echo "exit=$?"
content/youtube.js:227:      const pending = video.play();
exit=0
```

`play()` now appears exactly once in the shipped source, at `content/youtube.js:227` inside `resumePlayback()`. The
earlier capture of this block — a plain `grep -n "play"` that matched only selectors and comments, plus
`grep -rn "\.play(" lib content popup options` exiting 1 — is superseded by this re-measurement after
`tkt_c3dffc6f-21b9-4e6b-99c5-5014e10643c2`. That earlier result is what made F1 a code fact rather than a harness
artefact; the current fact is that the recovery call exists and has exactly one call site.

### 4. Red/green negative control (same assertions, both scripts)

| Check | pre-fix `.verify/pre_midroll_youtube.js` (`87f9f8b7…`) | current `content/youtube.js` (`16332677…`) |
|---|---|---|
| I1 reachable end seeked once, inside range | PASS | PASS |
| I2 end outside seekable never seeked | **FAIL** — wrote `311.9` into `seekable [0,120]` | PASS — no write |
| I3 later-starting seekable window honoured | PASS | PASS |
| I4 boundary: end below target / at target | **FAIL** — wrote `89.9` past a range ending `89.85` | PASS — `[]` / `[89.9]` |
| I5 no seek while unreachable, seek after growth | **FAIL** — `[311.9]` on the first pass | PASS — `[]` then `[311.9]` |
| I6 cooldown on a failing seek | **FAIL** — 2 writes at +50 ms | PASS — `[29.9,29.9]`, second only at +1000 ms |
| I7 stopped after N attempts | **FAIL** — 13 seeks in 12 passes | PASS — 2 writes, then 17 silent passes |
| I8 `play()` called once on abandonment | FAIL (0 calls) | PASS — `playCalls=1` (one call per abandoned ad, `state.recovered` prevents repeats) |
| I9 clicks on later passes + button visible | **FAIL** — clicked button hidden by `.ytp-ad-module` | PASS — 3 clicks, `hidden_by=null` |
| I10 ad UI visible, player slots still hidden | **FAIL** — `.ytp-ad-module` in `HIDE_SELECTORS` | PASS |
| I11 `HIDE_SELECTORS` delta is only `.ytp-ad-module` | **FAIL** — no delta (16 → 16) | PASS — 16 → 15, removed `[".ytp-ad-module"]`, added `[]` |
| I12–I15 gating, toggle, hygiene | PASS | PASS |
| **totals** | **6 pass / 9 fail** | **15 pass / 0 fail** |

Three honest notes on this table:

* I1/I3 pass on both scripts by design: they are the "still works" cases (an ad end that *is* buffered was seeked
  before the fix too). They exist so the fix cannot pass by simply never seeking.
* I8 is now the red→green case the earlier capture could not show: the pre-fix script records 0 `play()` calls, the
  current script records exactly 1 after the seek is abandoned. F1 (`tkt_c3dffc6f-21b9-4e6b-99c5-5014e10643c2`) is
  closed by that change; the pre-fix red is kept so the check cannot pass vacuously.
* I9's red on the pre-fix script comes from the *visibility* clause (the button the script clicks is inside the
  hidden `.ytp-ad-module`). The click cadence itself is identical on both scripts; the criterion explicitly asked
  for a pre-fix failure here, and the only truthful pre-fix failure available is the hidden-button one. Disclosed.

### 5. Findings

| id | Severity | Finding |
|---|---|---|
| F1 | **RESOLVED** (was Medium; this was the one binding gap in 1(iv-b)) | **`play()` recovery is implemented.** `content/youtube.js` now has `resumePlayback(video, state)` (line 218), which sets `state.recovered = true` and calls `video.play()` under try/catch, swallowing a rejected autoplay promise; it is invoked when the attempt cap is exhausted (line 268) and when a seek write throws (line 279). Evidence, re-derived in the close-out run: `node .verify/qa_midroll_ad.js` → exit 0, **15/15 PASS**, `INFO I8 playCalls=1` / `PASS [I8] an abandoned seek calls video.play() exactly once`; the same harness on the pre-fix control still reports `FAIL [I8] … video.play() calls = 0`. Code fact: `grep -n "\.play(" content/youtube.js` → `227:      const pending = video.play();` (a single call site). Current `content/youtube.js` sha256 `16332677535d309df5722f0f5cd8a57631b5bfcbf6944624e3ea49faf9d7b78b`. Developer ticket **`tkt_c3dffc6f-21b9-4e6b-99c5-5014e10643c2`** is `done`; QA confirms it against the working tree. Residual: §6 — the stub proves one call is issued, not that YouTube's player accepts it. |
| F2 | Low (QA harness defect, fixed in this run) | `.verify/qa_youtube_feed_dom.js` asserted `stylesheet rule count === HIDE_SELECTORS.length`, but the stylesheet has always been `STYLE_SELECTORS = HIDE_SELECTORS.concat([TILE_MARKER_SELECTOR])` (`.verify/pre_midroll_youtube.js:92`, `content/youtube.js:93`), i.e. one extra `.safeblock-hidden-tile` rule. The assertion could never hold and was failing before this ticket (`rule count 16 != 15`). Fixed in the harness (now `HIDE_SELECTORS + 1` plus an explicit marker-rule assertion) — no product change. |
| F3 | Low (QA harness staleness, not a product defect) | `.verify/qa_tiles_static.js` defaults to `--fix HEAD` and compares `HEAD` with `HEAD^`. `HEAD` is now the release-report commit `a6416fd`, so its "the fix changes no product source file except content/youtube.js" check fails although the DEF-1 fix is intact. Pinning the fix commit (`--fix 602c7e2`) gives 14/14 PASS. Needs a rebaseline the next time that harness is used. |
| F4 | Info | The Developer's `.verify/dev_midroll_ad.js` printed `all mid-roll ad checks passed` on the pre-recovery tree, where its checks (a)–(f) never assert a `play()` call and check (f) only proves that `stop()` clears the debounce. A green developer harness was therefore never evidence for criterion 1(iv), which is why I8 is asserted by QA's own harness instead — and that harness now passes I8 on the current script and fails it on the pre-fix control. (Its result was reproduced — 6/6 PASS current, 2 PASS / 4 FAIL pre-fix — but not relied on.) |
| F5 | Info | `.verify/qa_youtube_feed_dom.js` and `.verify/qa_tiles_dom.js` both hard-required `.ytp-ad-module` in the stylesheet before this run. Both are QA-owned; the expectation was updated (the module must now be *visible*) and both got a dedicated negative assertion, so the removal cannot silently come back as "the rule was dropped by accident". |
| F6 | Info (packaging) | `safeblock-extension.zip` (manifest 0.1.1, `content/youtube.js` `87f9f8b7…`) and `safeblock-main.bundle` (`refs/heads/main` = `a6416fd`, same pre-fix script) are stale. Release Engineer action, tracked by `tkt_3e29adc3-4654-4741-9994-d74d4c43aba8`. §3.7. |

No source fix was applied by QA for any finding.

### 6. What was NOT verified

* **No live-browser YouTube test was performed.** There is no browser, no YouTube session and no route to
  youtube.com in this environment. Everything above runs against a stub DOM in `node:vm`. Specifically unverified:
  a real mid-roll ad on `youtube.com/watch` in Chrome and in Firefox, whether YouTube's real `seekable` ranges look
  like the fixtures used here, whether a real rejected seek leaves the player paused, and whether the single
  `video.play()` recovery call is accepted by YouTube's own player.
* The stub cannot model buffering, codec errors, MSE source-buffer timing, or YouTube's own player state machine.
  `SEEK_END_MARGIN = 0.1 s`, `SEEK_COOLDOWN_MS = 1000`, `MAX_SEEK_ATTEMPTS = 2` are verified as *implemented and
  enforced*, not as *empirically good values* on a real mid-roll ad.
* Chrome/Firefox extension packaging behaviour (loading `manifest.json` 0.1.2, DNR rule counts as seen by the
  browser) was not executed in a browser; only JSON structure and path resolution were checked.

### 7. Residual risks

1. **`play()` recovery is one-shot and unconfirmed by a real player (F1, resolved but not browser-tested)** — the
   extension now issues exactly one `video.play()` per abandoned ad (`resumePlayback()`, guarded by `state.recovered`,
   verified by I8). It cannot distinguish "the rejected seek paused the player" from "the player was paused on purpose",
   and it never retries: if the browser rejects the promise (autoplay policy, a player mid-transition) or the user had
   paused deliberately, playback stays paused and the user must click YouTube's own controls. That behaviour, and
   whether `play()` is accepted at all, is not measurable here (§6).
2. **Seekability heuristics** — the guard is only as good as `video.seekable`. A player that reports a range it
   cannot actually serve will pass `isSeekTargetAvailable()` and be seeked; the attempt cap then limits the damage to
   two attempts instead of an endless loop.
3. **All selectors are YouTube's current DOM** (`.ytp-ad-module`, `.ad-interrupting video`, `video.ad-showing`,
   `ytd-*` renderers). A YouTube rename silently disables the feature; unchanged by this fix and already listed in the
   README's known issues.
4. **Packaging drift** — until the Release Engineer rebuilds, anyone installing from the committed zip gets the
   pre-fix script and the black-screen bug.

### 8. QA self-review

* **Tracked files changed by QA: `QA_REPORT.md` only** (this addendum; it is still uncommitted, so it shows as
  modified). Proof, re-run after the last edit of the close-out run:

  ```
  $ git status --short
   M QA_REPORT.md
   M README.md
   M content/youtube.js
   M manifest.json
  ```

  The other three modifications are the Developer's (README wording, `content/youtube.js` mid-roll fix + `play()`
  recovery, manifest 0.1.2). QA did **not** edit `content/youtube.js`, `manifest.json`, `README.md`,
  `RELEASE_REPORT.md`, `rules/*`, `popup/*`, `options/*`, `.verify/dev_midroll_ad.js`,
  `.verify/pre_midroll_youtube.js`, `safeblock-extension.zip` or `safeblock-main.bundle` — in the close-out run QA
  re-ran the harnesses and edited this report, nothing else.
* **QA-owned harness files added/changed in the verification run** (all inside `.verify/`, which `.gitignore`
  excludes):
  * new `.verify/qa_midroll_ad.js` (868 lines, 15 checks; independent stub DOM, pass driver, clock and assertions);
  * new `.verify/qa_manifest_rules.js` (manifest/rules/path/rule-count checks);
  * `.verify/qa_youtube_feed_dom.js` — `.ytp-ad-module` removed from the required list, player fixture reshaped so
    the badge/countdown/skip button sit beside the overlay container, one new "ad UI stays usable" check, and the
    stale rule-count assertion corrected (F2);
  * `.verify/qa_tiles_dom.js` — `.ytp-ad-module` removed from `EXPECTED_AD_RULES`, one new "ad UI stays usable"
    check;
  * `.verify/qa_tiles_lib.js` — fixture only: `handles.adModule`/`handles.adBadge` exposed, skip button moved out of
    the hidden overlay container;
  * captures `.verify/out_qa_midroll_current.txt` (the pre-recovery 14/15 run), `out_qa_midroll_prefix.txt`,
    `out_qa_feed_dom_current.txt`, `out_qa_feed_dom_prefix.txt`, `out_qa_tiles_dom_current.txt`,
    `out_qa_tiles_dom_prefix.txt`, `out_qa_tiles_static_current.txt`, `out_qa_tiles_static_602c7e2.txt`,
    `out_qa_manifest_rules.txt`, `out_qa_artifacts.txt`, `out_qa_hashes.txt`.
* **QA-owned captures from the close-out run** (`.verify/out_qa_closeout_*.txt`, all inside `.verify/`):
  `midroll_current`, `midroll_prefix`, `tiles_dom_current`, `tiles_dom_prefix`, `feed_dom`,
  `tiles_static_602c7e2`, `manifest_rules`, `artifacts`. No harness file was modified in the close-out run — the
  `play()` recovery is product code, so the harness that already asserted it (`I8`) went green without an edit, which
  is the strongest available evidence that the check was not retuned to fit the fix.
* **Test weakening check:** nothing was relaxed to make the fix look better. The two harness edits that removed an
  expectation (`.ytp-ad-module` as *hidden*) each replaced it with a stricter pair of assertions (module visible,
  `#player-ads`/overlay still hidden), and both harnesses are shown failing on the pre-fix script.
* **Every command quoted in this addendum was executed**; exit codes are as observed (including the non-zero exits
  that remain by design: the two negative controls, `qa_midroll_ad.js` on the pre-fix copy and `qa_tiles_dom.js
  --script .verify/prefix_youtube.js`). Nothing unrun is marked PASS.
* Re-ran in the close-out run, in this order: `git status --short` (exit 0) · `git rev-parse HEAD` (exit 0) ·
  `sha256sum` (exit 0) · `git show HEAD:content/youtube.js | diff - .verify/pre_midroll_youtube.js` (exit 0, IDENTICAL)
  · `node .verify/qa_midroll_ad.js` (**exit 0**, 15 checks, `I8 playCalls=1`) ·
  `QA_YOUTUBE_SRC=.verify/pre_midroll_youtube.js node .verify/qa_midroll_ad.js` (**exit 1**, 9 failed / 6 passed, I8
  FAIL) · `node .verify/qa_tiles_dom.js` (exit 0, 16 checks) · `node .verify/qa_tiles_dom.js --script
  .verify/prefix_youtube.js` (**exit 1**, 2 failed incl. the DEF-1 case) · `node .verify/qa_youtube_feed_dom.js`
  (exit 0, 13 checks) · `node .verify/qa_tiles_static.js --fix 602c7e2` (exit 0, 14 checks) ·
  `node .verify/qa_manifest_rules.js` (exit 0, 7 checks) · `node --check content/youtube.js` (exit 0) ·
  `grep -n "\.play(" content/youtube.js` (exit 0, line 227) · the zip/bundle staleness script (exit 0) ·
  the README `play()` sentence check (exit 0).

### 9. Verdict and handoff

* **Mid-roll fix: PASS on every required check, 15/15** — bounded seek target inside `video.seekable`, no seek when
  the end is unreachable, cooldown + attempt cap so a failed seek cannot spin, **one-shot `play()` recovery after an
  abandoned seek**, `.ytp-ad-module` no longer hidden (badge, countdown and skip button stay usable) while
  `#player-ads` and `.ytp-ad-overlay-container` still are, gating and self-termination unchanged, manifest 0.1.2 with
  109/181 rules and unchanged enabled flags. `node .verify/qa_midroll_ad.js` → exit 0, `15 check(s) passed`,
  `INFO I8 playCalls=1`; the pre-fix control still fails 9 of 15 with `I8` red, so no check passes vacuously.
* **Criterion 1(iv-b) is met and F1 is RESOLVED** — `resumePlayback()` calls `video.play()` once per abandoned ad
  (`content/youtube.js:218–234`, invoked at lines 268 and 279). Developer ticket
  `tkt_c3dffc6f-21b9-4e6b-99c5-5014e10643c2` is `done` and re-confirmed here against the working tree. The fix plus the
  guard are fully green on this tree; no criterion remains unmet.
* **DEF-1 tile guard: unchanged and still green** — `node .verify/qa_tiles_dom.js` exit 0, 16 checks; the pre-DEF-1
  control (`--script .verify/prefix_youtube.js`) still exits 1 with the DEF-1 case failing.
* **Packaging (Release Engineer handoff, do not ship these artifacts):** `safeblock-extension.zip` and
  `safeblock-main.bundle` were re-measured in the close-out run and are **still stale**: the zip holds manifest
  **0.1.1** and `content/youtube.js` `87f9f8b7…` (byte-identical to the pre-fix copy, no `video.play(` at all); the
  bundle's `refs/heads/main` is still `a6416fd` with the same pre-fix script. They must be rebuilt by
  `tkt_3e29adc3-4654-4741-9994-d74d4c43aba8` from the tree **after it is committed**, and the rebuilt artifacts must
  contain `content/youtube.js` sha256
  `16332677535d309df5722f0f5cd8a57631b5bfcbf6944624e3ea49faf9d7b78b` and `manifest.json`
  `8a22a0e86eef608a933795f579306cc50bca7545f100fb1077754b07f444e63c` (version 0.1.2). Verification query for the
  release run: `python3 -c` over the zip comparing both sha256s, plus `grep -c 'video\.play(' content/youtube.js`
  inside the extracted copy (expected 1).
* **Not a ship gate for this ticket, but required before release:** the manual Chrome + Firefox mid-roll smoke test
  (§6) — no browser test was, or could be, performed here.

### 10. Close-out

Closed **2026-11-24** by QA ticket **`tkt_144bb600-053d-4bf4-9972-b49d68207d93`**, which supersedes the parked parent
`tkt_4594b778-0cdd-436a-95d3-3c6ddedbf5ea` for this addendum. This subsection re-derives nothing: every number above
was checked against captures already on disk (§1–§9), not re-measured from scratch.

* **Evidence set re-derived on this tree** — Test Engineer ticket **`tkt_5c03e9c3-1c93-4cc4-9477-f34ec6fd49ff`**
  (summary `.verify/out_te_addendum3_summary.txt`, raw logs `.verify/out_te_addendum3_1..8_*.txt`): 8/8 commands
  matched. `node .verify/qa_midroll_ad.js` **exit 0, 15 check(s) passed, `INFO I8 playCalls=1`**; pre-fix control
  `QA_YOUTUBE_SRC=.verify/pre_midroll_youtube.js node .verify/qa_midroll_ad.js` **exit 1, 9 check(s) failed**, with
  `FAIL [I8] … video.play() calls = 0, expected 1`; `node .verify/qa_tiles_dom.js` exit 0, 16 checks; the same
  harness with `--script .verify/prefix_youtube.js` exit 1, 2 failed incl. the DEF-1 case;
  `node .verify/qa_manifest_rules.js` exit 0, 7 checks, version 0.1.2, 109 + 181 rules; `grep -n "video\.play("
  content/youtube.js` one hit, line 227.
* **Read-only cross-check** — Codebase Analyst ticket **`tkt_f4b71845-ab10-45d5-87b2-8c9c1fbaee11`** (`done`).
* **Measured `content/youtube.js` sha256:
  `16332677535d309df5722f0f5cd8a57631b5bfcbf6944624e3ea49faf9d7b78b`** (`manifest.json`
  `8a22a0e86eef608a933795f579306cc50bca7545f100fb1077754b07f444e63c`, version 0.1.2).
* **Verdict: PASS 15/15, including I8 (`playCalls=1`).** The pre-fix control is still red on I8 (0 `play()` calls),
  so the green is not vacuous. **DEF-1 guard green** (16/16) with its own red pre-DEF-1 control (§3.4). §9 stands.
* **Numbers corrected by this edit:** only §1's `git diff --stat` — the quoted `438`/`570` was already stale (the tree
  measured 480 insertions before this edit) and now reads 509/641. No other number in §1–§9 disagreed with the evidence.
* **Packaged artifacts are still stale and are not ship-ready:** re-measured in this edit,
  `safeblock-extension.zip` holds manifest **0.1.1** and `content/youtube.js` `87f9f8b7…` (no `video.play(`), and
  `safeblock-main.bundle` is still `a6416fd` with the same pre-fix script. The rebuild stays owned by
  **`tkt_3e29adc3-4654-4741-9994-d74d4c43aba8`** (Release Engineer).
* **No browser test was performed** — §6 stands unchanged: every result in this addendum is a stub-DOM or static
  result, and the real mid-roll flow in Chrome/Firefox is still unverified.

---

## Addendum 4 — 2026-11-30 — AdGuard-derived YouTube batch (G1, G2, G3, G4, G5, G7)

Ticket `tkt_c14c9e7a-39b4-4895-9bf5-7c31820bc73f` (QA Engineer): the writing step of the split of
`tkt_89d73b62-1f9b-4ab1-8ebc-06a51eba6fc9`. This addendum cites three evidence logs captured earlier the same day
and re-derives nothing — every command, count and exit code below is copied from one of them.

| log | ticket | scope |
|---|---|---|
| `.verify/qa_a4_dom.txt` | `tkt_851ed8c6-6338-407c-8203-13340fad853c` (A4-1) | DOM G2 / G4 / G5 / G7 |
| `.verify/qa_a4_dnr.txt` | `tkt_4a337f31-466a-491b-b855-9e944c42745d` (A4-2) | DNR G3 + scope / security |
| `.verify/qa_a4_page_world.txt` | `tkt_6477e899-04c9-4586-b2a3-622d014da455` (A4-3) | page-world G1 |

**No browser test was performed, every result is stub-DOM/static** (§4). Tree measured by the three logs:
`content/youtube.js` `b0a6fdf17ef2fbb82d3cad644a6fc5eab08aae7e92795b8c26c679348640df53`, `content/page-world.js`
`98257a49184e7cc54ba271b856bf51461746862a6d0601ff637c19e455b8d9ea`, `manifest.json`
`91b8a45609b3d7bce4bbd0162ab53dbc19bab32394137236b1f04615dceae337` (version 0.1.3), `rules/ads_trackers.json`
`1ecd36236127206b7cc7fc53b044f31e92d4419412284aedf009ce7fa2c3b86b` (136 rules).

### 1. Check table

One row per check. Only commands that appear in one of the three logs are quoted; nothing was re-run for this
addendum. `log` is `file:line` in the cited log (`qa_a4_dom.txt` / `qa_a4_dnr.txt` / `qa_a4_page_world.txt`, all
under `.verify/`). The one exception is §5, which quotes prior evidence this ticket requires the addendum to cite;
each item names its own capture and none of it is an A4 result.

| # | check (gap) | command (verbatim) | log | result |
|---|-------------|--------------------|-----|--------|
| 1 | G2 cell-only tile hiding; multi-item containers never collapsed (D1, D2/D3, D4, D5) | `node .verify/qa_a4_dom.js` | `qa_a4_dom.txt:18-28` | **PASS** |
| 2 | G4 Shorts ad cell + recycled-cell marker pruning (D6, D7, D10b) | `node .verify/qa_a4_dom.js` | `qa_a4_dom.txt:29-33`, `:45-46` | **PASS** |
| 3 | G5 merch / shopping / product / suggested-action overlays (D8) | `node .verify/qa_a4_dom.js` | `qa_a4_dom.txt:34-39` | **PASS** |
| 4 | G7 per-surface gating: `/tv`, `/embed/`, SPA move to `/watch` (D9, D10, D11) | `node .verify/qa_a4_dom.js` | `qa_a4_dom.txt:40-48` | **PASS** |
| 5 | gating off at boot; on / off / on (D12, D13) | `node .verify/qa_a4_dom.js` | `qa_a4_dom.txt:49-53` | **PASS** |
| 6 | DOM harness total | `node .verify/qa_a4_dom.js` | `qa_a4_dom.txt:17`, `:55-56` | **PASS** — `13 DOM checks passed`, `exit=0` |
| 7 | G3 rule shape, video pre-roll list, YouTube network rules, filter matching | `python3 tools/check_ad_rules.py` | `qa_a4_dnr.txt:37`, `:116-117` | **PASS** — `RESULT: all 72 checks passed`, `exit=0` |
| 8 | G3 static: manifest, rule counts, ids 133–136 resourceTypes, no `main_frame` | `node .verify/qa_a4_static.js` | `qa_a4_dnr.txt:122`, `:153-166` | **PASS** — `18 static checks passed`, `exit=0` |
| 9 | scope / security S1–S10: permissions, MAIN-world surface, no network / storage, no top-level block | `node .verify/qa_a4_security.js` | `qa_a4_dnr.txt:171`, `:202-203` | **PASS** — `10 security checks passed`, `exit=0` |
| 10 | independent G3 audit: ids 133–136 must-block / must-not-block + 4 keep-working controls | `python3 - <<'PY'` | `qa_a4_dnr.txt:207-264` | **PASS** — `AUDIT RESULT: PASS (0 problem(s))`, `exit=0` |
| 11 | G1 fetch, `ytInitialPlayerResponse`, off / absent / on flag, inert surfaces, isolated-world self-disable, fail-open, double evaluation | `node .verify/qa_a4_page_world.js` | `qa_a4_page_world.txt:21-35`, `:38-55` | **PASS** (7 probes) |
| 12 | G1 XHR path | `node .verify/qa_a4_page_world.js` | `qa_a4_page_world.txt:36-37` | **FAIL** — REAL DEFECT (P2), §3 |
| 13 | G1 harness total | `node .verify/qa_a4_page_world.js` | `qa_a4_page_world.txt:20`, `:57-59` | **FAIL** — `1 page-world check(s) failed`, `exit=1` |
| 14 | G1 MAIN-world manifest wiring M1–M6 | `node -e "parse manifest.json and print entries/permissions/top-level keys"` | `qa_a4_page_world.txt:98-103`, `:105-133` | **PASS** |
| 15 | G1 defect locus: no XHR hook in the pruner | `grep -n "XMLHttpRequest" content/page-world.js` | `qa_a4_page_world.txt:196-197` | **FAIL** — no match, `grep exit 1` |

**Verdict by gap** — one explicit row per gap:

| gap | verdict | evidence rows | note |
|-----|---------|---------------|------|
| **G1** page-world player-response pruner | **FAIL (partial)** | 11, 14 PASS; 12, 13, 15 FAIL | fetch, bootstrap assignment, flag, scope, isolation, fail-open and idempotency PASS, and the MAIN-world wiring matches M1–M6; but a player response delivered through `XMLHttpRequest` keeps all four ad keys (P2, §3). |
| **G2** cell-only tile hiding | **PASS** | 1 | Containers stay visible; only a single `ytd-rich-item-renderer` cell is collapsed. D5 records that a first-party card sharing that exact cell is hidden with it — accepted consequence, not a defect (`qa_a4_dom.txt:26-28`). |
| **G3** YouTube ad-endpoint DNR rules | **PASS** | 7, 8, 9, 10 | 136 rules, ids 133–136 present with the specified resource types, none covers `main_frame`; the audit's keep-working controls (watch page, `youtubei/v1/player`, `get_video_info` without `adunit`, `youtube.com.evil.example`) all stay allowed, and the matcher is non-vacuous on rule 110. |
| **G4** Shorts ad cell | **PASS** | 2 | Ad reel cell hidden, organic reel untouched, recycled cell unmarked. The "playback advances without an ad segment" half is UNVERIFIED (§4). |
| **G5** merch / shopping / product overlays | **PASS** | 3 | Related merch shelf, shopping shelf, product sticker and suggested-action badge hidden; `.ytp-ad-module`, skip button and watch-metadata merch shelf stay visible. |
| **G7** per-surface gating | **PASS** | 4, 5 | `/tv` and `/embed/`: 0 markers, 0 seeks; `/tv` → `/watch` restores full behaviour. The `/shorts` no-seek gate and the `tv.youtube.com` host branch are UNVERIFIED (§4). |

Scripted totals across the three logs: **127 checks, 126 PASS, 1 FAIL** (13 DOM + 72 DNR + 18 static + 10 security +
14 page-world = 127); the independent G3 audit is a separate PASS (0 problems).

### 2. Key output, verbatim, with exit codes

`node .verify/qa_a4_dom.js` — `exit=0` (`qa_a4_dom.txt:17`, tail `:55-56`):

```
13 DOM checks passed
exit=0
```

`python3 tools/check_ad_rules.py` — `exit=0` (`qa_a4_dnr.txt:37`, `:116-117`):

```
RESULT: all 72 checks passed
exit=0
```

`node .verify/qa_a4_static.js` — `exit=0` (`qa_a4_dnr.txt:122`, `:153-166`); the G3 rows that carry the G3 verdict:

```
INFO id 133 ||youtube.com/youtubei/v1/player/ad_break -> ["xmlhttprequest","ping","other"]
INFO id 134 ||youtube.com/pagead/ -> ["sub_frame","script","image","xmlhttprequest","ping","object","other"]
INFO id 135 ||youtube.com/get_video_info?*adunit -> ["xmlhttprequest","ping","other"]
INFO id 136 ||youtube.com/api/stats/ads? -> ["xmlhttprequest","ping","other"]
PASS rules: the four G3 urlFilters exist with the specified resourceTypes
INFO main_frame covered by G3 rules: none
PASS rules: no G3 rule covers main_frame
18 static checks passed
exit=0
```

`node .verify/qa_a4_security.js` — `exit=0` (`qa_a4_dnr.txt:171`, `:202-203`):

```
10 security checks passed
exit=0
```

Independent G3 audit, `python3 - <<'PY'` — `exit=0` (`qa_a4_dnr.txt:207-264`):

```
AUDIT RESULT: PASS (0 problem(s))
```

…with one keep-working control (`qa_a4_dnr.txt:227-228`):

```
  watch page OK     https://www.youtube.com/watch?v=dQw4w9WgXcQ
          request type=main_frame -> ALLOWED (no rule matches for main_frame); matching rules=none
```

…and the non-vacuity check (`qa_a4_dnr.txt:244-246`):

```
  tracker OK     https://ads.exoclick.com/ads.js
          request type=script -> BLOCKED; matching rules=[110]
          matched filters=['||exoclick.com^']
```

`node .verify/qa_a4_page_world.js` — `exit=1` (`qa_a4_page_world.txt:20`, `:36-37`, `:57-59`):

```
INFO XHR status=200 ad keys left=["adPlacements","playerAds","adSlots","playerResponse.adPlacements"] responseText length=448
FAIL XHR: a player response delivered through XMLHttpRequest is pruned too - XHR response still carries ["adPlacements","playerAds","adSlots","playerResponse.adPlacements"]
```

```
1 page-world check(s) failed
  - XHR: a player response delivered through XMLHttpRequest is pruned too: XHR response still carries ["adPlacements","playerAds","adSlots","playerResponse.adPlacements"]
exit=1
```

The G1 wiring the same run re-derived from `manifest.json` (`qa_a4_page_world.txt:98-103`, verdict `:133`):

```
content_scripts entries: 2
entry 0: {"matches":["*://*.youtube.com/*"],"js":["lib/compat.js","lib/settings.js","content/youtube.js"],"run_at":"document_idle"}
entry 1: {"matches":["*://*.youtube.com/*"],"js":["content/page-world.js"],"run_at":"document_start","world":"MAIN"}
permissions: ["declarativeNetRequest","storage"]
```

### 3. Defect list

Taken from the A4-1..A4-3 triage. Exactly one REAL DEFECT was triaged; everything else that was red is labelled
STALE and is not a product defect.

| id | severity | file:line | finding | triage source |
|----|----------|-----------|---------|---------------|
| A4-D-1 | **P2** (coverage gap) | `content/page-world.js:371-404` (`patchFetch()`; the only hook is installed at `:400 scope.fetch = wrapped`; entry points `:454-455`), no `XMLHttpRequest` hook anywhere | **REAL DEFECT.** A `/youtubei/v1/player` response delivered through `XMLHttpRequest` reaches the page with `adPlacements`, `playerAds`, `adSlots` and `playerResponse.adPlacements` intact. G1's contract (ADGUARD_REVIEW.md:42, :85-86) covers the player response the page reads, not fetch specifically, and AdGuard prunes both paths. The fake XHR is faithful, so the assertion was not relaxed. Fix direction (not applied): wrap `XMLHttpRequest.prototype.send` like `patchFetch()` and rewrite `responseText` for `/youtubei/v1/player` on `/watch` only. Not fixed and not ticketed — QA's hard limits for A4-3/A4-4. | `qa_a4_page_world.txt:195-231` |

Stale rows triaged in A4 (explicitly **not** defects, not re-cited as evidence):

| row | label | where |
|-----|-------|-------|
| `check_resource_types.js` "rule 133 is missing resourceType main_frame" | **STALE CHECKER** — G3 requires the opposite (no YouTube rule may cover `main_frame`); the checker was corrected before this run and `.verify/qa_a4_security.js` S8 re-confirms none of ids 133–136 covers `main_frame`. | `qa_a4_dnr.txt:275-302` |
| `qa_manifest_rules.js` version 0.1.2 / rule-count 136 / "manifest structure differs from HEAD only in version"; `qa_manifest.py` "unexpected manifest additions" | **STALE (superseding decision)** — 0.1.2 pinned the previous release; the second `content_scripts` entry is the intentional G1 wiring. | `qa_a4_dnr.txt:304-324` |
| `dev_container_probe.js` P2, `dev_youtube_tile.js` (a3)/(c)/(h), `qa_tiles_dom.js` (4 rows), `qa_tiles_section_probe.js` N4, `qa_midroll_ad.js` I11, `qa_tiles_static.js` `TILE_CONTAINER_TAGS` / `FIRST_PARTY_CONTENT_SELECTOR` rows | **STALE** — all encode the pre-cell-only / pre-G5 design. | `qa_a4_dom.txt:95-148` |

No other defects found.

### 4. Scope and limits

* **No browser test was performed, every result is stub-DOM/static.** All DOM results come from `node:vm` with QA's
  stub DOM and a hand-built YouTube tree (`qa_a4_dom.txt:151-165`); DNR matching is simulated, not evaluated by
  `chrome.declarativeNetRequest` (`qa_a4_dnr.txt:381-386`); the pruner runs in a `node:vm` page world with a fake
  fetch/XHR/document, not against real YouTube traffic (`qa_a4_page_world.txt:243-252`).
* **sha256 / git-status proof that QA changed no product file.** Each log snapshots the product files before *and*
  after its run, and the pair is identical:

  | file | sha256 (identical before → after) | log |
  |---|---|---|
  | `content/youtube.js` | `b0a6fdf17ef2fbb82d3cad644a6fc5eab08aae7e92795b8c26c679348640df53` | `qa_a4_dom.txt:7-8` vs `:168-179` |
  | `manifest.json` | `91b8a45609b3d7bce4bbd0162ab53dbc19bab32394137236b1f04615dceae337` | `qa_a4_dnr.txt:12` vs `:400`, `:423-425`; `qa_a4_page_world.txt:12` vs `:257-262` |
  | `content/page-world.js` | `98257a49184e7cc54ba271b856bf51461746862a6d0601ff637c19e455b8d9ea` | `qa_a4_dnr.txt:30`; `qa_a4_page_world.txt:11` vs `:256`, `:262` |
  | `rules/ads_trackers.json` | `1ecd36236127206b7cc7fc53b044f31e92d4419412284aedf009ce7fa2c3b86b` | `qa_a4_dnr.txt:11` vs `:399`, `:424` |

  `git status --porcelain` is the same eleven lines before and after (`qa_a4_dnr.txt:14-25` vs `:402-413`;
  `qa_a4_dom.txt:9-13` vs `:170-179`; `qa_a4_page_world.txt:262-263` "sha256 pair unchanged vs step 1: YES /
  git status --porcelain content/ manifest.json unchanged vs step 1: YES"). `.verify/` is git-ignored
  (`.gitignore:13`), so no QA harness or log can appear there; the eleven lines are the Developer / Technical-Writer
  batch, not QA edits. This writing ticket's only write is `QA_REPORT.md`; its closing `git status --porcelain` shows
  those same eleven lines plus ` M QA_REPORT.md` and nothing else — no file under `content/`, `lib/`, `manifest.json`,
  `rules/`, `tools/`, `README.md` or `store/` was changed by A4-4.
* **Harness repair / assertion weakening.** No harness was repaired in any of the three runs and no assertion was
  relaxed: A4-1 records that it did not exit 2, edited nothing and noted harness hashes as integrity proof
  (`qa_a4_dom.txt:64-68`); A4-2's only write was its log, and the two harness edits visible before its run are
  disclosed and narrower/stricter — the all-types requirement is kept for every non-YouTube rule and the manifest
  allow-list grew by exactly the G1 entry, with no check deleted, loosened or skipped (`qa_a4_dnr.txt:326-343`);
  A4-3 ran `exit=1` (not 2), had no `HARNESS ERROR`, made no repair and kept the XHR assertion as written
  (`qa_a4_page_world.txt:234-235`).
* **UNVERIFIED (stated, not filled in):** G7 `/shorts` no-seek gate — the fixture has no `<video>`, so `seekWrites`
  cannot be observed (`qa_a4_dom.txt:153-155`); G7 `tv.youtube.com` host branch — only pathname `/tv` was exercised
  (`:156-158`); G4 "playback advances without an ad segment" — needs a live player (`:159-160`); per-surface absence
  of console calls / stylesheet / skip click — recorded, not asserted (`:161-163`); the A4-D-1 XHR defect was
  demonstrated on a simulated, faithful XHR, not a captured request (`qa_a4_page_world.txt:247-249`); real YouTube
  behaviour, SPA timing and the first-load flag race in Chrome/Firefox (`:250-252`); rule 134's 7 resource types with
  no media is recorded as an observation, not a defect (`qa_a4_dnr.txt:391-393`).

### 5. Open issues (cited, not fixed)

1. **Docs defect `tkt_7240fecd-cc84-45f1-bfed-4608d6a8527a` (P1, docs, Technical Writer) — still open.**
   `README.md:513-516` still claims `tools/check_store_pack.py` "currently prints two `FAIL` lines" and rejects the
   shipped 136-rule file. Already verified independently in `tkt_ced85fa8-a0a9-4c01-a8dc-f27dc15ca908` (the G1c-3
   docs verification, `done`) / `.verify/qa_g1c_docs.txt` — §1 (the checker exits `0` with
   `RESULT: all 63 checks passed`), §2 sweep S2 (the two stale hits at `README.md:513,515`) and §8
   `DEF-G1C-3-1` (expected vs actual, fix direction, owner). It is not re-verified here and not fixed here; the
   paragraph was re-read for this addendum at the same lines and is unchanged.
2. **Stale packaged artifacts — rebuild gated on this addendum.** `python3 .verify/qa_tiles_artifacts.py` reports
   `RESULT: STALE -> zip content/youtube.js is stale; bundle refs/heads/main d4738f6 predates the change`, `exit=0`
   (capture: `.verify/qa_a4_baseline.txt`, the A4 kickoff baseline at 20:43 on 2026-11-30, lines 788-802; not re-run
   by A4-4). Measured there: zip `content/youtube.js` sha256 `16332677…` versus source `b0a6fdf1…`, mismatching
   entries `['content/youtube.js', 'manifest.json', 'rules/ads_trackers.json']`; bundle `refs/heads/main` `d4738f6`.
   The rebuild is owned by **`tkt_ecaf65b3-7cc8-4b9b-8918-160f4a30238a`** (Release Engineer), which must not start
   until this addendum reads PASS or PASS WITH ISSUES — it now reads PASS WITH ISSUES (§6), with A4-D-1 still open.
3. **A4-D-1 (G1 XHR, P2) has no ticket yet.** A4-3 recorded it and stopped at the "no ticket" hard limit; A4-4 has
   the same limit. It needs a Developer ticket carrying the reproduction from `qa_a4_page_world.txt:206-231` before
   G1 can read PASS.

### 6. Overall verdict

**PASS WITH ISSUES.** Across the three A4 logs, 126 of 127 scripted checks pass (`node .verify/qa_a4_dom.js`
`exit=0`, 13/13; `python3 tools/check_ad_rules.py` `exit=0`, 72/72; `node .verify/qa_a4_static.js` `exit=0`, 18/18;
`node .verify/qa_a4_security.js` `exit=0`, 10/10; `node .verify/qa_a4_page_world.js` `exit=1`, 13/14), the
independent G3 audit passes with 0 problems, and G1's MAIN-world manifest wiring matches M1–M6. **G2, G3, G4, G5 and
G7 pass; G1 fails in part**: a player response delivered through `XMLHttpRequest` is not pruned (A4-D-1, P2,
`content/page-world.js:371-404`). That single REAL DEFECT, plus the two documented unverified sub-cases for G7 and
the live-playback half of G4, is why this is not a clean PASS. The release gate for `tkt_ecaf65b3` is met by this
verdict; packaging must still be rebuilt (§5.2) and the G1 XHR gap decided before shipping.

## Addendum 5 — 2026-12-14 — WG-2/WG-3 AdGuard gap-closure batch (independent QA re-derivation)

Ticket `tkt_d184c108-50ef-4bc4-9af1-d8e5c2298117` (WG-4, QA Engineer). This addendum is an independent
re-derivation of the WG-2 / WG-3 batch in the working tree: every number, match decision and rule check
below comes from QA's own scripts under `.verify/qa_wg_*`, not from the Developer's or Writer's report.
**No browser is available in this environment**; every result is static or stub-DOM/`node:vm` (§4).

Tree under test (SHA-256 recorded before QA touched anything, `.verify/qa_wg_git_baseline.txt`):

| file | sha256 |
|---|---|
| `manifest.json` | `c401e71fdd97c14af2a9db892dc8aeeb7fb567ed0e9402663d74dc94a45e273f` (version 0.1.4) |
| `rules/ads_trackers.json` | `1c30f9e27afc7b9da1b25ce51241cd6b9ba5ede6ecbb136908f13b064cdcde23` (157 rules) |
| `content/youtube.js` | `3bf04e83d32a32b10a7303bdf774acaf8be6a0b59f93765026ca0b360f26fbe3` |
| `content/page-world.js` | `4cf0cf1673a1544bb9f1d0000957c080219b59274c042c9b8d128a2bf19c2add` |
| `README.md` | `c0685509267acc43f0f73524b9a916e85e949881f16dcd244c52b95decfeffee` |
| `store/listing.md` | `e1a7f790c9c7a33b3ba2ed134cd1391a5b4b4f181d4e98c84e42a78181526ae9` |
| `ADGUARD_REVIEW.md` | `e67ad976947cbf6a0ee3508c657019f58e427d50458bbbc1e5a53fada019e0d7` |
| `QA_REPORT.md` | `47a6e0f109f908d9e044143aec8f4e2133bf53ea100022b600f737ed28ad30e1` (before this addendum) |

### 1. Check table

Every row was run on the tree above; logs are under `.verify/` and each row names the exact command and
its recorded exit code.

| # | WG-4 check | command (verbatim) | exit | result |
|---|---|---|---|---|
| 1 | `rules/ads_trackers.json` integrity: valid JSON, unique/contiguous ids, action+condition, priorities, resourceTypes convention, no new `main_frame` rule | `python3 .verify/qa_wg_rules.py` | `0` | **PASS** — 165/165 checks; 157 rules, ids 1–157, unique urlFilters, all `block` priority 1, condition keys exactly `urlFilter`+`resourceTypes`, `ping`/`other` on all 157, `object` on 138, `main_frame` on exactly 1–132, no rule 137–157 covers `main_frame` |
| 2 | Rule behaviour with QA's own matcher: 21 must-block + keep-working controls (watch page `main_frame`, `youtubei/v1/player`, `get_video_info` without `adunit`, organic same-site path per first-party rule, non-YouTube host sharing a path fragment); non-vacuity | `python3 .verify/qa_wg_rules.py` | `0` | **PASS** — all 21 must-block probes match, all 21 controls plus 22 shared controls stay allowed; red/green: every must-block URL is allowed by the pre-WG-2 `HEAD` 136-rule file and blocked by the 157-rule file; matcher mutant tests pass; same must-block URL as `main_frame` stays allowed |
| 3 | `manifest.json`: permissions exactly `declarativeNetRequest`+`storage`, no `host_permissions`, no background/service worker, YouTube-only matches, load order/`run_at`, version still 0.1.4 | `python3 .verify/qa_wg_manifest_css.py` | `0` | **PASS** — 46/46 checks; 2 content_scripts entries both `*://*.youtube.com/*`; no css entry; entry 0 `compat → settings → youtube.js` at `document_idle`; entry 1 `page-world.js` at `document_start`, `world: MAIN`; manifest parsed-equal to HEAD; version `0.1.4` |
| 4 | Mobile YouTube DOM behaviour: WG-2 harness + QA's own stub DOM (feed ad cell hidden/marked, organic mobile cell visible, ytm companion ad hidden, setting off → nothing hidden/marked) | `node .verify/dev_mobile_ads.js` and `node .verify/qa_wg_mobile.js` | `0`, `0` | **PASS** — WG-2 harness 10 checks passed; QA harness 19 checks passed; red control against pre-WG-2 `HEAD:content/youtube.js` fails 6 checks (`exit=1`) |
| 5 | Pre-paint CSS (if shipped): manifest `css` entry at `document_start` gated by `html[data-safeblock-adblocking="off"]` | `python3 .verify/qa_wg_manifest_css.py`; `node .verify/qa_wg_mobile.js` | `0`, `0` | **PASS (N/A — not shipped)** — manifest declares no `css` entry at all; G8 pre-paint CSS documented unshipped (`README.md:472-477`, `ADGUARD_REVIEW.md:221-223`); the injected stylesheet is removed/stripped when setting is off or toggled off (mobile harness + regression) |
| 6 | First-party URL-path rules vs AdGuard rule text; no whole-site/ordinary-content path blocked | `python3 .verify/qa_wg_adguard_sources.py` and `python3 .verify/qa_wg_rules.py` | `0`, `0` | **PASS** — all 21 WG-2 filters have an exact source line in `.verify/adguard_rea/base2_2026-12-14.txt` / `tracking3_2026-12-14.txt`; AdGuard's `@@` exceptions exist and their probe URLs stay allowed; all six rules are narrow path rules; no `||google.com^`/`||googlevideo.com^`/`||google.com/pagead/` rule shipped |
| 7 | Docs vs code (`README.md`, `store/listing.md`, `ADGUARD_REVIEW.md`) and both tools scripts | `python3 .verify/qa_wg_docs.py`; `python3 tools/check_ad_rules.py`; `python3 tools/check_store_pack.py` | `0`, `0`, `0` | **PASS on code/rules claims** — rule counts, resource-type counts, check counts (244/63), XHR wording, mobile selector coverage and G8/unshipped claims all match; 3 Low docs/comment findings (§3) recorded as observations |
| 8 | Regression: existing harnesses relevant to the touched files and broader suite | 14 `node .verify/...` commands in `.verify/qa_wg_regression.txt` | all `0` | **PASS** — `dev_page_world.js` 8 checks, `dev_mobile_ads.js` 10, `dev_dom_gaps.js` 7, `qa_a4_dom.js` 13, `qa_youtube_feed_dom.js` all pass, `qa_tiles_dom.js` 16, `qa_midroll_ad.js` 15, `qa_a4_page_world.js` 14, `qa_a4_static.js` 18, `qa_a4_security.js` 10, `check_scope.js`, `check_amo_manifest.js`, `check_resource_types.js`, `check_youtube_feed.js` all pass; no pre-existing failure observed |

QA-added checks across the six scripts: **165 + 46 + 19 + 105 + 53 = 388 checks, all pass**; the two
shipped tools add **244 + 63 = 307 checks, both exit 0**; plus the WG-2 mobile harness (10 checks) and the
14-harness regression run.

### 2. Key output, verbatim

`python3 .verify/qa_wg_rules.py` — `exit=0` (`.verify/qa_wg_rules.txt`):

```
PASS  rule count is 157 (136 pre-WG-2 + 21 WG-2)
PASS  ids are contiguous 1..157
PASS  every rule has an action object with type block
PASS  condition keys are exactly urlFilter+resourceTypes (no scoping/additions)
PASS  all 157 rules include ping
PASS  all 157 rules include other
PASS  main_frame is present on exactly the 132 pre-WG-2 domain/pre-roll rules (1-132)
PASS  media is present on exactly rules 110-132 (23 rules)
PASS  rule 137 is the red/green change: baseline HEAD allowed it, new blocks it
PASS  rule 137 keeps control allowed: https://www.youtube.com/pcs/activeview?other=1 [xmlhttprequest] (activeview without xai param)
PASS  rule 157 BLOCKS https://redirector.googlevideo.com/initplayback?source=youtube&pl=1&c=TVHTML5&oad=1 [xmlhttprequest]
PASS  control allowed [watch page main_frame] https://www.youtube.com/watch?v=dQw4w9WgXcQ [main_frame]
PASS  control allowed [youtube.com as subdomain of evil host] https://youtube.com.evil.example/pagead/ads [main_frame]
PASS  non-vacuity: all 21 must-block probes match at least one rule
PASS  non-vacuity: all 22 shared controls are allowed
PASS  red/green resource type: rule 137 URL blocked as xhr, allowed as main_frame
RESULT: all 165 checks passed
```

`python3 .verify/qa_wg_manifest_css.py` — `exit=0` (`.verify/qa_wg_manifest_css.txt`):

```
PASS  manifest version is still 0.1.4
PASS  permissions are exactly declarativeNetRequest + storage
PASS  manifest has no 'host_permissions' key
PASS  manifest has no 'background' key
PASS  manifest has no 'service_worker' key
PASS  content_scripts has exactly 2 entries
PASS  content_scripts entries all match *://*.youtube.com/*
PASS  entry 0 js load order is compat -> settings -> youtube.js
PASS  entry 0 run_at is document_idle
PASS  entry 1 run_at is document_start
PASS  entry 1 world is MAIN
PASS  no content_scripts entry declares a css file
RESULT: all 46 checks passed
```

Mobile harness, green and red (`.verify/qa_wg_mobile.txt`). Current tree — `exit=0`:

```
PASS  m.youtube.com injects the stylesheet with all 3 mobile selectors
PASS  mobile feed ad cell is marked safeblock-hidden-tile
INFO  feed ad slot hidden_by="ytm-rich-item-renderer > ad-slot-renderer"
PASS  mobile feed ad renderer is hidden by the AdGuard mobile selector
INFO  typed companion ad hidden_by="ytm-companion-slot[data-content-type] > ytm-companion-ad-renderer"
PASS  ytm companion ad inside [data-content-type] slot is hidden
INFO  untyped companion ad hidden_by=null
PASS  organic mobile cell and its video are visible and unmarked
PASS  adBlocking off: no style injected
PASS  adBlocking off: zero tile markers
PASS  toggle off: style removed and markers stripped
PASS  toggle on: style and mobile marking restored
19 mobile check(s) passed
exit=0
```

Red control — `git show HEAD:content/youtube.js > /tmp/qa_wg_old_youtube.js` then
`SAFEBLOCK_YOUTUBE_SRC=/tmp/qa_wg_old_youtube.js node .verify/qa_wg_mobile.js` — `exit=1`:

```
FAIL  m.youtube.com injects the stylesheet with all 3 mobile selectors -- ["#player-ads", ...]
FAIL  mobile feed ad cell is marked safeblock-hidden-tile -- classes=
FAIL  mobile feed ad renderer is hidden by the AdGuard mobile selector -- null
FAIL  lazy-list > ad-slot-renderer ad slot is hidden -- null
FAIL  ytm companion ad inside [data-content-type] slot is hidden -- null
6 check(s) failed
```

WG-2's own harness also re-run: `node .verify/dev_mobile_ads.js` — `exit=0`:
`10 mobile ad check(s) passed` (`.verify/qa_wg_regression.txt:9-14`).

`python3 .verify/qa_wg_adguard_sources.py` — `exit=0` (`.verify/qa_wg_adguard_sources.txt`):

```
INFO  rule 137 <- tracking3_2026-12-14.txt:132405  ||youtube.com/pcs/activeview?xai=
INFO  rule 152 <- base2_2026-12-14.txt:142586  ||google.com/pagead/1p-user-list/
INFO  rule 157 <- base2_2026-12-14.txt:44251  ||googlevideo.com/initplayback?source=youtube&*&c=TVHTML5&oad=$xmlhttprequest,domain=youtube.com
INFO  rule 157 SAFEBLOCK DROPPED MODIFIER: $xmlhttprequest,domain=youtube.com
PASS  AdGuard line exists: @@||s.youtube.com/api/stats/playback? (tracking3_2026-12-14.txt)
PASS  AdGuard line exists: @@||google.com/pagead/landing$domain=godaddy.com (base2_2026-12-14.txt)
PASS  absent whole-site/broad filter '||google.com/pagead/'
RESULT: all 105 checks passed
```

`python3 .verify/qa_wg_docs.py` — `exit=0` (`.verify/qa_wg_docs.txt`):

```
INFO  tools/check_ad_rules.py exit=0 tail='RESULT: all 244 checks passed'
INFO  tools/check_store_pack.py exit=0 tail='RESULT: all 63 checks passed'
PASS  README check counts match actual tool output (244 and 63)
PASS  code declares exactly the three AdGuard mobile selectors
PASS  manifest declares no css content-script entry
PASS  listed grep returns no output (exit 1 = no match)
RESULT: all 53 checks passed (3 observation(s))
```

Tools, standalone (`.verify/qa_wg_tools.txt`):

```
$ python3 tools/check_ad_rules.py
RESULT: all 244 checks passed
exit=0

$ python3 tools/check_store_pack.py
RESULT: all 63 checks passed
exit=0
```

Regression (`.verify/qa_wg_regression.txt`), every command `exit=0`:

```
node .verify/dev_page_world.js        all page-world checks passed
node .verify/dev_mobile_ads.js        10 mobile ad check(s) passed
node .verify/dev_dom_gaps.js          7 gap check(s) passed
node .verify/qa_a4_dom.js             13 DOM checks passed
node .verify/qa_youtube_feed_dom.js   all independent QA checks passed
node .verify/qa_tiles_dom.js          16 checks passed
node .verify/qa_midroll_ad.js         15 check(s) passed
node .verify/qa_a4_page_world.js      14 page-world checks passed
node .verify/qa_a4_static.js          18 static checks passed
node .verify/qa_a4_security.js        10 security checks passed
node .verify/check_scope.js           all checks passed
node .verify/check_amo_manifest.js    all checks passed
node .verify/check_resource_types.js  all checks passed
node .verify/check_youtube_feed.js    all checks passed
```

### 3. Defect list (findings for the PM to ticket; QA made no product/doc edit)

No blocker or high-severity defect was found. All executable checks pass; the findings below are Low
docs/comment accuracy issues plus one scope question and one low-risk rule-modifier deviation.

| id | severity | locus | finding | fix direction |
|---|---|---|---|---|
| **WG4-D1** | **Low (docs)** | `README.md:525-526` | Known-issues says the `m.youtube.com` selectors "have no live or stub-DOM mobile fixture recorded". A stub-DOM mobile fixture exists at `.verify/dev_mobile_ads.js` (WG-2, 10 checks, exit 0) and this Addendum 5 records independent stub-DOM mobile results (`.verify/qa_wg_mobile.js`, 19 checks). | Reword to "no *live* mobile fixture recorded; stub-DOM covered by `.verify/dev_mobile_ads.js` and QA_REPORT.md Addendum 5", or qualify the sentence to the pre-Addendum-5 record. |
| **WG4-D2** | **Low (docs)** | `ADGUARD_REVIEW.md:220-221` | §9 status note credits WG-2 with having "closed the G1 XHR path in `content/page-world.js`". `content/page-world.js` is unmodified versus `HEAD`; `patchXhr()` already exists in HEAD commit `91c5160` ("Prune player responses delivered through XMLHttpRequest (G1 / A4-D-1)"), which predates the WG-2 working-tree changes. The shipped tree does have the fix; only the attribution is wrong. | Attribute the XHR closure to `91c5160` / the G1 XHR ticket, not WG-2. |
| **WG4-D3** | **Low (code comment)** | `content/youtube.js:83-84` | Comment cites "AdGuard Base filter 2.5.11.62 lines 152586, 152589, 152590" for the three mobile selectors. In the fresh `base2_2026-12-14.txt` (Base 2.5.11.62) those selectors are at lines **155290, 155293, 155294**; lines 152586/152589/152590 belong to the older `filter_2.txt` capture (`.verify/adguard_rea/filter_lists.txt:74-76`). The selector text itself matches exactly. | Update the line numbers to `155290, 155293, 155294` (or drop line numbers and keep the version). |
| **WG4-O1** | **Info / scope** | `ADGUARD_REVIEW.md:289-296`, `:315-457` | §9.2 tags W1 (7 Base rules), W2 (14 tracker rules) and W3 (`removeparam` redirect) as **IMPLEMENT**, but `rules/ads_trackers.json` contains none of them (no `ezojs`/`stickyadstv`/`adthrive`/`mediavine`/`adjust`/`analytics.google`/`plausible`/`segment`/`heap-api` rules, no `redirect` action). The WG-2 ticket summary (mobile YouTube DOM, YouTube-family tracking endpoints, first-party URL paths, pre-paint CSS) matches the shipped 137–157 batch, and WG-2's log explicitly records G8 as skipped. | PM to confirm scope: either drop/mark W1–W3 as deferred in §9.2, or open a ticket for them. Not a defect in the 137–157 batch checked here. |
| **WG4-R1** | **Low (risk / observation)** | `rules/ads_trackers.json:3050-3063` (rule 157) | Rule 157 reproduces the AdGuard urlFilter exactly but drops AdGuard's `$xmlhttprequest,domain=youtube.com` modifier: SafeBlock applies it to `xmlhttprequest`, `ping` and `other` from any initiator (the file convention has only `urlFilter`+`resourceTypes`, no initiator scoping). The path requires `source=youtube&…&c=TVHTML5&oad=`, and the organic `videoplayback` and non-TVP `initplayback` controls stay allowed, so ordinary-content risk is low. | No action required for this batch; if initiator scoping becomes available (W7), scope it to `youtube.com`. |

### 4. Scope, no-browser caveat, and residual risks

- **No browser test was performed.** All DNR checks use QA's own regex translation of the `urlFilter`
  syntax (`||`, `*`, `^`, `|`) and simulate the `resourceTypes` gate; they are not evaluated by
  `chrome.declarativeNetRequest` in Chrome or Firefox. Rule matching, precedence and redirect/allow
  semantics in the engines are unverified here. All mobile/DOM results come from `node:vm` with QA's own
  stub DOM (`qa_wg_mobile.js`) and the Developer's stub DOM (`dev_mobile_ads.js`), not from live
  `m.youtube.com` traffic. The `m.youtube.com` selector coverage is therefore **stub-DOM only**.
- **Not verifiable without a browser:** real YouTube / m.youtube.com DOM and Lit component names, live
  SPA timing, actual network enforcement of rules 137–157, AdGuard-vs-SafeBlock efficacy, pre-paint paint
  timing (G8 is unshipped anyway), and real `XMLHttpRequest`/`fetch` behavior against YouTube's player.
- **Pre-paint CSS (check 5) is N/A, not tested as shipped,** because no CSS content-script entry exists;
  the related `data-safeblock-adblocking="off"` off-race is documented in `README.md:119-129` and the
  injected stylesheet's on/off/toggle behavior is exercised in the mobile stub-DOM harness.
- **QA touched no product, rule, test or docs file other than `QA_REPORT.md`.** `.verify/qa_wg_*` scripts
  and logs are the only added files (`.verify/` is git-ignored at `.gitignore:13`). Baseline
  (`git status --short`, `.verify/qa_wg_git_baseline.txt`) had the six WG-2/WG-3 working-tree edits
  (`ADGUARD_REVIEW.md`, `README.md`, `content/youtube.js`, `rules/ads_trackers.json`, `store/listing.md`,
  `tools/check_ad_rules.py`); the final check (`.verify/qa_wg_final_git.txt`) shows those six files with
  unchanged SHA-256 plus only ` M QA_REPORT.md`.
- **Not re-derived:** the Developer's `.verify/dev_*` and QA's older `.verify/qa_*` harness internals were
  executed, not line-reviewed; `store/privacy-policy.md` and screenshots were covered only by
  `tools/check_store_pack.py` (63/63). The two `tools/*.py` scripts were run, and their diffs were
  inspected for weakened assertions (only the `SAMPLES` loop line changed in `tools/check_ad_rules.py` to
  extend the probe list; no check was deleted).

### 5. Verdict

**PASS WITH ISSUES.** All eight WG-4 checks pass on executable evidence: the 157-rule file is structurally
sound, all 21 WG-2 rules block their target requests and leave every required keep-working control allowed,
the matcher is non-vacuous with baseline→new red/green flips, the manifest is unchanged at 0.1.4 with
YouTube-only content scripts and no pre-paint CSS, the mobile stub-DOM behavior works on `m.youtube.com`
and fails on the pre-WG-2 script, the AdGuard citations exist verbatim, and all 14 regression harnesses
and both shipped checkers exit 0. The issues are Low docs/comment findings only (`WG4-D1`, `WG4-D2`,
`WG4-D3`), plus the §9.2 W1–W3 scope question (`WG4-O1`) and the rule-157 initiator-modifier risk
(`WG4-R1`); none is a blocker or high-severity defect. All mobile results remain stub-DOM only — no
browser was available. The release gate for WG-5 ("PASS or PASS WITH ISSUES with no blocker/high defect
open") is met, subject to the PM deciding whether to fix the three Low docs/comment items before or after
the 0.1.5 packaging commit.
