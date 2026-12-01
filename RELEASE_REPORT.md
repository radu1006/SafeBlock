# SafeBlock — Release / Packaging Report

Final task in the pipeline (implementation → QA → security → docs → release).
Date: 2026-11-21. Performed by: Release Engineer. No remote was configured and
**nothing was pushed**.

---

## 1. Artifact

| Field | Value |
|---|---|
| Artifact path | `/home/agentroost/safeblock/safeblock-extension.zip` |
| Size | 12,894 bytes |
| SHA-256 | `b35870faad83152e081c0bae43811b521d4647c251d37fc642c1944f5b29fbab` |
| Files in archive | 17 (extension runtime files only) |
| `manifest.json` at zip root | yes (single entry, no wrapper directory) |
| Reproducible | yes — a rebuild produces the identical SHA-256 |
| Git status of artifact | untracked by design, ignored via `.gitignore` (`*.zip`) |

Contents (paths exactly as stored in the archive):

```
manifest.json
content/adult.js
content/youtube.js
icons/icon16.png
icons/icon48.png
icons/icon128.png
lib/compat.js
lib/rules.js
lib/settings.js
options/options.css
options/options.html
options/options.js
popup/popup.css
popup/popup.html
popup/popup.js
rules/ads_trackers.json
rules/adult_filter.json
```

Deliberately excluded: `.git/`, `node_modules/`, `__pycache__/`, the zip
itself, `.gitignore`, and the workspace documents `README.md`, `QA_REPORT.md`
and this report (repository/review artifacts, not extension runtime files). No
temporary or verification script lives in the workspace — the verification and
packaging scripts were kept outside the repository, in `/tmp`.

## 2. Git commit

| Field | Value |
|---|---|
| Repository | `/home/agentroost/safeblock` (local only) |
| Branch | `master` |
| Release commit | `80b656d688795759495bfab3a4648cbee1b2c5ae` (`80b656d`) |
| Commit message | `Add SafeBlock MV3 extension (v0.1.0)` |
| Author | `SafeBlock Release Engineer <release@safeblock.local>` (repo-local identity) |
| Files committed | 20 (17 extension files + `README.md`, `QA_REPORT.md`, `.gitignore`) |
| Remote / push | no remote configured (`git remote -v` is empty); nothing pushed |

The repository existed but had no commits; `git config --global --add
safe.directory /home/agentroost/safeblock` was run as instructed, then the root
commit was created locally. A follow-up commit adds this report.

## 3. Structural verification performed

Verifier: read-only Python script (path resolution, DNR rule integrity, PNG
header parsing, HTML asset resolution, packaging-noise scan) plus `node --check`
and `python3 -m json.tool`. Run against the working tree **and** re-run against
the extracted contents of the built zip.

| Check | Result |
|---|---|
| `manifest.json` parses, `manifest_version` = 3, name/version/description present | pass |
| All 13 manifest references resolve (`rule_resources[].path`, `content_scripts[].js`, `action.default_popup`, `options_ui.page`, 3 icons) | pass |
| `rules/ads_trackers.json`: 109 rules, unique ids 1–109, valid actions/conditions | pass |
| `rules/adult_filter.json`: 181 rules, unique ids 1000–1180, valid actions/conditions | pass |
| Icons are real PNGs at 16×16, 48×48, 128×128 matching their manifest keys | pass |
| `popup/popup.html` and `options/options.html`: 5 local asset refs each resolve | pass |
| `node --check` on all 7 JS files | pass |
| `python3 -m json.tool` on manifest and both rulesets | pass |
| Packaging-noise scan (no `node_modules`, `__pycache__`, `.venv`, temp scripts) | pass |
| **Same 14 checks re-run on the unpacked zip contents** | pass (14 passed, 0 failed) |
| Extracted archive bytes identical to source files (SHA-256 per file) | pass, 17/17 |
| Zip integrity (`zipfile.testzip()`), no directory entries, no absolute/`.` paths | pass |

Negative controls (each run against a throwaway copy; the checker failed every
time, so a green run is meaningful):

| Injected fault | Detected |
|---|---|
| delete `popup/popup.html` | yes — missing manifest reference + missing file |
| re-wrap a ruleset as `{"rules": [...]}` | yes — "is not a JSON array" |
| duplicate rule id in `adult_filter.json` | yes — duplicate id reported |
| replace `icon48.png` with the 128 px image | yes — size mismatch |
| add a `node_modules/` directory | yes — packaging noise |
| truncate a ruleset to invalid JSON | yes — parse error with position |
| break a `popup.html` asset reference | yes — unresolved asset |
| empty tree | yes — manifest missing |

## 4. Defect found and fixed during packaging (needs a QA re-review tick)

**Blocker:** both static ruleset files were shaped as `{"rules": [ ... ]}`. A
file referenced from `declarative_net_request.rule_resources[].path` must be a
**top-level JSON array** of rules — the `{ "rules": [...] }` object is the
`updateDynamicRules()` request shape, not a static ruleset file. With the
previous shape a browser refuses to load the ruleset, so the extension would
not have worked as shipped. QA §2.3 recorded "top-level keys `["rules"]`" and
treated it as valid; that conclusion was wrong.

Change made (mechanical, rule content untouched):

* `rules/ads_trackers.json`, `rules/adult_filter.json` — unwrapped to a
  top-level array; re-serialised with 2-space indent.
* `README.md` — "Customizing the block lists" now says *top-level array*
  instead of "`rules` array", and the post-edit check block adds two
  assertions that the top level of each file is an array.

Evidence that no rule data changed:

```
ads_trackers.json : sem( before["rules"] ) == sem( after )  -> True, 109 rules
adult_filter.json : sem( before["rules"] ) == sem( after )  -> True, 181 rules
```

Both files were compared after parsing (not textually), so ordering,
`urlFilter`, `resourceTypes`, priorities and ids are provably identical.

File hashes before → after:

| File | md5 before (QA §6.1) | md5 after |
|---|---|---|
| `rules/ads_trackers.json` | `b32cdf92f0e12d7fbc709f58e3b60e63` | `f605981d9f4c60afc292ab21e3ce11c1` |
| `rules/adult_filter.json` | `3b7f7ba16bc01d289dc4d0f8fe7bb3a9` | `0091cccb192f6304b3b3390c4392e20c` |

Unchanged relative to QA §6.1: `manifest.json` (`7fad8ca3…`), `lib/compat.js`,
`lib/rules.js`, `lib/settings.js`, `content/adult.js`, `content/youtube.js`,
`popup/popup.js`, `options/options.js`.

This is the only content change made by the packaging step. It should be
acknowledged in QA (a re-run of QA §2.2/§2.3 against the array shape) before
any store submission; the checks above replace that re-run only for the
mechanical properties, not as a fresh QA sign-off.

## 5. Still open after this task

* **D1 (High, QA):** both `content_scripts` entries inject `lib/compat.js` and
  `lib/settings.js`; on YouTube both entries match, so the shared files are
  evaluated twice in one isolate and `const DEFAULT_SETTINGS`
  (`lib/settings.js:3`) throws `SyntaxError: Identifier 'DEFAULT_SETTINGS' has
  already been declared`. Not fixed here — it is a code change needing browser
  verification, outside packaging scope. Tracked as `tkt_2dd3aad3`/O1 work.
* **D2 (Low):** rule id 109 uses `||facebook.com/tr` instead of
  `||facebook.com/tr^`, over-blocking `/travel`, `/trending`, etc. Left as-is:
  it changes blocking behaviour and needs a product decision, not a release
  edit.
* **D3 (Low):** no `gecko.strict_min_version`, so Firefox 109–112 can install
  but cannot toggle static rulesets.
* **Browser smoke test not run:** no Chrome/Firefox binary in this environment,
  so "loads as an unpacked extension and blocks a known ad domain" was **not**
  executed. This is the one acceptance item that remains unproven and must be
  done by a human with a browser (`tkt_900cdd95`).
* **No remote:** there is no `origin`, so no push and no PR were possible. When
  a remote is added, push `master` (or a branch) and open a PR from `80b656d` +
  the report commit; `.gitignore` already keeps the zip out of history.

## 6. Rollback

The ruleset-shape fix is inside the root commit, so `git revert` is not the
tool for undoing just that change. Two documented paths:

* **Undo the fix only** (returns the original, non-loading shape): re-wrap each
  file with
  `python3 -c 'import json,sys;p=sys.argv[1];json.dump({"rules":json.load(open(p))},open(p,"w"),indent=2)' rules/ads_trackers.json rules/adult_filter.json`.
  The pre-fix copies are preserved at `/tmp/ads_trackers.before.json` and
  `/tmp/adult_filter.before.json` (scratch, outside the repository). Do **not**
  ship the reverted tree — the wrapper shape prevents the browser from loading
  the ruleset.
* **Undo the whole release** (nothing was published): delete
  `safeblock-extension.zip`; the repository is a single local root commit with
  no remote, so `git reset --hard` / deleting `.git` returns the workspace to
  its pre-commit state without affecting anyone else.
* **Artifact rebuild:** the build is deterministic (sorted entries, fixed
  timestamps), so rebuilding from commit `80b656d` reproduces SHA-256
  `b35870faad83152e081c0bae43811b521d4647c251d37fc642c1944f5b29fbab`.

---

## 7. Addendum — publication to GitHub (2026-11-21)

The project was published to the public repository
<https://github.com/radu1006/SafeBlock> under the Apache License 2.0.

* `LICENSE` (Apache 2.0, copyright `2026 radu1006`) and the README licence,
  repository and Firefox-minimum-version sections were added for publication.
* The tree pushed is **not** `80b656d`: it also carries the fixes for the
  release blockers and defects that were open when this report was written —
  H1/O1 (`<all_urls>` content script and `content/adult.js` removed),
  D1/M1 (`lib/settings.js` made re-entrant), D2/L2 (`||facebook.com/tr^`),
  D3/I2 (`strict_min_version: "113.0"`) and L1 (`ping`, `object`, `other`
  added to every rule) — plus the AMO `data_collection_permissions`
  declaration from I3.
* Consequently `safeblock-extension.zip` on disk, and the SHA-256 recorded in
  §1, describe the pre-fix tree. Regenerate the zip from the published commit
  before any store submission; the archive is ignored by `.gitignore` and is
  not part of the repository.
* The browser smoke test listed in §5 and the QA/security reports' O4/§6 items
  are still unexecuted.

---

## 8. Addendum — rebake of both packaged artifacts (2026-11-22)

Rebuild ticket: `tkt_521ecd3b-e70a-44fc-8abe-0e1e0d8b5477` (Release Engineer).
Trigger: QA defect **DEF-1** (stale `safeblock-extension.zip`) and **DEF-2** (stale
`safeblock-main.bundle`) from the 2026-11-22 verification of the YouTube in-feed ad
fix (`tkt_a1ad0cf9`, QA `tkt_4de71cff`). Both artifacts predated the uncommitted
`content/youtube.js` change and shipped the old 4-selector `HIDE_SELECTORS`, so the
distributable did not hide in-feed/promoted ads at all.

### 8.1 Commits landed

| Commit | Subject | Files |
|---|---|---|
| `f02d5bd` | Hide YouTube in-feed, promoted, shelf and masthead ad slots | `content/youtube.js`, `README.md` (+30/−6) |
| `193108c` | Record QA verification of the YouTube in-feed ad change | `QA_REPORT.md` (+372) |

Base: `03e81ee` (previous `main`, also `origin/main`). This addendum is a third,
documentation-only commit on top of `193108c`; it changes no source file and no
artifact (the artifacts were rebuilt before it was written). The
`content/youtube.js` change was already reviewed and QA-verified; it was committed
**as-is** — no source file was edited by this ticket. `manifest.json` is untouched
(`git show 03e81ee:manifest.json` is identical to the working tree).
`git status --porcelain -uall` is empty after the commits and the artifact rebuilds
(both artifacts are ignored: `*.zip` via `.gitignore`, the bundle via
`.git/info/exclude`).

### 8.2 Artifact A — `safeblock-extension.zip`

| Field | Previous (stale) | Rebuilt (2026-11-22) |
|---|---|---|
| Size | 12,406 bytes | **12,579 bytes** |
| SHA-256 | `25a965dc77fab6cde6566699bc51035855c231c6e25d5685278b28fada402b31` | **`5094a04305201020857dadc1f2a6deee9adcbc5cc400c085e49bd85fdb92ede8`** |
| Files in archive | 16 | 16 (same list) |
| `manifest.json` at zip root | yes | yes |
| Zip integrity (`testzip()`) | clean | clean |
| Directory entries / absolute or `./` paths | none | none |
| Tracked by git | no (`*.zip` ignored) | no |

The only entry that differs from the previous archive is `content/youtube.js`
(8,229 → 8,713 bytes, sha256 `7a51e27f…` → **`678242a5df6ddaddbabeb7be9d4e8c2c9a2604b4fb10525b7a60f3000625f61d`**,
which equals the working-tree source). All other 15 entries are byte-identical to
the working tree; all 16 are byte-identical to the post-change tree.

Build recipe (deterministic; nothing else about the archive changed): the 16
extension runtime files, sorted by path, `manifest.json` at the root, no directory
entries, no wrapper directory, `ZIP_DEFLATED`, fixed timestamp `2026-11-21 00:00:00`
and mode 0644. Proof the recipe is the same one used before: re-packing the
**pre-change** commit `03e81ee` with it reproduces the old artifact exactly
(12,406 bytes, sha256 `25a965dc…`), so the new zip differs from the old one only in
`content/youtube.js`.

`HIDE_SELECTORS` read back **out of the zip** (13 entries):

```
#player-ads, .ytp-ad-overlay-container, ytd-display-ad-renderer, .ytp-ad-module,
ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer,
ytd-promoted-sparkles-web-renderer, ytd-promoted-video-renderer,
ytd-companion-slot-renderer, ytd-banner-promo-renderer,
ytd-statement-banner-renderer, ytd-brand-video-shelf-renderer, #masthead-ad
```

### 8.3 Artifact B — `safeblock-main.bundle`

| Field | Previous (stale) | Rebuilt (2026-11-22) |
|---|---|---|
| Size | 44,357 bytes | **53,537 bytes** |
| SHA-256 | `e9e87ea089abc14fcf82bd9a602420a68437790efdcecd0ec4965c4358da197c` | **`7d7e5ed15b29fca4d5f39c86298b55e0310674fcbcd74db75a62aef998c604ac`** |
| `refs/heads/main` | `03e81ee5835988c222cc102efe774f8922a1cb12` | **`193108ce92509fa6de54663abea36eda5be8b962`** |
| `git show main:content/youtube.js` sha256 | `7a51e27f…` (pre-change) | **`678242a5df6ddaddbabeb7be9d4e8c2c9a2604b4fb10525b7a60f3000625f61d`** |
| Bundle integrity | `git bundle verify`: complete history | `git bundle verify`: **okay, records a complete history** |

Cut with `git bundle create safeblock-main.bundle refs/heads/main` from `193108c`,
the last commit before this addendum; it contains the fix commit `f02d5bd`. This
addendum's own commit follows the bundle and is therefore not inside it — a bundle
cannot name the commit that records its hash. Re-running the same command after
this commit reproduces the identical source tree under a new
`refs/heads/main` value; the artifact-to-source relationship documented here is
what the release depends on.

### 8.4 Verification performed on the rebuilt artifacts

| Check | Command | Result |
|---|---|---|
| Zip parses, no corrupt member | `python3 -m zipfile`-level `zipfile.ZipFile(...).testzip()` | `None` (clean) |
| No directory entries, no absolute/`./`/`..` paths | entry-list scan | 0 found |
| `manifest.json` at zip root | entry-list scan | yes (single entry, no wrapper dir) |
| Every zip entry byte-identical to the working tree | per-entry `sha256` compare, 16/16 | pass, 0 mismatches |
| Zip `content/youtube.js` = post-change source | `sha256` compare | `678242a5df…` = `678242a5df…` |
| 13 `HIDE_SELECTORS`, incl. all 9 in-feed/promoted selectors | regex over the entry's block | 13/13 present |
| No first-party container selector emitted | block scan for `ytd-rich-item-renderer`, `ytd-rich-grid-renderer`, `#content`, `#primary` | none present |
| Rebuild reproducibility | re-pack `03e81ee` → compare with old artifact | identical bytes (`25a965dc…`) |
| Bundle ref points at a commit containing the change | `git bundle list-heads` + `git log main -- content/youtube.js` | `193108c` → contains `f02d5bd` |
| Bundle payload equals the source | `git init` + `git fetch <bundle> refs/heads/main` then `git show main:content/youtube.js \| sha256sum` | `678242a5df…` (13 selectors) |
| Bundle manifest equals the workspace manifest | `git show main:manifest.json \| cmp - manifest.json` | identical |
| Negative control: the *old* bundle really was stale | same fetch against the pre-rebuild bundle | ref `03e81ee`, `content/youtube.js` `7a51e27f…` (old) — the failure reproduced, so the green check above is meaningful |
| Tarball JS syntax + regression scripts | `node --check` (6/6), `.verify/check_scope.js`, `check_resource_types.js`, `check_amo_manifest.js`, `check_youtube_feed.js` | all pass, exit 0 |

### 8.5 Not done / residual

* **Published to `origin` (2026-11-22).** `main` was pushed to
  `https://github.com/radu1006/SafeBlock.git` as a **fast-forward**:
  `03e81ee..6ec0688  main -> main` — no force, no history rewrite, no branch
  deleted. Verified afterwards: `git ls-remote origin` reports
  `6ec0688da1fa853c983c0505357ab976f4f8dfc5` for both `HEAD` and
  `refs/heads/main`, and a fresh clone of the remote has
  `content/youtube.js` = `678242a5df6d…` with all 13 `HIDE_SELECTORS` and
  `manifest.json` = `b6ca1cb3b787…`. No PR was used: `gh` is not authenticated on
  this machine (`gh pr list` → "please run `gh auth login`") and a direct push to
  `main` was explicitly requested. This paragraph was committed and pushed as a
  documentation-only follow-up, so `git ls-remote origin main` is authoritative for
  the current tip — it is one commit newer than the `6ec0688` recorded here.
  The bundle is unchanged by the push and still points at `193108c` (§8.3), which is
  part of the published history.
* **The artifacts are not in git** (zip ignored by `.gitignore`, bundle ignored by
  `.git/info/exclude`), so the remote does not carry them; they must be regenerated
  from the pushed commit for a store upload. §8.2/§8.3 give the identities to
  compare against.
* **Browser smoke test still unexecuted** (§5, `tkt_900cdd95`): no Chrome/Firefox
  binary in this environment. The artifacts are structurally correct and contain
  the reviewed code, but "in-feed ads are actually hidden on live YouTube" remains
  unproven here.
* The earlier §1/§3 figures describe the pre-publication tree and are superseded by
  §8 for the current artifacts; §7's statement that the on-disk zip was pre-fix is
  likewise resolved by §8.

---

## 9. Addendum — icon artwork rebake of both artifacts (2026-11-24)

Rebuild ticket: `tkt_9dc31de9` (Release Engineer); change `tkt_be15f144` (Developer),
verification `tkt_2bcfb67d` (QA). Trigger: QA's icon addendum in `QA_REPORT.md` dated
2026-11-24 returned **PASS** and closed **O5**, while both packaged artifacts still
carried the flat `#1b5e20` placeholders and a `manifest.json` with no
`action.default_icon` (and no `icons.32`). As in §8 the artifacts were rebuilt after
the source commits and before this documentation-only addendum; no source file was
edited by this ticket.

### 9.1 Commits landed

| Commit | Subject | Files |
|---|---|---|
| `ed7b669` | Replace placeholder flat icons with SafeBlock shield artwork | `manifest.json`, `README.md`, `icons/icon{16,32,48,128}.png`, `tools/make_icons.py` (+184/−2, 7 files) |
| `331517e` | Record QA verification of the icon artwork change | `QA_REPORT.md` (+331) |

Base: `e7b516b` (`e7b516ba633f5f77ecba21b6986e7e2e9265348c`, also `origin/main` at the
time of writing). The QA addendum was kept in its own commit, matching the §8.1
convention (source commit, then QA record). `git show 331517e:manifest.json` carries
`action.default_icon` for 16/32/48/128 and `icons` for 16/32/48/128; all four icon
paths exist in the committed tree. The bundle below points at `331517e`.

### 9.2 Artifact A — `safeblock-extension.zip`

| Field | Previous (stale) | Rebuilt (2026-11-24) |
|---|---|---|
| Size | 12,579 bytes | **16,101 bytes** |
| SHA-256 | `5094a04305201020857dadc1f2a6deee9adcbc5cc400c085e49bd85fdb92ede8` | **`ab62095284ebcb9ebb5a618cc712db4684784d02e3e6c3153c127a340410530d`** |
| Files in archive | 16 | **17** (`icons/icon32.png` added) |
| `manifest.json` at zip root | yes (1,192 B, no `default_icon`) | yes (1,380 B, `default_icon` + `icons.32`) |
| Zip integrity (`testzip()`) | clean | clean |
| Directory entries / absolute or `./`/`..` paths | none | none |
| Tracked by git | no (`*.zip` ignored) | no |

The 17 entries, sorted by path, stored with `ZIP_DEFLATED`, timestamp
`2026-11-21 00:00:00` and mode 0644 (unchanged recipe):

```
content/youtube.js
icons/icon128.png
icons/icon16.png
icons/icon32.png
icons/icon48.png
lib/compat.js
lib/rules.js
lib/settings.js
manifest.json
options/options.css
options/options.html
options/options.js
popup/popup.css
popup/popup.html
popup/popup.js
rules/ads_trackers.json
rules/adult_filter.json
```

Differences from the previous archive: the three existing icons were replaced
(82/126/300 B → 326/781/1988 B), `icons/icon32.png` was added, and `manifest.json`
changed (1,192 → 1,380 B). The other 12 entries — including `content/youtube.js`
(`678242a5df6ddaddbabeb7be9d4e8c2c9a2604b4fb10525b7a60f3000625f61d`) — are
byte-identical to the previous archive.

Icon entries as stored in the archive:

| Entry | Bytes | sha256 | Unique RGBA (non-flat) |
|---|---|---|---|
| `icons/icon16.png` | 326 | `4571aa833699bb60b001b1ec0eecb981c7baf1d78d136a5aa6aaf42960564234` | 30 |
| `icons/icon32.png` | 557 | `c41a2491e4489ec4ae45179552d7f599fe093eebb404b058ba70e86258a82319` | 43 |
| `icons/icon48.png` | 781 | `6c3eff8808d75bc9371b6ed818637f35570cd307ec6fb0cc95897601d8a4b592` | 43 |
| `icons/icon128.png` | 1,988 | `eae0ed307681fc972b6f42596dd23a059e3fdda9ca3745ef4c643708cf9beedd` | 49 |

`manifest.json` inside the archive is byte-identical to the working tree
(sha256 `0a62833358864920114ab1c9a64df9d18166d7cf8b58dd7b91e10c88b0cead14`).

Recipe proof: re-packing the pre-change commit `e7b516b` with the same recipe
reproduces the previous archive exactly (12,579 bytes, sha256 `5094a043…`), and a
second build of the current tree reproduces the new archive exactly
(16,101 bytes, sha256 `ab620952…`). Build command (scratch builder kept outside the
repository, as in §1):

```
python3 /tmp/build_zip.py /home/agentroost/safeblock /home/agentroost/safeblock/safeblock-extension.zip
```

### 9.3 Artifact B — `safeblock-main.bundle`

| Field | Previous (stale) | Rebuilt (2026-11-24) |
|---|---|---|
| Size | 53,537 bytes | **72,911 bytes** |
| SHA-256 | `7d7e5ed15b29fca4d5f39c86298b55e0310674fcbcd74db75a62aef998c604ac` | **`ab045d14f9e7ceb2c4a25b2a43ee0011c59328fcdfc7fee813ecaf5aa1b4a442`** |
| `refs/heads/main` | `193108ce92509fa6de54663abea36eda5be8b962` | **`331517e8bf98fd30009d0f2d24e88c617952ff85`** |
| Bundle integrity | complete history | **`git bundle verify`: okay, records a complete history** |

```
$ git bundle create safeblock-main.bundle refs/heads/main
$ git bundle verify safeblock-main.bundle
safeblock-main.bundle is okay
The bundle contains this ref:
331517e8bf98fd30009d0f2d24e88c617952ff85 refs/heads/main
The bundle records a complete history.
The bundle uses this hash algorithm: sha1
```

The bundle has no prerequisites and contains every commit reachable from `main` in
this clone (all 8, back to `ad5d158`). It was cut from `331517e`, so it contains the
icon commit `ed7b669` and the QA record. This addendum's commit follows the bundle
and is therefore not inside it — a bundle cannot name the commit that records its
hash.

### 9.4 Verification performed

Read-only checker: `python3 /tmp/verify_artifacts.py` (stdlib `zipfile` + its own PNG
decoder, `zlib`/`struct`), run against the rebuilt archive and the working tree;
exit 0, `ALL CHECKS PASSED`, 51 checks (0 failures).

| Check | Result |
|---|---|
| `zipfile.testzip()` | `None` (clean) |
| Entry count | 17 exactly, sorted by path |
| Entry set equals the 17 extension runtime files | pass |
| No directory entries; no absolute/`./`/`..` paths | 0 found |
| No `tools/`, `.verify/`, `.git/`, `tmp/`, zip or bundle entries | 0 found |
| `manifest.json` at archive root, no wrapper directory | yes |
| Every entry byte-identical (sha256) to the working tree | 17/17 |
| Fixed timestamp / `ZIP_DEFLATED` / mode 0644 on every entry | 17/17 each |
| Archive `manifest.json`: `action.default_icon` 16/32/48/128 and `icons` 16/32/48/128 | pass |
| All 8 manifest icon paths resolve inside the archive | 8/8 |
| Four icons byte-identical to `icons/` on disk | 4/4 |
| Four icons decode at their stated size, 8-bit RGBA | 16/32/48/128 px |
| Four icons non-flat (unique colours > 4) | 30/43/43/49 |
| Rebuild reproducibility | second build identical (`ab620952…`) |
| Bundle verify | okay, complete history |
| Bundle payload equals the source | scratch fetch from the bundle: tree listing identical to `331517e`, `manifest.json` identical, four icon sha256 identical, `tools/make_icons.py` identical (`7ce536a1…`) |
| Negative control — previous archive (rebuilt from `e7b516b`) | 16 entries, no `icons/icon32.png`, each old icon 1 unique colour, manifest without `default_icon` → the new checks do fail on the stale artifact |
| Negative control — previous bundle (re-cut at `193108c`) | reproduces the previous artifact byte-for-byte (53,537 B, `7d7e5ed1…`), so the recipe and the recorded hash are correct |

### 9.5 Push and rollback

* **No push.** `git ls-remote origin` (2026-11-24) still reports
  `e7b516ba633f5f77ecba21b6986e7e2e9265348c` for `refs/heads/main`; local `main` is
  ahead of it by the two commits above plus this addendum. §8.5 records a **one-time,
  explicitly requested** push on 2026-11-22, not a standing convention that every
  release commit is pushed, so this ticket committed only. Nothing was force-pushed,
  rewritten or deleted.
* **Rollback — artifacts only.** Neither artifact is tracked, so undo is a rebuild,
  not a revert. The previous zip regenerates byte-for-byte from `e7b516b` with the
  §8.2 recipe (`12,579 B`, `5094a043…`), and the previous bundle regenerates
  byte-for-byte by re-cutting `refs/heads/main` at `193108c` (`53,537 B`,
  `7d7e5ed1…`) — both reproduced during this verification. Positional note: after
  this addendum `HEAD^` is `331517e`, which **already contains** the new icons and
  rebuilds the **new** artifacts; the pre-change tip is `HEAD^^^` (`e7b516b`). No
  commit has to be reverted to restore the old artifacts.
* **Residual:** the workspace clone is shallow at `ad5d158` (the oldest commit in
  this repository), so "complete history" means all commits reachable from `main`
  here; the bundle records no prerequisites. The browser rendering check for the new
  toolbar icons remains unexecuted in this environment (`QA_REPORT.md` §10).

---

## 10. Addendum — zip and bundle rebuilt for manifest 0.1.1 (2026-11-24)

Rebuild ticket `tkt_a4e5d20e-c281-417d-b734-b511c3869804` (Release Engineer, reopened). Source tree `602c7e2`
(`manifest.json` **0.1.1**), with QA's DEF-1 re-verification (`tkt_e4756f40`) landed unchanged as `a95d90b`. The
on-disk zip was still the §9.2 artifact built at `331517e` — `manifest.json` **0.1.0** and the `f02d5bd`
`content/youtube.js` (`678242a5…`) — and the bundle's `refs/heads/main` was `331517e`, so neither rebuild in this
ticket had actually run the builder. Rebuilt with the unchanged §9.2 recipe (17 runtime files, sorted,
`manifest.json` at the root, no directory entries, `ZIP_DEFLATED`, `2026-11-21 00:00:00`, mode 0644):
`safeblock-extension.zip` 16,101 → **18,300 B**, manifest **0.1.0 → 0.1.1** (`725ddacc…`, byte-identical to the
tree), sha256 **`585e3b2d447798cf74ee393e947560218b83bae96999e9359070814e3e5cee6c`**; `safeblock-main.bundle`
72,911 → **100,915 B**, re-cut from `main` after this paragraph was committed so `refs/heads/main` equals the
release commit, sha256 **`6581a39d7ed618dc10ec07a482aab52781550cf5bc7f440c6af049947d477b9e`** (measured on the cut
from `a95d90b`; a bundle cannot carry the hash of the commit that names it, so the shipped file's hash is one
generation newer — `git bundle list-heads safeblock-main.bundle` is authoritative for its ref). Inside the archive
only `manifest.json` and `content/youtube.js` differ (`87f9f8b7…` = the tree source, `node --check` clean), and
re-packing `331517e` with the same recipe reproduces the old archive byte-for-byte (`ab620952…`), so nothing else
about the build moved. `python3 .verify/qa_tiles_artifacts.py` prints `RESULT: MATCH` (it printed `STALE` before).
Both artifacts are untracked by design, so only this paragraph and QA's addendum were committed; **nothing was
pushed** (§9.5's no-push rule holds), and no source, rule or icon file was touched.

---

## 11. Addendum — zip and bundle rebuilt for the G1 XHR fix (2026-12-01)

Task: "Build the latest version" (release). Source change: developer ticket `tkt_5b03b70f`, the
`XMLHttpRequest` half of the G1 coverage gap recorded as QA defect **A4-D-1 (P2)** in `QA_REPORT.md`
(Addendum 4, §3). QA has **not** yet written its verdict for that change; §11.6 states exactly what is and
is not proven below.

Base: `66b3c97` (0.1.4 release + bundle rebuild). `origin/main` is `6eac12f`; local `main` was three
commits ahead before this ticket and is six ahead after it. **Nothing was pushed** (§9.5's no-push rule
holds): no branch, tag or PR was created and no remote history was touched.

### 11.1 Commits

| Commit | Subject | Files |
|---|---|---|
| `91c5160` | Prune player responses delivered through XMLHttpRequest (G1 / A4-D-1) | `content/page-world.js` (+221/−5) |
| `d1c6bed` | Rebuild safeblock-extension.zip for the G1 XHR fix | `safeblock-extension.zip` |
| `185cecf` | Rebuild safeblock-main.bundle from the 0.1.4 + G1 XHR tree | `safeblock-main.bundle` |
| this commit | Record the G1 XHR artifact rebuild in the release report | `RELEASE_REPORT.md` |

`91c5160` is the developer's working-tree change, committed **as-is**: this ticket edited no source, rule,
icon, manifest or store file. The bundle was cut after the zip commit on purpose, so the archive inside the
bundle is the rebuilt one rather than the stale 25,710-byte file.

### 11.2 Artifact A — `safeblock-extension.zip`

| Field | Previous (stale) | Rebuilt (2026-12-01) |
|---|---|---|
| Size | 25,710 bytes | **27,447 bytes** |
| SHA-256 | `1836f8269a9b4df4dbcb893ead33fdb93cb48053e0097b5ccd7d3815e296d15d` | **`895b4fdb9215aa305a7a908db73b7f27462537970bb556e8fa1123b4d312c056`** |
| Files in archive | 18 | 18 (same list) |
| `manifest.json` at zip root | 0.1.4, `c401e71f…` | 0.1.4, `c401e71f…` (unchanged, byte-identical to the tree) |
| `content/page-world.js` | fetch-only | **`4cf0cf1673a1544bb9f1d0000957c080219b59274c042c9b8d128a2bf19c2add`** (fetch + XHR) |
| Zip integrity (`testzip()`) | clean | clean |
| Directory / absolute / `./` / `..` entries | none | none |
| Tracked by git | yes (`*.zip` in `.gitignore`, file tracked since `d4738f6`) | yes |

Recipe unchanged (deterministic): the 18 runtime files, sorted by path, `manifest.json` at the archive
root, no directory entries, `ZIP_DEFLATED`, fixed timestamp `2026-11-21 00:00:00`, mode 0644:

```
python3 tmp/build_zip.py /home/agentroost/safeblock /home/agentroost/safeblock/safeblock-extension.zip
```

`content/page-world.js` is the only entry that differs from the previous archive; the other 17 are
byte-identical to both the previous archive and the working tree.

### 11.3 Artifact B — `safeblock-main.bundle`

| Field | Previous (stale) | Rebuilt (2026-12-01) |
|---|---|---|
| Size | 1,133,546 bytes | **2,126,580 bytes** |
| SHA-256 | `1790e0d84c4685a38cae29ea01ad8072cffd003aa60fe6cd041b562f762153cc` | **`d70696a69f4e86a383e567909b0d55b95d8deaccc0911860d4deafcd5adbdbb4`** |
| `refs/heads/main` | `2a221ed` | **`d1c6beda29019f631839d8a5e1da13fa82142abb`** |
| Bundle integrity | complete history | **`git bundle verify`: okay, records a complete history (sha1), one ref** |

Cut with `git bundle create safeblock-main.bundle refs/heads/main` at `d1c6bed`. Cloning the bundle
reproduces the tree byte-for-byte: `content/page-world.js` `4cf0cf16…`, `manifest.json` `c401e71f…`
(0.1.4), `safeblock-extension.zip` 27,447 bytes / `895b4fdb…` — the rebuilt archive, not the stale one.
This commit (`185cecf`) and the report commit follow the cut and are therefore not inside the bundle; a
bundle cannot name the commit that adds it. `git bundle list-heads safeblock-main.bundle` is authoritative
for the ref.

### 11.4 Verification performed

| Check | Command | Observed |
|---|---|---|
| JSON syntax (manifest + both rulesets) | `python3 -m json.tool` ×3 | exit 0, no output |
| JS syntax, every shipped script (7 files) | `node --check lib/*.js content/*.js popup/*.js options/*.js` | 7/7 exit 0 |
| Store pack vs manifest/rules/settings | `python3 tools/check_store_pack.py` | `RESULT: all 63 checks passed`, exit 0 |
| Rule-list shape and URL matching | `python3 tools/check_ad_rules.py` | `RESULT: all 72 checks passed`, exit 0 |
| Manifest/world wiring, scope, resource types, AMO fields, feed selectors | `node .verify/check_scope.js`, `check_resource_types.js`, `check_amo_manifest.js`, `check_youtube_feed.js` | 8/8, 12/12, 6/6, 9/9 PASS, all exit 0 |
| QA's page-world harness (the one that was red on XHR) | `node .verify/qa_a4_page_world.js` | 14/14 PASS, exit 0 — `PASS XHR: a player response delivered through XMLHttpRequest is pruned too` |
| Developer XHR harness | `node .verify/dev_a4d1_xhr.js` | 13/13 PASS, exit 0 (sync, async, relative URL, `responseType` text/json/blob/arraybuffer, non-2xx, unparsable, flag off, frozen prototype, double evaluation) |
| Neighbouring page-world harness | `node .verify/dev_page_world.js` | 8/8 PASS, exit 0 |
| Neighbouring YouTube DOM harness | `node .verify/qa_a4_dom.js` | 13/13 PASS, exit 0 |
| Zip: entry set, ordering, timestamps, modes, per-entry bytes | Python `zipfile` + `sha256` scan | 18/18 entries byte-identical to the tree; sorted; fixed timestamp/mode on every entry |
| Zip rebuild reproducibility | second `python3 tmp/build_zip.py` run | identical bytes (`895b4fdb…`) |
| Negative control — previous zip | re-pack `66b3c97` with the same recipe | reproduces the old artifact exactly (25,710 B, `1836f826…`), so only `content/page-world.js` moved |
| Bundle verify + payload | `git bundle verify`, `git init` + `git fetch <bundle>` then `git show`/`cat-file` | okay/complete; page-world, manifest and zip in the payload identical to the tree |
| Negative control — previous bundle | re-cut `refs/heads/main` at `2a221ed` in a scratch clone | reproduces the old artifact exactly (1,133,546 B, `1790e0d8…`), so the recipe and recorded hash are correct |

### 11.5 Checks that are red — stated, not hidden

Three QA/TE-owned harnesses still fail after the change. They assert the **absence of the literal token**
`XMLHttpRequest`, which the new contract requires the file to wrap; they do not test whether the file
initiates a request (it never does: it reads the constructor at `content/page-world.js:551` and passes the
page's own `open`/`send` through — no `new XMLHttpRequest`, no call into `open`/`send` with its own
arguments):

| Harness | Result | Failing assertion |
|---|---|---|
| `node .verify/qa_a4_static.js` | exit 1, 1 failed | `page-world.js: no remote URL and no request to a non-youtube origin - page-world initiates XMLHttpRequest` |
| `node .verify/qa_a4_security.js` | exit 1, 1 failed | `S4 no page data leaves the page ... - page-world uses a network primitive` |
| `node .verify/te_g1_page_world.js` | exit 1, 1 failed | `S5 content/page-world.js does not initiate XMLHttpRequest -- XMLHttpRequest found at line 551` |

All three are under `.verify/` (QA/TE-owned and git-ignored) and were **not** edited by this ticket. They
need a QA/TE update that distinguishes "mentions" from "initiates" before G1 can be read as fully green on
those harnesses.

### 11.6 Residual risks and open items

* **QA verdict pending.** `QA_REPORT.md` Addendum 4 still records A4-D-1 as an open REAL DEFECT and §6 G1
  as "fails in part". That is stale against this tree, but it must be re-verified and re-worded by QA —
  this ticket does not declare the defect closed on QA's behalf. Evidence handed over: QA's own harness now
  passes 14/14, including the XHR assertion that was its only red check.
* **`README.md` is stale and was not edited.** `README.md:83-86` and the "Video pre-roll ads" limits section
  still say a player response delivered through `XMLHttpRequest` is not rewritten, and `README.md:11`/`:218`
  still quote `0.1.4`. Documentation is the docs owner's change; it should land before any store submission.
* **Manifest version not bumped.** The fix ships under `0.1.4`, which was never published to a store. A bump
  to `0.1.5` is a product decision; `tools/check_store_pack.py` asserts the manifest version against
  `store/listing.md`, so a bump must be accompanied by the store pack.
* **Tracked-bundle growth (release-process defect, new).** Both artifacts are tracked in git (`git ls-files`:
  zip since `d4738f6`, bundle since `d5deeb5`), which contradicts §1, §8.5, §9 and §10's "untracked by
  design". A bundle of `main` contains every object reachable from `main`, including the previously committed
  bundle, so it grew 159,339 → 1,133,546 → 2,126,580 bytes over three rebuilds and each further rebuild adds
  its own size to history. Recommendation: `git rm --cached safeblock-main.bundle` (the file stays on disk,
  history is unchanged) or stop committing bundles, otherwise the repository grows roughly linearly per
  release. Not changed here: distribution policy is not this ticket's call.
* **Browser smoke test still unexecuted** (§5, `tkt_900cdd95`): no Chrome or Firefox binary in this
  environment. The XHR rewrite is proven only against stubs and a simulated XHR, never live YouTube traffic.
* **No push.** `origin/main` remains `6eac12f`; local `main` is six commits ahead.

### 11.7 Rollback

* **Artifact A:** rebuild from `66b3c97` with the unchanged recipe → `1836f826…`, 25,710 bytes (reproduced
  during this ticket).
* **Artifact B:** re-cut `refs/heads/main` at `2a221ed` → `1790e0d8…`, 1,133,546 bytes (reproduced during
  this ticket).
* **Source:** `git revert 91c5160` restores the fetch-only script; the change is self-contained in
  `content/page-world.js` and no other file depends on it.
* **Nothing published:** no remote state, branch or PR exists to undo.
