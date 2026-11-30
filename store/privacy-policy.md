# SafeBlock Privacy Policy

Last updated: 2026-11-25

SafeBlock is a browser extension that blocks ad and tracker domains, handles the
ads YouTube serves from its own domain, and can optionally block known adult
domains. This policy covers the extension itself, on Chrome and on Firefox.

**Short version: SafeBlock does not collect, transmit, sell or share any data.
It has no servers, no analytics and no account system.**

---

## 1. What SafeBlock stores

Two on/off switches, in the browser's own extension storage
(`browser.storage.local`):

| Stored value | Meaning | Default |
|---|---|---|
| `adBlocking` | whether ad and tracker blocking is on | `true` |
| `adultFilter` | whether the optional adult-domain filter is on | `false` |

These are the only values SafeBlock writes. They stay on your device, are not
sent to SafeBlock or to anyone else, and are deleted when you uninstall the
extension. SafeBlock does not use `storage.sync`, so the values are never copied
to a browser account or to another machine.

## 2. What SafeBlock does not do

- **No data collection and no transmission.** There is no telemetry, no
  analytics, no crash reporting, no advertising identifier and no server to send
  anything to.
- **No network requests from extension code.** SafeBlock calls no `fetch`, no
  `XMLHttpRequest`, no WebSocket and no beacon. The page-world YouTube script
  wraps the page's own `fetch` so it can read a player response on the way past,
  but it starts no request of its own and does not change the address a request
  goes to. The block lists are static files inside the extension package, not
  downloads.
- **No remote code.** All code is in the package. Nothing is fetched, evaluated
  or injected at runtime.
- **No browsing history, tabs, cookies or page content.** SafeBlock does not
  request those permissions and does not read page text or form fields. The only
  part of the page address it reads is the host and path, to tell a `/watch`
  page from `/tv`, `tv.youtube.com`, `/embed/` and `/shorts/`; it keeps no record
  of it.
- **No logging.** The shipped code writes no console output and no files, so
  there is no local log to grow, leak or hand over.
- **No selling or sharing.** There is nothing to sell or share: no data leaves
  your browser.

## 3. Permissions and why they exist

| Permission | Used for | What it does **not** do |
|---|---|---|
| `declarativeNetRequest` | Applying SafeBlock's two static block lists through the browser's own networking engine. The only `declarativeNetRequest` call the extension makes is `updateEnabledRulesets()`, when you flip a toggle. | No `webRequest` access, no redirect or header rewriting, no reading of request data by extension code. |
| `storage` | Remembering the two switches above, and telling the YouTube script when one changes. | Nothing else is written; no page data is stored. |
| Access to `youtube.com` (two content scripts) | Dismissing YouTube's ads when ad blocking is on (see §4). | No access to any other site. There is no all-sites permission. |

## 4. What happens on YouTube

YouTube's in-stream, in-feed, sidebar and masthead ads are served from
youtube.com itself, so a domain block list cannot remove them. Two content
scripts, both declared for `youtube.com` only, therefore run on YouTube pages.
They:

- remove the ad entries from YouTube's player response before the player reads
  them, in the page's own JavaScript world;
- click YouTube's own "Skip" button when it appears;
- fast-forward an in-stream ad video to its end, but only when that end is
  already buffered, so the player never jumps into data it does not have;
- hide YouTube's ad-only elements (player ad slots, in-feed and promoted cards,
  masthead and banner ads) with an injected stylesheet;
- mark the feed tile that wraps an ad so the empty grid cell is hidden with it.

The scripts look only at YouTube's ad elements and their element names and class
names and at the player response needed to remove its ad entries. They do not
read page text, form input, video titles, watch history or account information,
and they send nothing anywhere. When you turn ad blocking off the DOM script
removes its stylesheet and markers and detaches its listeners, and the page-world
script stops rewriting the player response; one passive storage listener stays
registered so the switch can start them again without a page reload.

## 5. The optional adult-domain filter

The adult filter is **off by default** and only turns on after you confirm a
dialog. It is a static list of adult domains blocked at the network layer, in the
same way as the ad list. It does not inspect page content, it does not classify
what you are looking at, it records nothing, and turning it off restores access
immediately.

## 6. Blocking happens locally

The block lists are part of the extension package. The browser matches requests
against them on your device. SafeBlock is not told which requests were blocked,
because it does not subscribe to any matching events and keeps no counters — so
no record of your browsing exists anywhere, including on your own disk.

## 7. Third parties

SafeBlock uses no third-party service, SDK, font, script or analytics provider.
Domain names appear in the block lists for identification only. If you use a
browser account, your browser vendor's own privacy policy applies to the browser
itself — that is outside SafeBlock's control and unrelated to this extension.

## 8. Children

SafeBlock collects no data from anyone, including children under 13.

## 9. Changes to this policy

If a future version of SafeBlock ever handles data differently, this document
will be updated before that version is published, and the change will be visible
in the repository history linked below.

## 10. Contact

Questions or a correction to this policy: open an issue at
<https://github.com/radu1006/SafeBlock/issues>, or use the developer contact email
shown on the Chrome Web Store listing.

Source code: <https://github.com/radu1006/SafeBlock>
