# SafeBlock — Chrome Web Store submission pack

Everything the Chrome Web Store asks for when it refuses to publish with:

> A justification for declarativeNetRequest is required…
> A justification for host permission use is required…
> A justification for storage is required…
> At least one screenshot or video is required…
> The single purpose description is required…
> To publish your item, you must certify that your data usage complies…
> You must provide a contact email…
> You must verify the publisher's contact email…

Each item below is copy-paste text or a click path. Nothing here changes the
extension: `manifest.json`, `lib/`, `content/`, `popup/`, `options/`, `rules/` and
`icons/` are untouched, and `safeblock-extension.zip` is the same build
(`0.1.12`).

## 0. Where each field goes

| Store field | Tab | Paste from |
|---|---|---|
| Single purpose | Privacy practices | §3 |
| `declarativeNetRequest` justification | Privacy practices → Permissions | §4.1 |
| `storage` justification | Privacy practices → Permissions | §4.2 |
| Host permission justification | Privacy practices → Permissions | §4.3 |
| Data usage checkboxes + certification | Privacy practices → Data usage | §5 |
| Remote code | Privacy practices | §6 |
| Privacy policy URL | Privacy practices | §7 |
| Screenshots | Store listing → Graphic assets | §8 (`store/screenshots/`) |
| Contact email + verification | Dashboard → **Settings** (publisher, not the item) | §9 |
| Name / summary / description / category | Store listing → Product details | §2 |

Order that works: fill the item (Privacy practices, Graphic assets), **Save
Draft**, then the publisher settings in §9, then submit. The contact-email
verification in §9 is independent of the item and can be started first, because
the email has to arrive and be clicked before publishing is allowed.

## 1. What the extension actually is (the facts these answers rely on)

| Fact | Where it is verifiable |
|---|---|
| Manifest V3, version `0.1.12`, permissions exactly `declarativeNetRequest` + `storage` | `manifest.json:2,4,6-9` |
| No `host_permissions`, no `webRequest`, no background page or service worker, no `<all_urls>` | `manifest.json` (whole file) |
| Two **static** rulesets: `ads_trackers` (167 rules, ids 1–167, priority 1, enabled) and `adult_filter` (181 rules, ids 1000–1180, priority 2, **disabled**) | `manifest.json:10-23`, `rules/*.json` |
| Every rule is `{"type": "block"}` — no redirect, no header rewrite | `python3 -c "import json;print({r['action']['type'] for r in json.load(open('rules/ads_trackers.json'))})"` |
| Three content scripts, all site-scoped: two YouTube only (`*://*.youtube.com/*`) — an isolated-world DOM pass and a page-world (`world: "MAIN"`) player-response pruner — plus one EPORNER only (`*://*.eporner.com/*`) that hides the in-player ad overlay | `manifest.json:24-57` |
| Storage holds exactly two booleans, `adBlocking` (default `true`) and `adultFilter` (default `false`), in `storage.local` | `lib/settings.js:9-12` |
| No outbound network calls, no `console.*`, no remote code | `grep -nE "console\.|eval\(|new Function|sendBeacon" lib/*.js content/*.js popup/*.js options/*.js` → no output; `content/page-world.js` only wraps the page's own `fetch` and `XMLHttpRequest` |

These are the claims the justifications below make. If the code changes, the
justifications have to change with it — a reviewer can read the package.

## 2. Store listing fields

**Name** (already set): `SafeBlock`

**Summary** (132 characters max) — 117 characters, verified:

```
Blocks ads and trackers with the browser's own rule engine, and cleans up the ads YouTube serves from its own domain.
```

**Category:** `Productivity` · **Language:** `English (United States)`

**Homepage URL:** `https://github.com/radu1006/SafeBlock`

**Support URL:** `https://github.com/radu1006/SafeBlock/issues`

**Detailed description** (16,000 characters max) — paste as-is:

```
SafeBlock blocks advertising and tracking requests before they load, and it removes the ads YouTube serves from its own domain.

WHAT IT DOES

• Ad and tracker blocking. Two static block lists are applied by the browser's own declarativeNetRequest engine, so the blocking happens in the browser, not in extension JavaScript. The main list covers ad and tracker hosts and is on from the moment you install it.

• YouTube ad handling. YouTube's ads are served from youtube.com itself, so a domain list cannot remove them. On YouTube pages — and only there — SafeBlock clicks the Skip button when it appears, fast-forwards an in-stream ad to its end when that end is already buffered (and resumes playback if the playhead does not move), and hides ad slots: player overlays, in-feed and shelf sponsored cards, sidebar and search ads, masthead banners, and the merch, shopping and product overlays. When an ad sits in a feed tile, the whole tile is hidden so no blank grid cell is left behind; on Shorts that is the reel's own cell. Hiding is cell-only: a section or list that holds an ad next to ordinary results is never collapsed, so those results stay visible. Three mobile-only selector rules cover m.youtube.com (the mobile site), alongside the desktop selectors. Four YouTube ad-break/pagead/get_video_info/stats endpoints and a set of YouTube-family tracking beacons are blocked by the network rule list, while the ordinary player request stays allowed so playback metadata still loads. In the page's own JavaScript world, a second YouTube-only script also removes the ad entries from the player response on /watch before the player reads them — whether the page fetched it with fetch or XMLHttpRequest — which stops an ad from existing rather than dismissing it. That script runs only on /watch: /tv, /embed/ and /shorts/ are left alone, and on Firefox before 128, which ignores page-world injection, it stays inert and the network rules plus the ordinary page handling are what remain. A mid-roll ad whose end has not been fetched yet is not seeked; it plays through with YouTube's own countdown and Skip button still usable.

• Optional adult-domain filter. A second block list covers known adult domains. It is off until you turn it on, it asks for confirmation first, and it is a domain list only: it does not inspect or classify page content.

WHAT IT DOES NOT DO

• No data collection. No telemetry, no analytics, no crash reporting. There is no server and no account.
• No network requests from the extension. The block lists are static files in the package; nothing is downloaded.
• No remote code. All code ships in the package.
• No logging, no browsing history, no cookies, no reading of page text or form fields. The YouTube scripts read the page's host and path only to tell a /watch page from /tv, tv.youtube.com, /embed/ and /shorts/, and read the player response only to remove its ad entries; they keep no record of either.
• No new tab page, no search replacement, no toolbar buttons beyond its own popup.

SETTINGS

Two switches, in the toolbar popup and on the options page: "Block ads and trackers" (on by default) and "Block adult content (opt-in)" (off by default). Changes apply immediately; already-loaded pages may need a refresh.

PRIVACY

SafeBlock stores only those two switches, on your device. The full policy is at https://github.com/radu1006/SafeBlock/blob/main/store/privacy-policy.md

LICENSE AND SOURCE

Apache License 2.0. Source code, issue tracker and the block lists: https://github.com/radu1006/SafeBlock
```

## 3. Single purpose description

The dashboard accepts a sentence or a short paragraph. Send the paragraph: the
store's "narrowest possible purpose" test is easier to pass when the one purpose
is stated and the three lists are shown to serve it.

```
SafeBlock has one purpose: blocking unwanted content before it reaches the page. It ships two static declarativeNetRequest rule lists, and both do the same job — they block requests to domains: advertising and tracking hosts (on by default) and known adult domains (opt-in, off by default). The two YouTube content scripts serve that same purpose on the one site where a domain rule cannot: YouTube serves its ads from youtube.com itself, so the isolated-world script dismisses and hides those ads, and the page-world script deletes their entries (adPlacements, playerAds, adSlots) from YouTube's player response before the player reads them. Removing an ad from a first-party response is the same ad-blocking purpose applied one step earlier, not a second feature: it touches only those ad keys and leaves every other field of the response as it was. There is no second feature: no bookmarking, no shopping or price comparison, no new tab page, no search replacement, and no data collection.
```

Shorter alternative if the field is tight:

```
SafeBlock blocks unwanted web requests: ad and tracker domains by default, and known adult domains if the user opts in. Its only other component handles YouTube ads that cannot be blocked at the network layer, because YouTube serves them from its own domain.
```

## 4. Permission justifications

### 4.1 `declarativeNetRequest`

```
SafeBlock is an ad and tracker blocker, so declarativeNetRequest is the product itself: the extension ships two static rule lists inside the package (rules/ads_trackers.json, 167 rules; rules/adult_filter.json, 181 rules) and the browser applies them. All rules are static JSON, every action is "block", and the only declarativeNetRequest API call extension code makes is updateEnabledRulesets(), which runs when the user flips a toggle. This is the least-privilege way to block requests: there is no blocking webRequest permission, no background page, and no request data is ever read by extension JavaScript. Without this permission the extension cannot block anything at all.
```

### 4.2 `storage`

```
Used only to remember the user's two on/off switches, in browser.storage.local: adBlocking (default true) and adultFilter (default false). The toolbar popup and the options page both read them so the two surfaces cannot disagree, and the YouTube content script subscribes to storage.onChanged so flipping a switch takes effect without a page reload; that listener reads only those two keys. The choice survives a browser restart. Nothing else is written — no URLs, page titles, history, cookies or page content — and storage.sync is not used, so the values never leave the device. Without this permission every toggle would reset on restart and the opt-in adult filter could not be remembered.
```

### 4.3 Host permission (the YouTube and EPORNER content scripts)

There is no `host_permissions` key in the manifest; the host access comes from
the three `content_scripts` entries: two matching `*://*.youtube.com/*` and one
matching `*://*.eporner.com/*`. If the dashboard lists `youtube.com` and
`eporner.com` (or their match patterns) as the requested hosts, this is the
justification for them:

```
The only site access SafeBlock requests is YouTube and EPORNER. Two YouTube content scripts (*://*.youtube.com/*) handle ads served from youtube.com itself: an isolated-world pass clicks Skip, fast-forwards only buffered ads, and hides ad-only containers, while a page-world script on /watch deletes ad keys from the player response before it is read. One EPORNER content script (*://*.eporner.com/*) hides the site's ad-only in-player overlay (.vjs-inplayer-container, #adPlayerIfr, #adPlayerIfrMob) with an injected stylesheet while ad blocking is on, since the overlay element is first-party DOM even after its ad request is blocked. Scope is those two domains: no <all_urls> pattern, no host_permissions key. The scripts read no page text or form input and transmit nothing. All passes stop when adBlocking is switched off.
```

If the dashboard shows **no host permissions at all**, paste the same text with
the first clause adjusted to "SafeBlock requests no host permissions; the only
site access is the YouTube and EPORNER content scripts below, declared with the
`*://*.youtube.com/*` and `*://*.eporner.com/*` match patterns" — the reviewers
still want the scoped hosts explained.

## 5. Privacy practices → Data usage

1. **Data types:** leave every category **unchecked** (personally identifiable
   information, health, financial, authentication, personal communications,
   location, web history, user activity, website content — all none). Nothing
   leaves the device, which is the store's definition of collection.
   If a reviewer asks about "website content": the YouTube content scripts do
   read page elements and the player response, but they read them locally to
   hide ads and prune its ad entries, and transmit nothing, so that category
   stays unchecked too — the store's categories are about data that leaves the
   device.
2. **Certifications:** check all three statements — they are true for an
   extension that transfers nothing:
   - I do not sell or transfer user data to third parties, outside of the
     approved use cases.
   - I do not use or transfer user data for purposes that are unrelated to my
     item's single purpose.
   - I do not use or transfer user data to determine creditworthiness or for
     lending purposes.
3. **Compliance certification:** tick *"I certify that my data usage complies
   with the Chrome Web Store Developer Program Policies"* — this is the checkbox
   the publish error names. It can only be ticked after the section above is
   filled in, so fill, then tick, then **Save Draft**.

## 6. Remote code

Answer **"No, I am not using remote code."** All code is in the package; there is
no `eval`, no `new Function`, no dynamic `import()`, no remote script tag and no
downloaded rule list. The two rule lists are JSON files inside the archive.

## 7. Privacy policy URL

```
https://github.com/radu1006/SafeBlock/blob/main/store/privacy-policy.md
```

The policy is committed at [`store/privacy-policy.md`](privacy-policy.md), so the
URL resolves once that commit is pushed to the public repository — check it in a
browser before you paste it. Any public host works; if you prefer a shorter
address, publish the same file (for example with GitHub Pages) and paste that URL
instead. The field is not optional in practice: an item that can affect what a
site loads should link a policy even when it collects nothing.

## 8. Screenshots

Two 1280×800 PNGs, both accepted by the store (it requires 1280×800 or 640×400
and at least one image):

| File | Size | Shows |
|---|---|---|
| `store/screenshots/screenshot-1-popup-1280x800.png` | 405,367 B | The toolbar popup: "Block ads and trackers" on, "Block adult content (opt-in)" off |
| `store/screenshots/screenshot-2-options-1280x800.png` | 345,695 B | The options page, including the note that the adult filter is off until it is confirmed |

They are drawings of the shipped UI, produced by `tools/make_store_screenshots.js`
from the metrics and strings in `popup/popup.css`, `popup/popup.html`,
`options/options.css` and `options/options.html` — not captures of a running
browser, because this repository has no browser binary. Two consequences worth
knowing before you upload:

- They show the real labels, the real default state and the real layout, so they
  are accurate about what the extension looks like. They are not pixel-identical
  to a screenshot (font rendering differs per OS).
- A literal capture is a drop-in replacement: open the popup (or the options
  page) in Chrome, size the window/viewport to 1280×800 with DevTools' device
  toolbar, capture the screenshot, and overwrite the file with the same name. See
  [`screenshots/README.md`](screenshots/README.md).

The store icon is `icons/icon128.png` (128×128), already in the package.

## 9. Contact email and verification (publisher settings, not the item)

This is the one blocker that cannot be fixed from the repository.

1. Open the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
   and go to **Settings** (the gear, publisher-level — *not* the item's tabs).
2. Under **Publisher contact email**, enter a mailbox you actually monitor and
   **Save**. It is the publisher's contact for the item and can be shown on the
   listing, so prefer a mailbox you are willing to make public over a personal
   one.
3. Open the verification mail Google sends ("Verify your email address for the
   Chrome Web Store") and click the link. The dashboard's Settings page then
   shows the address as verified.
4. If the mail does not arrive within a few minutes, check spam, then re-send
   from Settings; the link expires, and changing the address later restarts
   verification.
5. Publishing also requires **2-Step Verification** on the Google account that
   owns the developer account. If that is not enabled, the dashboard sends you to
   <https://myaccount.google.com/security> before it will accept a submission.

## 10. Pre-submit checklist

Run through this before pressing **Submit for review**:

- [ ] Privacy practices → **Single purpose** filled (§3)
- [ ] Privacy practices → **Justification** for `declarativeNetRequest` (§4.1)
- [ ] Privacy practices → **Justification** for `storage` (§4.2)
- [ ] Privacy practices → **Justification** for host permission / YouTube (§4.3)
- [ ] Privacy practices → **Data usage** categories unchecked, three statements
      checked, compliance certification ticked (§5)
- [ ] Privacy practices → **Remote code**: No (§6)
- [ ] Privacy practices → **Privacy policy URL** filled and loads in a browser (§7)
- [ ] Store listing → **At least one screenshot** uploaded (§8), icon 128×128
- [ ] Store listing → summary, description, category, homepage/support URL (§2)
- [ ] Dashboard → **Settings**: contact email entered **and verified** (§9)
- [ ] 2-Step Verification on the publisher account (§9.5)
- [ ] **Save Draft**, reload the item, confirm no error banner remains
- [ ] Upload `safeblock-extension.zip` (0.1.12) if the draft still holds an older
      build, then **Submit for review**

## 11. What reviewers may still question

| Topic | Prepared answer |
|---|---|
| "Three features, one purpose?" | §3 states the purpose (blocking unwanted content) and shows both YouTube scripts are the same purpose where a domain rule cannot reach — including deleting the ad keys from the player response, which is pruning, not a second feature. |
| "Why does a blocker need YouTube access?" | §4.3: YouTube's ads are first-party, so no network rule can block them; the DOM script sees only ad elements, and the page-world script only removes the ad keys from the player response on /watch. |
| "Does the adult list make this mature content?" | No: the package contains a text list of domain names, no adult images or text. The filter is off by default and only blocks domains. |
| "Unrecognised manifest key `browser_specific_settings`" | Expected: it is the Firefox half of the same source tree and Chrome ignores it. It produces a console warning on unpacked load, not a store error. If a reviewer objects, strip that one key from the uploaded build — `rules/`, `lib/` and the content scripts do not depend on it. |
| "Where is the privacy policy?" | §7 URL, plus `store/privacy-policy.md` in the repository. |
| "Is the extension tested in a browser?" | Internal QA is static and stub-DOM only; no live-browser run is recorded in this repository (see `QA_REPORT.md`, Addendum 3 §6, and `RELEASE_REPORT.md` §5). The store's own review would be the first live run — expect a functional rejection if the YouTube selectors have drifted. |

## 12. After publishing

- Turn on the item, then install it from the store and do the smoke test the
  reports still list as unexecuted: confirm a known ad domain is blocked and a
  sponsored YouTube feed tile disappears.
- Update `README.md`'s status line (it currently says nothing is published) and
  `RELEASE_REPORT.md` with the listing URL and the published version.
- Keep `store/listing.md` in step with the code: the justifications quote rule
  counts, permission names and storage keys, all of which a future change can
  invalidate.
