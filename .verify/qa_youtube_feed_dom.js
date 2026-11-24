"use strict";

// Independent QA verification (not the Developer's check_youtube_feed.js).
//
// Builds a stub YouTube document with every renderer from content/youtube.js
// HIDE_SELECTORS plus real first-party containers, evaluates
// lib/compat.js + lib/settings.js + content/youtube.js in a vm, and then
// actually evaluates the injected stylesheet selectors against the stub tree
// (tag / id / class / descendant matching, not substring matching).
//
// Also checks gating (adBlocking=false at boot, runtime toggle off/on) and
// timer hygiene.
//
// Run: node .verify/qa_youtube_feed_dom.js

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
// Optional override so the same harness can be pointed at a historical copy
// (e.g. `git show HEAD:content/youtube.js`) to prove the checks have teeth.
const YOUTUBE_SRC = process.env.SAFEBLOCK_YOUTUBE_SRC ||
  path.join(root, "content", "youtube.js");
const failures = [];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relative) {
  return fs.readFileSync(path.join(root, relative), "utf8");
}

function readYoutube() {
  return fs.readFileSync(YOUTUBE_SRC, "utf8");
}

function check(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === "function") {
      return result.then(
        () => console.log("PASS " + name),
        (error) => {
          failures.push(name + ": " + error.message);
          console.log("FAIL " + name + " - " + error.message);
        }
      );
    }
    console.log("PASS " + name);
  } catch (error) {
    failures.push(name + ": " + error.message);
    console.log("FAIL " + name + " - " + error.message);
  }
  return Promise.resolve();
}

// ---------------------------------------------------------------- stub DOM

class StubElement {
  constructor(tagName, options) {
    const opts = options || {};
    this.tagName = String(tagName).toLowerCase();
    this.id = opts.id || "";
    this.classes = new Set((opts.classes || "").split(/\s+/).filter(Boolean));
    this.attributes = opts.attributes || {};
    this.children = [];
    this.parentNode = null;
    this.ownText = opts.text || "";
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  remove() {
    if (!this.parentNode) {
      return;
    }
    const index = this.parentNode.children.indexOf(this);
    if (index !== -1) {
      this.parentNode.children.splice(index, 1);
    }
    this.parentNode = null;
  }

  get textContent() {
    return this.ownText + this.children.map((child) => child.textContent).join("");
  }

  set textContent(value) {
    this.children.forEach((child) => {
      child.parentNode = null;
    });
    this.children = [];
    this.ownText = String(value);
  }

  get classList() {
    const classes = this.classes;
    return {
      contains: (name) => classes.has(name)
    };
  }
}

function buildDocument() {
  const html = new StubElement("html");
  const head = new StubElement("head");
  const body = new StubElement("body");
  html.appendChild(head);
  html.appendChild(body);

  const documentListeners = new Map();
  const document = {
    head,
    body,
    documentElement: html,
    createElement: (tagName) => new StubElement(tagName),
    getElementById: (id) => findById(html, id),
    querySelectorAll: (selector) => matchAll(html, selector),
    addEventListener: (type, handler) => documentListeners.set(type, handler),
    removeEventListener: (type, handler) => {
      if (documentListeners.get(type) === handler) {
        documentListeners.delete(type);
      }
    }
  };

  function* walk(element) {
    yield element;
    for (const child of element.children) {
      yield* walk(child);
    }
  }

  function findById(scope, id) {
    for (const element of walk(scope)) {
      if (element.id === id) {
        return element;
      }
    }
    return null;
  }

  function matchAll(scope, selector) {
    const found = [];
    for (const element of walk(scope)) {
      if (element !== html && matchesSelector(element, selector)) {
        found.push(element);
      }
    }
    return found;
  }

  return { document, head, body, documentListeners, walk };
}

// ------------------------------------------------------- CSS selector match

function parseCompound(text) {
  const compound = { tag: null, id: null, classes: [] };
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    let match;
    if (rest[0] === "#") {
      match = /^#([A-Za-z_][\w-]*)/.exec(rest);
      assert(match, "bad id selector token in " + JSON.stringify(text));
      compound.id = match[1];
      index += match[0].length;
    } else if (rest[0] === ".") {
      match = /^\.([A-Za-z_][\w-]*)/.exec(rest);
      assert(match, "bad class selector token in " + JSON.stringify(text));
      compound.classes.push(match[1]);
      index += match[0].length;
    } else if (rest[0] === "*") {
      index += 1;
    } else {
      match = /^([A-Za-z][\w-]*)/.exec(rest);
      assert(match, "bad tag selector token in " + JSON.stringify(text));
      compound.tag = match[1].toLowerCase();
      index += match[0].length;
    }
  }
  return compound;
}

function matchesCompound(element, compound) {
  if (compound.tag && element.tagName !== compound.tag) {
    return false;
  }
  if (compound.id && element.id !== compound.id) {
    return false;
  }
  return compound.classes.every((name) => element.classes.has(name));
}

function matchFrom(element, parts, index) {
  if (!matchesCompound(element, parts[index])) {
    return false;
  }
  if (index === 0) {
    return true;
  }
  let ancestor = element.parentNode;
  while (ancestor && ancestor.tagName) {
    if (matchFrom(ancestor, parts, index - 1)) {
      return true;
    }
    ancestor = ancestor.parentNode;
  }
  return false;
}

function parseSelector(selector) {
  const trimmed = selector.trim();
  assert(trimmed.length > 0, "empty selector");
  return trimmed.split(/\s+/).map(parseCompound);
}

function matchesSelector(element, selector) {
  return selector.split(",").some((group) => {
    if (!group.trim()) {
      return false;
    }
    const parts = parseSelector(group);
    return matchFrom(element, parts, parts.length - 1);
  });
}

// An element is hidden if any ancestor-or-self matches any stylesheet rule.
function isHidden(element, selectorList) {
  let current = element;
  while (current && current.tagName) {
    if (selectorList.some((selector) => matchesSelector(current, selector))) {
      return true;
    }
    current = current.parentNode;
  }
  return false;
}

// ------------------------------------------------------------ stub YouTube

function add(parent, tagName, options) {
  return parent.appendChild(new StubElement(tagName, options));
}

function buildYouTubeDocument() {
  const built = buildDocument();
  const body = built.body;

  const app = add(body, "ytd-app");
  const masthead = add(app, "ytd-masthead");
  const mastheadContainer = add(masthead, "div", { id: "masthead-container" });
  const mastheadAd = add(mastheadContainer, "div", { id: "masthead-ad" });
  const bannerPromo = add(mastheadAd, "ytd-banner-promo-renderer");

  // Player ad surface, shaped like YouTube's: `.ytp-ad-module` wraps the ad
  // badge, countdown and skip button, and it is the element the 0.1.2 fix
  // deliberately stops hiding so the ad controls stay usable. The skip button
  // sits beside `.ytp-ad-overlay-container`, not inside it, because that
  // container is still hidden.
  const player = add(app, "div", { id: "movie_player" });
  const adModule = add(player, "div", { classes: "ytp-ad-module" });
  const adVideoAds = add(adModule, "div", { classes: "video-ads" });
  const adBadge = add(adVideoAds, "div", { classes: "ytp-ad-badge" });
  const adCountdown = add(adVideoAds, "div", { classes: "ytp-ad-duration-remaining" });
  const skipButton = add(adVideoAds, "button", { classes: "ytp-ad-skip-button" });
  const overlay = add(adModule, "div", { classes: "ytp-ad-overlay-container" });
  const overlayClose = add(overlay, "button", { classes: "ytp-ad-overlay-close-button" });
  const playerAds = add(player, "div", { id: "player-ads" });
  const playerDisplayAd = add(playerAds, "ytd-display-ad-renderer");

  const pageManager = add(app, "ytd-page-manager");
  const browse = add(pageManager, "ytd-browse");
  const twoColumn = add(browse, "ytd-two-column-browse-results-renderer");
  const primary = add(twoColumn, "div", { id: "primary" });
  const grid = add(primary, "ytd-rich-grid-renderer");
  const contents = add(grid, "div", { id: "contents" });

  // First-party video card 1.
  const richItem1 = add(contents, "ytd-rich-item-renderer", { id: "fp-video-1" });
  const content1 = add(richItem1, "div", { id: "content" });
  add(content1, "ytd-rich-grid-media");

  // Feed ad shaped like ad.jpg: image card, "Sponsored - advertiser", kebab.
  const adCell = add(contents, "ytd-rich-item-renderer", { id: "ad-cell" });
  const adCellContent = add(adCell, "div", { id: "content" });
  const adSlot = add(adCellContent, "ytd-ad-slot-renderer", { id: "feed-ad-card" });
  const inFeedLayout = add(adSlot, "ytd-in-feed-ad-layout-renderer");
  const sparkles = add(inFeedLayout, "ytd-promoted-sparkles-web-renderer");
  const media = add(sparkles, "div", { id: "media-container" });
  add(media, "img", { attributes: { src: "https://i.ytimg.com/sponsored.jpg" } });
  const sponsoredText = add(sparkles, "div", {
    classes: "sparkles-text",
    text: "Sponsored \u00b7 Fideliana"
  });
  const menu = add(sparkles, "ytd-menu-renderer");
  const kebab = add(menu, "button", {
    id: "ad-kebab",
    classes: "yt-icon-button",
    attributes: { "aria-label": "Action menu" }
  });

  // First-party video card 2.
  const richItem2 = add(contents, "ytd-rich-item-renderer", { id: "fp-video-2" });
  const content2 = add(richItem2, "div", { id: "content" });
  add(content2, "ytd-rich-grid-media");

  // Other in-feed / shelf ad renderers, each in its own rich-item cell.
  function inCell(tagName, id) {
    const cell = add(contents, "ytd-rich-item-renderer", { id: id + "-cell" });
    const content = add(cell, "div", { id: "content" });
    return add(content, tagName, { id: id });
  }

  const promotedVideo = inCell("ytd-promoted-video-renderer", "promoted-video");
  const companionSlot = inCell("ytd-companion-slot-renderer", "companion-slot");
  const statementBanner = inCell("ytd-statement-banner-renderer", "statement-banner");
  const brandShelf = inCell("ytd-brand-video-shelf-renderer", "brand-shelf");
  const feedDisplayAd = inCell("ytd-display-ad-renderer", "feed-display-ad");
  // Banner promo appears in the masthead and in the feed.
  const feedBannerPromo = inCell("ytd-banner-promo-renderer", "feed-banner-promo");

  const secondary = add(twoColumn, "div", { id: "secondary" });
  const secondaryAdSlot = add(secondary, "ytd-ad-slot-renderer", { id: "secondary-ad-slot" });

  // A standalone in-feed layout renderer, as some YouTube variants emit it
  // directly under the grid contents instead of under ytd-ad-slot-renderer.
  const standaloneInFeed = add(contents, "ytd-in-feed-ad-layout-renderer", {
    id: "standalone-in-feed"
  });

  return Object.assign(built, {
    app,
    browse,
    primary,
    grid,
    contents,
    richItem1,
    content1,
    richItem2,
    content2,
    adCell,
    adCellContent,
    adSlot,
    inFeedLayout,
    sparkles,
    sponsoredText,
    kebab,
    promotedVideo,
    companionSlot,
    statementBanner,
    brandShelf,
    feedDisplayAd,
    feedBannerPromo,
    mastheadAd,
    bannerPromo,
    player,
    adModule,
    adVideoAds,
    adBadge,
    adCountdown,
    overlay,
    overlayClose,
    skipButton,
    playerAds,
    playerDisplayAd,
    secondary,
    secondaryAdSlot,
    standaloneInFeed
  });
}

// ------------------------------------------------------------- vm harness

const STYLE_ID = "safeblock-youtube-ads";
const SCRIPT_FILES = ["lib/compat.js", "lib/settings.js", "content/youtube.js"];

// QA-owned expectation list, independent of the file under test. Deleting any
// of these from content/youtube.js must fail this harness.
const QA_REQUIRED_AD_SELECTORS = [
  // Player-area coverage that predates this change. `.ytp-ad-module` is
  // deliberately absent as of 0.1.2: it carries the ad badge, countdown and
  // skip button, which must stay visible so the user can leave an ad that
  // cannot be fast-forwarded safely.
  "#player-ads",
  ".ytp-ad-overlay-container",
  "ytd-display-ad-renderer",
  // In-feed / promoted / shelf / masthead coverage added by this change.
  "ytd-ad-slot-renderer",
  "ytd-in-feed-ad-layout-renderer",
  "ytd-promoted-sparkles-web-renderer",
  "ytd-promoted-video-renderer",
  "ytd-companion-slot-renderer",
  "ytd-banner-promo-renderer",
  "ytd-statement-banner-renderer",
  "ytd-brand-video-shelf-renderer",
  "#masthead-ad"
];

function readHideSelectors() {
  const match = /const HIDE_SELECTORS = \[([\s\S]*?)\];/.exec(readYoutube());
  assert(match, "HIDE_SELECTORS array not found");
  return match[1]
    .replace(/\/\/[^\n]*/g, "")
    .split(",")
    .map((token) => token.trim())
    .filter(Boolean)
    .map((token) => {
      const quoted = /^["'](.+)["']$/.exec(token);
      assert(quoted, "unexpected HIDE_SELECTORS token " + JSON.stringify(token));
      return quoted[1];
    });
}

function boot(initialAdBlocking) {
  const tree = buildYouTubeDocument();
  const storageListeners = [];
  const windowListeners = new Map();
  const observerInstances = [];
  const timers = [];
  const storage = {
    adBlocking: initialAdBlocking,
    adultFilter: false
  };

  class StubMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.target = null;
      this.options = null;
      this.connected = false;
      this.disconnectCalls = 0;
      observerInstances.push(this);
    }

    observe(target, options) {
      this.target = target;
      this.options = options;
      this.connected = true;
    }

    disconnect() {
      this.connected = false;
      this.disconnectCalls += 1;
    }
  }

  function trackedSetTimeout(fn, delay) {
    const record = { delay: delay, id: null, fired: false, cleared: false };
    record.id = setTimeout(() => {
      record.fired = true;
      fn();
    }, delay);
    timers.push(record);
    return record.id;
  }

  function trackedClearTimeout(id) {
    const record = timers.find((candidate) => candidate.id === id);
    if (record) {
      record.cleared = true;
    }
    clearTimeout(id);
  }

  const window = {
    addEventListener: (type, handler) => windowListeners.set(type, handler),
    removeEventListener: (type, handler) => {
      if (windowListeners.get(type) === handler) {
        windowListeners.delete(type);
      }
    }
  };

  const context = vm.createContext({
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    MutationObserver: StubMutationObserver,
    document: tree.document,
    window,
    WeakMap,
    browser: {
      storage: {
        local: {
          get: () => Promise.resolve({ adBlocking: storage.adBlocking, adultFilter: storage.adultFilter }),
          set: () => Promise.resolve()
        },
        onChanged: { addListener: (handler) => storageListeners.push(handler) }
      }
    },
    console: { log() {} }
  });

  SCRIPT_FILES.forEach((file) => {
    const source = file === "content/youtube.js" ? readYoutube() : read(file);
    vm.runInContext(source, context, { filename: file });
  });

  const api = {
    tree,
    context,
    storage,
    storageListeners,
    windowListeners,
    observerInstances,
    timers,
    styleEl: () => tree.document.getElementById(STYLE_ID),
    triggerStorage(change) {
      storageListeners.forEach((listener) => listener(change, "local"));
    },
    latestObserver: () => observerInstances[observerInstances.length - 1],
    async flush() {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  // Expose the named elements directly as well as under `tree`.
  return Object.assign(api, tree);
}

function styleSelectors(styleElement) {
  const lines = styleElement.textContent.split("\n").map((line) => line.trim()).filter(Boolean);
  return lines.map((line) => {
    const match = /^(.+?)\s*\{\s*display:\s*none\s*!important;\s*\}$/.exec(line);
    assert(match, "unexpected stylesheet line " + JSON.stringify(line));
    return match[1].trim();
  });
}

// --------------------------------------------------------------- test body

async function main() {
  const hideSelectors = readHideSelectors();

  // --- Scenario A: adBlocking=true boot, stylesheet matching ---
  const on = boot(true);
  await on.flush();

  await check("adBlocking=true injects exactly one style element", () => {
    const style = on.styleEl();
    assert(style, "style element not injected");
    assert(on.tree.head.children.filter((child) => child.tagName === "style").length === 1,
      "expected exactly one <style> in <head>");
  });

  await check("stylesheet has one rule per HIDE_SELECTORS entry plus the tile-marker rule", () => {
    const selectors = styleSelectors(on.styleEl());
    // STYLE_SELECTORS = HIDE_SELECTORS + the tile-marker class, so the
    // stylesheet carries one rule per ad selector and one marker rule.
    const expected = hideSelectors.length + 1;
    assert(selectors.length === expected,
      "rule count " + selectors.length + " != " + expected);
    hideSelectors.forEach((selector) => {
      assert(selectors.includes(selector), "no rule for " + selector);
    });
    assert(selectors.includes(".safeblock-hidden-tile"), "no rule for .safeblock-hidden-tile");
  });

  await check("every Developer ad renderer is hidden by actual selector matching", () => {
    const selectors = styleSelectors(on.styleEl());
    const adElements = {
      "#player-ads": on.playerAds,
      ".ytp-ad-overlay-container": on.overlay,
      "ytd-display-ad-renderer": on.playerDisplayAd,
      "ytd-ad-slot-renderer": on.adSlot,
      "ytd-in-feed-ad-layout-renderer": on.inFeedLayout,
      "ytd-promoted-sparkles-web-renderer": on.sparkles,
      "ytd-promoted-video-renderer": on.promotedVideo,
      "ytd-companion-slot-renderer": on.companionSlot,
      "ytd-banner-promo-renderer": on.bannerPromo,
      "ytd-statement-banner-renderer": on.statementBanner,
      "ytd-brand-video-shelf-renderer": on.brandShelf,
      "#masthead-ad": on.mastheadAd
    };
    // QA-owned list: presence in the stylesheet is required regardless of what
    // the file under test currently declares.
    QA_REQUIRED_AD_SELECTORS.forEach((selector) => {
      assert(selectors.includes(selector), "stylesheet is missing " + selector);
    });
    QA_REQUIRED_AD_SELECTORS.forEach((selector) => {
      const element = adElements[selector];
      assert(element, "test model has no element for " + selector);
      assert(matchesSelector(element, selector), "stylesheet selector does not match " + selector);
      assert(isHidden(element, selectors), "element for " + selector + " is not hidden");
    });
    // Every other ad-shaped element in the tree must be hidden too.
    [on.feedDisplayAd, on.feedBannerPromo, on.secondaryAdSlot, on.standaloneInFeed]
      .forEach((element) => {
        assert(isHidden(element, selectors), "unmatched ad element " + element.tagName + "#" + element.id);
      });
  });

  // Added 2026-11-24 with the mid-roll ad fix (0.1.2): hiding `.ytp-ad-module`
  // took YouTube's own ad badge, countdown and skip button with it, leaving the
  // user no way out of an ad that must play through. The module must stay
  // visible while the rest of the player-area coverage is still hidden.
  await check("ad UI stays usable: .ytp-ad-module is NOT hidden while #player-ads and .ytp-ad-overlay-container still are", () => {
    const selectors = styleSelectors(on.styleEl());
    assert(!hideSelectors.includes(".ytp-ad-module"),
      "HIDE_SELECTORS still lists .ytp-ad-module");
    assert(!selectors.includes(".ytp-ad-module"),
      "the injected stylesheet still carries a .ytp-ad-module rule");
    [
      ["div.ytp-ad-module", on.adModule],
      [".ytp-ad-module > .video-ads", on.adVideoAds],
      [".ytp-ad-module .ytp-ad-badge", on.adBadge],
      [".ytp-ad-module .ytp-ad-duration-remaining", on.adCountdown],
      [".ytp-ad-module .ytp-ad-skip-button", on.skipButton]
    ].forEach(([label, element]) => {
      assert(element, "test model missing " + label);
      const matchedBy = selectors.filter((selector) => matchesSelector(element, selector));
      assert(matchedBy.length === 0, label + " is matched by " + matchedBy.join(", "));
      assert(!isHidden(element, selectors),
        label + " is hidden through an ancestor (" + selectors.filter(
          (selector) => isHidden(element, [selector])).join(", ") + ")");
    });
    // The rest of the player-area coverage must not have been dropped with it.
    assert(isHidden(on.playerAds, selectors), "#player-ads is no longer hidden");
    assert(isHidden(on.overlay, selectors), ".ytp-ad-overlay-container is no longer hidden");
    assert(isHidden(on.overlayClose, selectors), "overlay close button is no longer hidden");
    // The skip button must stay reachable: it is not inside a hidden container.
    assert(on.adModule.children.indexOf(on.adVideoAds) !== -1,
      "skip button is no longer inside .ytp-ad-module");
  });

  await check("ad.jpg card shape (image + 'Sponsored . advertiser' + kebab) is hidden", () => {
    const selectors = styleSelectors(on.styleEl());
    assert(on.adSlot.tagName === "ytd-ad-slot-renderer", "card root is not ytd-ad-slot-renderer");
    assert(on.adSlot.textContent.includes("Sponsored \u00b7 Fideliana"),
      "card text does not contain 'Sponsored . Fideliana'");
    assert(on.kebab && on.kebab.attributes["aria-label"] === "Action menu",
      "kebab action-menu button missing");
    assert(on.sparkles.children.some((child) => child.tagName === "div" &&
      child.children.some((grandchild) => grandchild.tagName === "img")),
    "image card content missing");
    assert(isHidden(on.adSlot, selectors), "card root is not hidden");
    assert(isHidden(on.inFeedLayout, selectors), "in-feed layout is not hidden");
    assert(isHidden(on.sparkles, selectors), "promoted-sparkles renderer is not hidden");
    assert(isHidden(on.sponsoredText, selectors), "sponsored text is not hidden");
    assert(isHidden(on.kebab, selectors), "kebab menu is not hidden");
  });

  await check("no first-party container is matched or hidden", () => {
    const selectors = styleSelectors(on.styleEl());
    const containers = [
      ["ytd-app", on.app],
      ["ytd-browse", on.browse],
      ["#primary", on.primary],
      ["ytd-rich-grid-renderer", on.grid],
      ["#contents", on.contents],
      ["ytd-rich-item-renderer (first-party 1)", on.richItem1],
      ["#content (first-party 1)", on.content1],
      ["ytd-rich-item-renderer (first-party 2)", on.richItem2],
      ["#content (first-party 2)", on.content2],
      ["#secondary", on.secondary]
    ];
    containers.forEach(([label, element]) => {
      assert(element, "test model missing " + label);
      const matchedBy = selectors.filter((selector) => matchesSelector(element, selector));
      assert(matchedBy.length === 0, label + " matched by " + matchedBy.join(", "));
      assert(!isHidden(element, selectors), label + " is hidden through an ancestor");
    });
    // Structural sweep: no rule may match any element of these shapes.
    const forbidden = [];
    for (const element of on.tree.walk(on.tree.body)) {
      if (element.tagName === "ytd-rich-item-renderer" ||
          element.tagName === "ytd-rich-grid-renderer" ||
          element.id === "content" || element.id === "primary") {
        forbidden.push(element);
      }
    }
    assert(forbidden.length >= 8, "expected a realistic set of first-party containers");
    forbidden.forEach((element) => {
      selectors.forEach((selector) => {
        assert(!matchesSelector(element, selector),
          selector + " matches first-party " + element.tagName + "#" + element.id);
      });
    });
  });

  await check("stylesheet and injected style survive repeated passes without duplicates", async () => {
    assert(on.observerInstances.length === 1, "expected one observer, got " + on.observerInstances.length);
    on.latestObserver().callback([]);
    on.latestObserver().callback([]);
    assert(on.timers.length === 1, "mutations did not coalesce into one timer");
    assert(on.timers[0].delay === 250, "debounce delay is " + on.timers[0].delay);
    await new Promise((resolve) => setTimeout(resolve, 320));
    assert(on.timers[0].fired, "debounce timer never fired");
    assert(on.timers.length === 1, "a second timer was created");
    assert(on.tree.head.children.filter((child) => child.tagName === "style").length === 1,
      "duplicate style element");
  });

  await check("observer watches the player subtree with childList+subtree+class", () => {
    const observer = on.latestObserver();
    assert(observer.target === on.player, "observer target is not #movie_player");
    assert(observer.options.childList === true && observer.options.subtree === true,
      "observer options missing childList/subtree");
    assert(JSON.stringify(observer.options.attributeFilter) === JSON.stringify(["class"]),
      "observer attributeFilter = " + JSON.stringify(observer.options.attributeFilter));
  });

  await check("navigation listeners are attached while running", () => {
    assert(on.tree.documentListeners.has("yt-navigate-finish"), "yt-navigate-finish listener missing");
    assert(on.windowListeners.has("popstate"), "popstate listener missing");
  });

  // --- Scenario B: adBlocking=false at boot ---
  const off = boot(false);
  await off.flush();

  await check("adBlocking=false at boot creates no style, observer, listener or timer", () => {
    assert(off.styleEl() === null, "style was injected");
    assert(off.tree.head.children.length === 0, "something was appended to <head>");
    assert(off.observerInstances.length === 0, "MutationObserver was created");
    assert(off.tree.documentListeners.size === 0, "document navigation listener registered");
    assert(off.windowListeners.size === 0, "window navigation listener registered");
    assert(off.timers.length === 0, "a timer was scheduled");
    assert(off.storageListeners.length === 1, "expected one passive storage listener for re-enable");
  });

  // --- Scenario C: runtime toggle off then back on ---
  const toggle = boot(true);
  await toggle.flush();

  await check("runtime toggle-off removes style, disconnects observer, detaches navigation", async () => {
    assert(toggle.styleEl(), "precondition: style not injected");
    const observer = toggle.latestObserver();
    assert(observer.connected, "precondition: observer not connected");
    // Leave a debounce timer pending, then disable.
    observer.callback([]);
    assert(toggle.timers.length === 1 && !toggle.timers[0].cleared, "precondition: no pending debounce");
    toggle.storage.adBlocking = false;
    toggle.triggerStorage({ adBlocking: { oldValue: true, newValue: false } });
    assert(toggle.styleEl() === null, "style still present");
    assert(toggle.tree.head.children.length === 0, "style still attached to <head>");
    assert(observer.connected === false, "observer still connected");
    assert(observer.disconnectCalls >= 1, "observer.disconnect was not called");
    assert(toggle.tree.documentListeners.size === 0, "document navigation listeners still attached");
    assert(toggle.windowListeners.size === 0, "window navigation listeners still attached");
    assert(toggle.timers[0].cleared, "pending debounce timer was not cleared");
    await new Promise((resolve) => setTimeout(resolve, 320));
    assert(toggle.timers[0].fired === false, "cleared debounce still ran");
    assert(toggle.styleEl() === null, "cleared debounce re-injected the style");
    assert(toggle.observerInstances.length === 1, "a new observer was created while off");
  });

  await check("runtime toggle-on re-injects the style, observer and navigation listeners", async () => {
    toggle.storage.adBlocking = true;
    toggle.triggerStorage({ adBlocking: { oldValue: false, newValue: true } });
    await toggle.flush();
    const style = toggle.styleEl();
    assert(style, "style not re-injected");
    assert(styleSelectors(style).length === hideSelectors.length + 1,
      "styles incomplete after re-enable: " + styleSelectors(style).length + " rules");
    const observer = toggle.latestObserver();
    assert(observer.connected, "observer not reconnected");
    assert(toggle.tree.documentListeners.has("yt-navigate-finish"), "yt-navigate-finish not re-attached");
    assert(toggle.windowListeners.has("popstate"), "popstate not re-attached");
  });

  // --- Scenario D: static no-polling / timer hygiene ---
  await check("only timer in source is the 250 ms debounce; no polling or console/network", () => {
    const source = readYoutube();
    const timeoutCount = (source.match(/\bsetTimeout\s*\(/g) || []).length;
    assert(timeoutCount === 1, "setTimeout count = " + timeoutCount);
    assert(!/\bsetInterval\s*\(/.test(source), "setInterval is used");
    assert(!/\brequestAnimationFrame\s*\(/.test(source), "requestAnimationFrame is used");
    assert(/DEBOUNCE_MS\s*=\s*250/.test(source), "debounce constant is not 250");
    assert(!/\bconsole\s*\./.test(source), "console output is present");
    assert(!/\bfetch\s*\(/.test(source), "fetch is used");
    assert(!/\bXMLHttpRequest\b/.test(source), "XMLHttpRequest is used");
    const timerDelays = [].concat(on.timers, toggle.timers).map((record) => record.delay);
    timerDelays.forEach((delay) => assert(delay === 250, "non-debounce timer delay " + delay));
  });

  console.log("");
  if (failures.length) {
    console.log(failures.length + " check(s) failed");
    failures.forEach((failure) => console.log("  - " + failure));
    process.exit(1);
  }
  console.log("all independent QA checks passed");
}

main().catch((error) => {
  console.log("HARNESS ERROR " + (error && error.stack ? error.stack : error));
  process.exit(2);
});
