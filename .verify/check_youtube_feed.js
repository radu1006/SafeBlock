"use strict";

// Verification for the YouTube in-feed ad gap: a home-feed "Sponsored" card is
// first-party youtube.com DOM, so network blocking cannot remove it. The
// content script must hide YouTube's feed/promoted/shelf/masthead renderers
// through its single injected stylesheet, without touching first-party
// containers such as the rich grid or #content.
//
// Run: node .verify/check_youtube_feed.js

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const failures = [];

// Selectors the stylesheet must contain, independent of what the content
// script currently declares: deleting one from HIDE_SELECTORS has to fail here.
const REQUIRED_SELECTORS = [
  // Player-area ads (pre-existing coverage).
  "#player-ads",
  ".ytp-ad-overlay-container",
  "ytd-display-ad-renderer",
  // In-feed, promoted, shelf and masthead ads.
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

// First-party containers that must never be hidden.
const FORBIDDEN_SELECTORS = [
  "ytd-rich-item-renderer",
  "ytd-rich-grid-renderer",
  "#content",
  "#primary"
];

const STYLE_ID = "safeblock-youtube-ads";
const SCRIPT_FILES = ["lib/compat.js", "lib/settings.js", "content/youtube.js"];

function ruleFor(selector) {
  return selector + " { display: none !important; }";
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(relative) {
  return fs.readFileSync(path.join(root, relative), "utf8");
}

function readHideSelectors() {
  const match = /const HIDE_SELECTORS = \[([\s\S]*?)\];/.exec(read("content/youtube.js"));
  assert(match, "HIDE_SELECTORS array not found in content/youtube.js");
  return match[1]
    .replace(/\/\/[^\n]*/g, "")
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token.length > 0)
    .map((token) => {
      const quoted = /^["'](.+)["']$/.exec(token);
      assert(quoted, "unexpected HIDE_SELECTORS token " + JSON.stringify(token));
      return quoted[1];
    });
}

// Minimal document/window/browser stubs, in the style of check_scope.js: the
// style only becomes findable through getElementById once appendChild ran.
function createStubDocument() {
  const byId = new Map();
  const listeners = new Map();
  const head = {
    children: [],
    appendChild(child) {
      this.children.push(child);
      if (child && child.id) {
        byId.set(child.id, child);
      }
    }
  };
  const document = {
    head,
    body: null,
    documentElement: null,
    querySelectorAll: () => [],
    getElementById: (id) => (byId.has(id) ? byId.get(id) : null),
    createElement: () => ({
      id: "",
      textContent: "",
      remove() {
        if (this.id) {
          byId.delete(this.id);
        }
        const index = head.children.indexOf(this);
        if (index !== -1) {
          head.children.splice(index, 1);
        }
      }
    }),
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: (type, handler) => {
      if (listeners.get(type) === handler) {
        listeners.delete(type);
      }
    }
  };
  return { document, head, listeners };
}

function loadContentScript(adBlocking) {
  const stub = createStubDocument();
  const storageListeners = [];
  const windowListeners = new Map();
  const context = vm.createContext({
    setTimeout,
    clearTimeout,
    MutationObserver: undefined,
    document: stub.document,
    window: {
      addEventListener: (type, handler) => windowListeners.set(type, handler),
      removeEventListener: (type, handler) => {
        if (windowListeners.get(type) === handler) {
          windowListeners.delete(type);
        }
      }
    },
    browser: {
      storage: {
        local: {
          get: () => Promise.resolve({ adBlocking }),
          set: () => Promise.resolve()
        },
        onChanged: { addListener: (handler) => storageListeners.push(handler) }
      }
    }
  });
  SCRIPT_FILES.forEach((file) => {
    vm.runInContext(read(file), context, { filename: file });
  });
  return { context, stub, storageListeners, windowListeners };
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function check(name, fn) {
  try {
    await fn();
    console.log("PASS " + name);
  } catch (error) {
    failures.push(name + ": " + error.message);
    console.log("FAIL " + name + " - " + error.message);
  }
}

async function main() {
  await check("HIDE_SELECTORS declares at least one selector", () => {
    assert(readHideSelectors().length > 0, "HIDE_SELECTORS is empty");
  });

  await check("HIDE_SELECTORS contains every required ad selector", () => {
    const selectors = readHideSelectors();
    REQUIRED_SELECTORS.forEach((selector) => {
      assert(selectors.includes(selector), "missing " + selector);
    });
  });

  await check(".ytp-ad-module is deliberately not hidden (ad controls stay usable)", async () => {
    assert(!readHideSelectors().includes(".ytp-ad-module"),
      ".ytp-ad-module is still in HIDE_SELECTORS");
    const { stub } = loadContentScript(true);
    await flush();
    const style = stub.document.getElementById(STYLE_ID);
    assert(style, "style element " + STYLE_ID + " was not injected");
    assert(!style.textContent.includes(".ytp-ad-module"),
      "injected stylesheet still hides .ytp-ad-module");
  });

  await check("HIDE_SELECTORS contains no first-party container selector", () => {
    const selectors = readHideSelectors();
    FORBIDDEN_SELECTORS.forEach((selector) => {
      assert(!selectors.includes(selector), "forbidden " + selector);
    });
  });

  await check("adBlocking=true injects a rule for every HIDE_SELECTORS entry", async () => {
    const { stub } = loadContentScript(true);
    assert(stub.document.getElementById(STYLE_ID) === null,
      "style injected before settings resolved");
    await flush();
    const style = stub.document.getElementById(STYLE_ID);
    assert(style, "style element " + STYLE_ID + " was not injected");
    const rules = style.textContent.split("\n").map((line) => line.trim());
    readHideSelectors().forEach((selector) => {
      assert(rules.includes(ruleFor(selector)),
        "stylesheet is missing rule for " + selector);
    });
    REQUIRED_SELECTORS.forEach((selector) => {
      assert(rules.includes(ruleFor(selector)),
        "stylesheet is missing rule for " + selector);
    });
  });

  await check("injected stylesheet never hides first-party containers", async () => {
    const { stub } = loadContentScript(true);
    await flush();
    const style = stub.document.getElementById(STYLE_ID);
    assert(style, "style element " + STYLE_ID + " was not injected");
    FORBIDDEN_SELECTORS.forEach((selector) => {
      assert(!style.textContent.includes(selector),
        "stylesheet hides first-party container " + selector);
    });
  });

  await check("adBlocking=false injects no style", async () => {
    const { stub } = loadContentScript(false);
    await flush();
    assert(stub.document.getElementById(STYLE_ID) === null, "style was injected");
    assert(stub.head.children.length === 0, "nothing may be appended to <head>");
  });

  await check("storage.onChanged adBlocking=false removes the injected style", async () => {
    const { stub, storageListeners, windowListeners } = loadContentScript(true);
    await flush();
    assert(stub.document.getElementById(STYLE_ID), "style was not injected first");
    assert(storageListeners.length === 1,
      "expected exactly one storage.onChanged listener, found " + storageListeners.length);
    storageListeners.forEach((listener) => {
      listener({ adBlocking: { oldValue: true, newValue: false } }, "local");
    });
    assert(stub.document.getElementById(STYLE_ID) === null,
      "style element was not removed");
    assert(stub.head.children.length === 0, "style is still attached to <head>");
    assert(stub.listeners.size === 0, "document navigation listeners are still attached");
    assert(windowListeners.size === 0, "window navigation listeners are still attached");
  });

  await check("content script keeps one debounce timer and no console/network calls", () => {
    const source = read("content/youtube.js");
    const timeouts = source.match(/\bsetTimeout\s*\(/g) || [];
    assert(timeouts.length === 1, "expected 1 setTimeout call, found " + timeouts.length);
    assert(!/\bsetInterval\s*\(/.test(source), "setInterval is used");
    assert(!/\bconsole\s*\./.test(source), "console output is present");
    assert(!/\bfetch\s*\(/.test(source), "fetch is used");
    assert(!/\bXMLHttpRequest\b/.test(source), "XMLHttpRequest is used");
  });

  if (failures.length) {
    console.log("\n" + failures.length + " check(s) failed");
    process.exit(1);
  }
  console.log("\nall checks passed");
}

main();
