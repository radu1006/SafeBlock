"use strict";

// Developer-side stub-DOM check for the mid-roll fast-forward fix in
// content/youtube.js.
//
// Loads lib/compat.js + lib/settings.js + content/youtube.js in a vm against a
// tiny stub player and exercises:
//   (a) a reachable ad end (inside video.seekable) is seeked to duration - 0.1,
//       exactly once;
//   (b) a mid-roll ad whose reported duration ends outside every seekable range
//       is NOT seeked, on any number of debounced passes;
//   (c) a seek that fails is rate-limited and capped, so the 250 ms debounce
//       cannot re-issue it forever;
//   (d) recovery: a seekable range that later covers the ad end is seeked, and
//       a new duration (new ad/video) resets the attempt cap;
//   (e) `.ytp-ad-module` (badge/countdown/skip button) is deliberately not in
//       HIDE_SELECTORS and not hidden by the injected stylesheet;
//   (f) stop() clears the pending 250 ms debounce, removes the style and leaves
//       no seek that can run after ad blocking is turned off.
//
// Run: node .verify/dev_midroll_ad.js
// Historical control (must fail on the pre-fix script):
//   SAFEBLOCK_YOUTUBE_SRC=.verify/pre_midroll_youtube.js node .verify/dev_midroll_ad.js

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const failures = [];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function check(name, fn) {
  try {
    const result = fn();
    if (result && typeof result.then === "function") {
      await result;
    }
    console.log("PASS " + name);
  } catch (error) {
    failures.push(name + ": " + error.message);
    console.log("FAIL " + name + " - " + error.message);
  }
}

function read(relative) {
  // Optional override so the same harness can be pointed at the pre-fix copy to
  // prove the checks have teeth.
  const override = process.env.SAFEBLOCK_YOUTUBE_SRC;
  if (override && relative === "content/youtube.js") {
    return fs.readFileSync(override, "utf8");
  }
  return fs.readFileSync(path.join(root, relative), "utf8");
}

// ---------------------------------------------------------------- stub DOM

class StubElement {
  constructor(tagName) {
    this.tagName = String(tagName).toLowerCase();
    this.localName = this.tagName;
    this.id = "";
    this.ownClasses = [];
    this.children = [];
    this.parentNode = null;
    this.ownText = "";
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

  get classList() {
    const element = this;
    return {
      contains(name) {
        return element.ownClasses.indexOf(name) !== -1;
      },
      add(name) {
        if (element.ownClasses.indexOf(name) === -1) {
          element.ownClasses.push(name);
        }
      },
      remove(name) {
        const index = element.ownClasses.indexOf(name);
        if (index !== -1) {
          element.ownClasses.splice(index, 1);
        }
      }
    };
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

  querySelector(selector) {
    return queryAll(this, selector, false)[0] || null;
  }
}

function parseCompound(text) {
  const compound = { tag: null, id: null, classes: [] };
  let rest = String(text).trim();
  while (rest.length) {
    let match = /^([A-Za-z][\w-]*)/.exec(rest);
    if (match) {
      compound.tag = match[1].toLowerCase();
      rest = rest.slice(match[0].length);
      continue;
    }
    match = /^#([A-Za-z_][\w-]*)/.exec(rest);
    if (match) {
      compound.id = match[1];
      rest = rest.slice(match[0].length);
      continue;
    }
    match = /^\.([A-Za-z_][\w-]*)/.exec(rest);
    if (match) {
      compound.classes.push(match[1]);
      rest = rest.slice(match[0].length);
      continue;
    }
    throw new Error("unsupported selector token in " + JSON.stringify(text));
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
  return compound.classes.every((name) => element.ownClasses.indexOf(name) !== -1);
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

function matchesSelector(element, selector) {
  return String(selector).split(",").some((group) => {
    const parts = group.trim().split(/\s+/).filter(Boolean).map(parseCompound);
    if (!parts.length) {
      return false;
    }
    return matchFrom(element, parts, parts.length - 1);
  });
}

function queryAll(scope, selector, includeScope) {
  const found = [];
  function walk(element, isRoot) {
    if ((includeScope || !isRoot) && element !== scope &&
        matchesSelector(element, selector)) {
      found.push(element);
    }
    element.children.forEach((child) => walk(child, false));
  }
  walk(scope, true);
  return found;
}

function add(parent, tagName, options) {
  const element = new StubElement(tagName);
  const opts = options || {};
  if (opts.id) {
    element.id = opts.id;
  }
  if (opts.classes) {
    element.ownClasses = opts.classes.split(/\s+/).filter(Boolean);
  }
  return parent.appendChild(element);
}

function makeRanges(list) {
  return {
    length: list.length,
    start: (index) => list[index][0],
    end: (index) => list[index][1]
  };
}

function makeVideo(parent, spec) {
  const video = add(parent, "video", { classes: spec.classes || "ad-showing" });
  video.duration = spec.duration;
  video.seekable = makeRanges(spec.seekable || []);
  video.seekWrites = [];
  video.failSeek = !!spec.failSeek;
  video.stall = !!spec.stall;
  let playbackTime = typeof spec.currentTime === "number" ? spec.currentTime : 0;
  Object.defineProperty(video, "currentTime", {
    configurable: true,
    get() {
      return playbackTime;
    },
    set(value) {
      video.seekWrites.push(value);
      if (video.failSeek) {
        throw new Error("simulated unreachable seek");
      }
      if (video.stall) {
        return;
      }
      playbackTime = value;
    }
  });
  // Harness-only helper: move the playhead without recording a seek attempt.
  video.setPlaybackTime = function (value) {
    playbackTime = value;
  };
  return video;
}

function buildDocument() {
  const html = new StubElement("html");
  const head = new StubElement("head");
  const body = new StubElement("body");
  html.appendChild(head);
  html.appendChild(body);
  const listeners = new Map();
  const document = {
    head,
    body,
    documentElement: html,
    createElement: (tagName) => new StubElement(tagName),
    getElementById: (id) => queryAll(html, "#" + id, true)[0] || null,
    querySelectorAll: (selector) => queryAll(html, selector, true),
    addEventListener: (type, handler) => listeners.set(type, handler),
    removeEventListener: (type, handler) => {
      if (listeners.get(type) === handler) {
        listeners.delete(type);
      }
    }
  };
  return { document, html, head, body, listeners };
}

// ------------------------------------------------------------- vm harness

const STYLE_ID = "safeblock-youtube-ads";
const SCRIPT_FILES = ["lib/compat.js", "lib/settings.js", "content/youtube.js"];

function boot(videoSpecs) {
  const tree = buildDocument();
  const player = add(tree.body, "div", { id: "movie_player" });
  const adModule = add(player, "div", { classes: "ytp-ad-module" });
  const badge = add(adModule, "div", { classes: "ytp-ad-badge" });
  const skipButton = add(adModule, "button", { classes: "ytp-ad-skip-button" });
  const adContainer = add(player, "div", { classes: "ad-interrupting" });
  const videos = videoSpecs.map((spec) => makeVideo(adContainer, spec));

  const storageListeners = [];
  const windowListeners = new Map();
  const observerInstances = [];
  const timers = [];
  const clock = { now: 1000 };
  const storage = { adBlocking: true, adultFilter: false };
  let nextTimerId = 1;

  class StubMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.connected = false;
      observerInstances.push(this);
    }

    observe() {
      this.connected = true;
    }

    disconnect() {
      this.connected = false;
    }
  }

  function trackedSetTimeout(fn, delay) {
    const record = {
      id: nextTimerId,
      fn,
      delay,
      fired: false,
      cleared: false
    };
    nextTimerId += 1;
    timers.push(record);
    return record.id;
  }

  function trackedClearTimeout(id) {
    const record = timers.find((candidate) => candidate.id === id);
    if (record) {
      record.cleared = true;
    }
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
    Date: { now: () => clock.now },
    browser: {
      storage: {
        local: {
          get: () => Promise.resolve({
            adBlocking: storage.adBlocking,
            adultFilter: storage.adultFilter
          }),
          set: () => Promise.resolve()
        },
        onChanged: { addListener: (handler) => storageListeners.push(handler) }
      }
    }
  });

  SCRIPT_FILES.forEach((file) => {
    vm.runInContext(read(file), context, { filename: file });
  });

  return Object.assign(tree, {
    adModule,
    badge,
    skipButton,
    videos,
    storage,
    storageListeners,
    windowListeners,
    observerInstances,
    timers,
    clock,
    styleEl: () => tree.document.getElementById(STYLE_ID),
    latestObserver: () => observerInstances[observerInstances.length - 1],
    pendingTimer: () => timers.find((record) => !record.fired && !record.cleared),
    triggerObserver() {
      const observer = observerInstances[observerInstances.length - 1];
      assert(observer, "no MutationObserver was created");
      observer.callback([]);
    },
    flushDebounce() {
      const record = timers.find((candidate) => !candidate.fired && !candidate.cleared);
      assert(record, "no pending debounce timer to flush");
      record.fired = true;
      record.fn();
    },
    triggerStorage(change) {
      storageListeners.forEach((listener) => listener(change, "local"));
    }
  });
}

function settle() {
  return new Promise((resolve) => setImmediate(resolve));
}

function styleSelectors(env) {
  const style = env.styleEl();
  assert(style, "style element " + STYLE_ID + " not injected");
  return style.textContent.split("\n").map((line) => line.trim()).filter(Boolean)
    .map((line) => {
      const match = /^(.+?)\s*\{\s*display:\s*none\s*!important;\s*\}$/.exec(line);
      assert(match, "unexpected stylesheet line " + JSON.stringify(line));
      return match[1].trim();
    });
}

function readHideSelectors() {
  const source = read("content/youtube.js");
  const match = /const HIDE_SELECTORS = \[([\s\S]*?)\];/.exec(source);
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

function targetFor(video) {
  return Math.max(0, video.duration - 0.1);
}

function near(actual, expected) {
  return Math.abs(actual - expected) < 1e-6;
}

// --------------------------------------------------------------- checks

async function main() {
  await check("(a) reachable ad end is seeked to duration - 0.1 exactly once", async () => {
    const env = boot([{ duration: 30, currentTime: 5, seekable: [[0, 30]] }]);
    await settle();
    const video = env.videos[0];
    assert(video.seekWrites.length === 1,
      "seek writes = " + JSON.stringify(video.seekWrites));
    assert(near(video.seekWrites[0], targetFor(video)),
      "seek target " + video.seekWrites[0] + " != " + targetFor(video));
    env.triggerObserver();
    env.flushDebounce();
    assert(video.seekWrites.length === 1, "a second pass re-seeked the ad");
  });

  await check("(b) mid-roll ad end outside the seekable range is not seeked", async () => {
    const env = boot([{ duration: 312, currentTime: 95, seekable: [[0, 120]] }]);
    await settle();
    const video = env.videos[0];
    assert(video.seekWrites.length === 0,
      "unreachable ad end was seeked: " + JSON.stringify(video.seekWrites));
    for (let pass = 0; pass < 4; pass += 1) {
      env.clock.now += 1000;
      env.triggerObserver();
      env.flushDebounce();
    }
    assert(video.seekWrites.length === 0,
      "unreachable ad end was retried: " + JSON.stringify(video.seekWrites));
    assert(video.currentTime === 95, "playhead moved to " + video.currentTime);
  });

  await check("(c) a failing seek is rate-limited and capped", async () => {
    const env = boot([{
      duration: 30,
      currentTime: 5,
      seekable: [[0, 30]],
      failSeek: true
    }]);
    await settle();
    const video = env.videos[0];
    assert(video.seekWrites.length === 1,
      "boot attempt count = " + video.seekWrites.length);
    env.triggerObserver();
    env.flushDebounce();
    assert(video.seekWrites.length === 1,
      "an immediate repeat pass was not rate-limited: " + video.seekWrites.length);
    for (let pass = 0; pass < 6; pass += 1) {
      env.clock.now += 5000;
      env.triggerObserver();
      env.flushDebounce();
    }
    assert(video.seekWrites.length <= 3,
      "attempts were not capped: " + video.seekWrites.length);
    const capped = video.seekWrites.length;
    env.clock.now += 5000;
    env.triggerObserver();
    env.flushDebounce();
    assert(video.seekWrites.length === capped,
      "capped element was seeked again: " + video.seekWrites.length);
  });

  await check("(d) recovery: later reachable range and a new duration seek", async () => {
    const late = boot([{ duration: 312, currentTime: 95, seekable: [[0, 120]] }]);
    await settle();
    const video = late.videos[0];
    assert(video.seekWrites.length === 0, "precondition: unreachable end was seeked");
    video.seekable = makeRanges([[0, 312]]);
    late.clock.now += 1000;
    late.triggerObserver();
    late.flushDebounce();
    assert(video.seekWrites.length === 1,
      "a range that became seekable was not used: " + video.seekWrites.length);
    assert(near(video.seekWrites[0], targetFor(video)),
      "recovered seek target = " + video.seekWrites[0]);

    const retry = boot([{
      duration: 30,
      currentTime: 5,
      seekable: [[0, 30]],
      failSeek: true
    }]);
    await settle();
    const second = retry.videos[0];
    for (let pass = 0; pass < 6; pass += 1) {
      retry.clock.now += 5000;
      retry.triggerObserver();
      retry.flushDebounce();
    }
    const capped = second.seekWrites.length;
    assert(capped >= 1 && capped <= 3, "attempts not bounded: " + capped);

    // Same element, new ad: a different duration has to reset the cap.
    second.failSeek = false;
    second.duration = 60;
    second.seekable = makeRanges([[0, 60]]);
    second.setPlaybackTime(3);
    second.seekWrites.length = 0;
    retry.clock.now += 5000;
    retry.triggerObserver();
    retry.flushDebounce();
    assert(second.seekWrites.length === 1,
      "new duration did not reset the attempt cap: " + second.seekWrites.length);
    assert(near(second.seekWrites[0], 59.9),
      "new ad seek target = " + second.seekWrites[0]);
  });

  await check("(e) .ytp-ad-module and the skip button stay visible", async () => {
    const env = boot([{ duration: 30, currentTime: 5, seekable: [[0, 30]] }]);
    await settle();
    const hideSelectors = readHideSelectors();
    assert(hideSelectors.indexOf(".ytp-ad-module") === -1,
      ".ytp-ad-module is still in HIDE_SELECTORS");
    const style = env.styleEl();
    assert(style, "style element not injected");
    assert(style.textContent.indexOf(".ytp-ad-module") === -1,
      "injected stylesheet still hides .ytp-ad-module");
    const rules = styleSelectors(env);
    [env.adModule, env.badge, env.skipButton].forEach((element) => {
      const matched = rules.filter((selector) => matchesSelector(element, selector));
      assert(matched.length === 0,
        element.tagName + "." + element.ownClasses.join(".") +
        " is hidden by " + matched.join(", "));
    });
    assert(env.adModule.children.indexOf(env.skipButton) !== -1,
      "skip button is no longer inside the ad module");
  });

  await check("(f) stop() clears the debounce and no seek runs afterwards", async () => {
    const env = boot([{ duration: 30, currentTime: 5, seekable: [[0, 30]], stall: true }]);
    await settle();
    const video = env.videos[0];
    const beforeStop = video.seekWrites.length;
    assert(beforeStop === 1, "boot attempt count = " + beforeStop);
    env.triggerObserver();
    const pending = env.pendingTimer();
    assert(pending, "no debounce timer was scheduled");
    assert(pending.delay === 250, "debounce delay = " + pending.delay);
    env.storage.adBlocking = false;
    env.triggerStorage({ adBlocking: { oldValue: true, newValue: false } });
    assert(pending.cleared, "pending debounce timer was not cleared");
    assert(env.styleEl() === null, "injected style was not removed");
    assert(env.latestObserver().connected === false, "observer still connected");
    assert(env.timers.every((record) => record.delay === 250),
      "a non-debounce timer was created");
    env.clock.now += 5000;
    pending.fn();
    assert(video.seekWrites.length === beforeStop,
      "a seek ran after stop(): " + video.seekWrites.length);
  });

  console.log("");
  if (failures.length) {
    console.log(failures.length + " mid-roll check(s) failed");
    failures.forEach((failure) => console.log("  - " + failure));
    process.exit(1);
  }
  console.log("all mid-roll ad checks passed");
}

main().catch((error) => {
  console.log("HARNESS ERROR " + (error && error.stack ? error.stack : error));
  process.exit(2);
});
