"use strict";

// QA-owned, independent harness for the mid-roll ad fast-forward fix.
// Ticket: tkt_97e570c3-c0b7-4cfa-b85c-db335a4e4c7b (QA Engineer).
//
// Written from scratch for this verification. It does NOT import, extend or
// copy `.verify/dev_midroll_ad.js`: the stub DOM, the pass driver, the fake
// clock and every expected number below are QA's own. Every figure in
// QA_REPORT.md Addendum 3 comes out of this file.
//
// What it does: evaluates lib/compat.js + lib/settings.js + the script under
// test inside node:vm against a stub YouTube player, then drives the script one
// debounced pass at a time with a manual clock, so each seek attempt is
// attributable to one pass.
//
// Run against the working tree:
//   node .verify/qa_midroll_ad.js
// Negative control (the recorded pre-fix script: every fix assertion must fail):
//   QA_YOUTUBE_SRC=.verify/pre_midroll_youtube.js node .verify/qa_midroll_ad.js
//
// Checks:
//   I1  a reachable ad end is seeked once, to duration - 0.1, inside seekable
//   I2  an ad end outside every seekable range is never seeked (mid-roll case)
//   I3  a seekable window that starts after the playhead is still honoured
//   I4  boundary: range end just below the target -> no seek; at the target -> seek
//   I5  no seek while unreachable, playhead untouched, seek once the range grows
//   I6  a failing seek is not re-issued inside the 1000 ms cooldown
//   I7  a stalled seek stops seeking after MAX_SEEK_ATTEMPTS (2) attempts
//   I8  an abandoned seek calls video.play() exactly once (ticket requirement)
//   I9  skip-button clicks still happen on later passes (no regression)
//   I10 ad UI stays visible: .ytp-ad-module/badge/countdown/skip button are not
//       hidden while #player-ads and .ytp-ad-overlay-container still are
//   I11 HIDE_SELECTORS differs from the pre-fix copy only by .ytp-ad-module
//   I12 adBlocking=false at boot: no style/observer/listener/timer, no seek/click
//   I13 toggle-off mid-ad disconnects, stops seeking and stops clicking
//   I14 toggle-on restores style, observer and navigation listeners
//   I15 source hygiene: one 250 ms debounce, no polling/console/network/eval
//
// Exit: 0 all checks passed, 1 at least one failed, 2 harness error.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const SOURCE = process.env.QA_YOUTUBE_SRC || path.join(ROOT, "content", "youtube.js");
const BASELINE = path.join(ROOT, ".verify", "pre_midroll_youtube.js");
const STYLE_ID = "safeblock-youtube-ads";
const SEEK_END_MARGIN = 0.1;
const SEEK_COOLDOWN_MS = 1000;
const MAX_SEEK_ATTEMPTS = 2;
const DEBOUNCE_MS = 250;

const failures = [];
const rows = [];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function readSource(file) {
  return fs.readFileSync(file, "utf8");
}

async function check(id, name, fn) {
  try {
    await fn();
    rows.push({ id, name, status: "PASS", detail: "" });
    console.log("PASS [" + id + "] " + name);
  } catch (error) {
    rows.push({ id, name, status: "FAIL", detail: error.message });
    failures.push(id + " " + name + ": " + error.message);
    console.log("FAIL [" + id + "] " + name + " - " + error.message);
  }
}

function settle() {
  return new Promise((resolve) => setImmediate(resolve));
}

// ------------------------------------------------------------- stub DOM
//
// Tags, #ids, .classes and the descendant combinator (the only shapes the
// stylesheet and the script's selectors use). No substring matching anywhere.

function parseCompound(text) {
  const compound = { tag: null, id: null, classes: [] };
  let rest = String(text);
  while (rest.length) {
    let match;
    if ((match = /^#([A-Za-z_][\w-]*)/.exec(rest))) {
      compound.id = match[1];
    } else if ((match = /^\.([A-Za-z_][\w-]*)/.exec(rest))) {
      compound.classes.push(match[1]);
    } else if ((match = /^\*/.exec(rest))) {
      compound.wild = true;
    } else if ((match = /^([A-Za-z][\w-]*)/.exec(rest))) {
      compound.tag = match[1].toLowerCase();
    } else {
      throw new Error("qa stub selector: unsupported token in " + JSON.stringify(text));
    }
    rest = rest.slice(match[0].length);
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

function matchGroup(element, parts, index) {
  if (!matchesCompound(element, parts[index])) {
    return false;
  }
  if (index === 0) {
    return true;
  }
  let ancestor = element.parentNode;
  while (ancestor && ancestor.tagName) {
    if (matchGroup(ancestor, parts, index - 1)) {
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
    return matchGroup(element, parts, parts.length - 1);
  });
}

function selfRule(element, rules) {
  const matched = rules.filter((rule) => matchesSelector(element, rule));
  return matched.length ? matched.join(", ") : null;
}

function hiddenByRule(element, rules) {
  let current = element;
  while (current && current.tagName) {
    const matched = selfRule(current, rules);
    if (matched) {
      return matched;
    }
    current = current.parentNode;
  }
  return null;
}

class Elem {
  constructor(tagName, options) {
    const opts = options || {};
    this.tagName = String(tagName).toLowerCase();
    this.localName = this.tagName;
    this.id = opts.id || "";
    this.classes = new Set((opts.classes || "").split(/\s+/).filter(Boolean));
    this.children = [];
    this.parentNode = null;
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
      contains: (name) => element.classes.has(name),
      add: (name) => element.classes.add(name),
      remove: (name) => element.classes.delete(name)
    };
  }

  querySelectorAll(selector) {
    const found = [];
    walk(this, (element) => {
      if (matchesSelector(element, selector)) {
        found.push(element);
      }
    });
    return found;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function walk(root, visit) {
  for (const child of root.children) {
    visit(child);
    walk(child, visit);
  }
}

function add(parent, tagName, options) {
  return parent.appendChild(new Elem(tagName, options));
}

// --------------------------------------------------------------- fixtures

const SCRIPT_FILES = ["lib/compat.js", "lib/settings.js"];

function makeVideo(parent, spec) {
  const video = add(parent, "video");
  video.duration = spec.duration;
  let ranges = spec.seekable || [];
  video.seekable = {
    get length() {
      return ranges.length;
    },
    start(index) {
      return ranges[index][0];
    },
    end(index) {
      return ranges[index][1];
    }
  };
  video.setSeekable = (next) => {
    ranges = next;
  };
  video.seekWrites = [];
  video.playCalls = 0;
  video.play = function play() {
    video.playCalls += 1;
    return Promise.resolve();
  };
  let playhead = typeof spec.currentTime === "number" ? spec.currentTime : 0;
  Object.defineProperty(video, "currentTime", {
    configurable: true,
    get() {
      return playhead;
    },
    set(value) {
      video.seekWrites.push(value);
      if (spec.mode === "throw") {
        throw new Error("qa stub: seek rejected");
      }
      if (spec.mode === "stall") {
        // Accept the write, refuse to move: a seek that has no effect.
        return;
      }
      playhead = value;
    }
  });
  video.setPlayhead = (value) => {
    playhead = value;
  };
  return video;
}

function bootEnv(options) {
  const opts = options || {};
  const html = new Elem("html");
  const head = new Elem("head");
  const body = new Elem("body");
  html.appendChild(head);
  html.appendChild(body);

  const player = add(body, "div", { id: "movie_player" });
  const playerAds = add(player, "div", { id: "player-ads" });
  const adModule = add(player, "div", { classes: "ytp-ad-module" });
  const videoAds = add(adModule, "div", { classes: "video-ads" });
  const badge = add(videoAds, "div", { classes: "ytp-ad-badge" });
  const countdown = add(videoAds, "div", { classes: "ytp-ad-duration-remaining" });
  const skipButton = add(videoAds, "button", { classes: "ytp-ad-skip-button" });
  const overlay = add(adModule, "div", { classes: "ytp-ad-overlay-container" });
  const overlayClose = add(overlay, "button", { classes: "ytp-ad-overlay-close-button" });
  const adContainer = add(player, "div", { classes: "ad-interrupting" });
  const video = makeVideo(adContainer, opts.video || {});

  let clicks = 0;
  skipButton.click = () => {
    clicks += 1;
  };

  const clock = { now: 50000 };
  const timers = [];
  const observers = [];
  const storageListeners = [];
  const documentListeners = new Map();
  const windowListeners = new Map();
  const storage = { adBlocking: opts.adBlocking !== false, adultFilter: false };
  let nextTimerId = 1;

  function fakeSetTimeout(fn, delay) {
    const record = { id: nextTimerId, fn, delay, fired: false, cleared: false };
    nextTimerId += 1;
    timers.push(record);
    return record.id;
  }

  function fakeClearTimeout(id) {
    const record = timers.find((candidate) => candidate.id === id);
    if (record) {
      record.cleared = true;
    }
  }

  class StubObserver {
    constructor(callback) {
      this.callback = callback;
      this.target = null;
      this.options = null;
      this.connected = false;
      this.disconnects = 0;
      observers.push(this);
    }

    observe(target, observerOptions) {
      this.target = target;
      this.options = observerOptions;
      this.connected = true;
    }

    disconnect() {
      this.connected = false;
      this.disconnects += 1;
    }
  }

  const document = {
    head,
    body,
    documentElement: html,
    createElement: (tagName) => new Elem(tagName),
    getElementById(id) {
      let found = null;
      walk(html, (element) => {
        if (!found && element.id === id) {
          found = element;
        }
      });
      return found;
    },
    querySelectorAll: (selector) => {
      const found = [];
      walk(html, (element) => {
        if (matchesSelector(element, selector)) {
          found.push(element);
        }
      });
      return found;
    },
    addEventListener: (type, handler) => documentListeners.set(type, handler),
    removeEventListener: (type, handler) => {
      if (documentListeners.get(type) === handler) {
        documentListeners.delete(type);
      }
    }
  };

  const context = vm.createContext({
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    MutationObserver: StubObserver,
    Date: { now: () => clock.now },
    document,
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
    vm.runInContext(readSource(path.join(ROOT, file)), context, { filename: file });
  });
  vm.runInContext(readSource(SOURCE), context, { filename: "script-under-test" });

  function pendingTimer() {
    const live = timers.filter((record) => !record.fired && !record.cleared);
    return live.length === 1 ? live[0] : null;
  }

  const env = {
    document,
    head,
    body,
    player,
    playerAds,
    adModule,
    badge,
    countdown,
    skipButton,
    overlay,
    overlayClose,
    video,
    clock,
    timers,
    observers,
    storage,
    storageListeners,
    documentListeners,
    windowListeners,
    clickCount: () => clicks,
    styleEl: () => document.getElementById(STYLE_ID),
    observer: () => observers[observers.length - 1],
    pendingTimer,
    pendingTimerCount: () => timers.filter((record) => !record.fired && !record.cleared).length,
    // One debounced pass: deliver a mutation record, then run the timer it set.
    pass() {
      const observer = observers[observers.length - 1];
      assert(observer, "no MutationObserver exists to deliver a record");
      observer.callback([]);
      const timer = pendingTimer();
      assert(timer, "the mutation did not schedule a debounce timer");
      timer.fired = true;
      timer.fn();
    },
    deliverMutationOnly() {
      const observer = observers[observers.length - 1];
      assert(observer, "no MutationObserver exists to deliver a record");
      observer.callback([]);
    },
    advance(ms) {
      clock.now += ms;
    },
    setAdBlocking(value) {
      storage.adBlocking = value;
      storageListeners.forEach((listener) => listener(
        { adBlocking: { oldValue: !value, newValue: value } },
        "local"
      ));
    },
    rules() {
      const style = document.getElementById(STYLE_ID);
      assert(style, "no injected style element");
      const rules = String(style.textContent).split("\n").map((line) => line.trim())
        .filter(Boolean).map((line) => {
          const match = /^(.+?)\s*\{\s*display:\s*none\s*!important;\s*\}$/.exec(line);
          assert(match, "unexpected stylesheet line " + JSON.stringify(line));
          return match[1].trim();
        });
      return rules;
    }
  };
  return env;
}

function near(actual, expected) {
  return Math.abs(actual - expected) < 1e-6;
}

function insideRanges(spec, value) {
  return spec.some((range) => value >= range[0] && value <= range[1]);
}

function readHideSelectors(source) {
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

// ------------------------------------------------------------------ checks

async function main() {
  console.log("qa mid-roll harness, script under test: " + path.relative(ROOT, SOURCE));
  console.log("seek end margin expected: " + SEEK_END_MARGIN +
    "s, cooldown " + SEEK_COOLDOWN_MS + "ms, attempt cap " + MAX_SEEK_ATTEMPTS +
    ", debounce " + DEBOUNCE_MS + "ms");

  // ---------------------------------------------------------------- I1
  await check("I1", "a reachable ad end is seeked exactly once to duration - 0.1, inside seekable", async () => {
    const spec = { duration: 30, currentTime: 5, seekable: [[0, 30]] };
    const env = bootEnv({ video: spec });
    await settle();
    const writes = env.video.seekWrites;
    assert(writes.length === 1, "seek writes at boot = " + JSON.stringify(writes));
    assert(near(writes[0], spec.duration - SEEK_END_MARGIN),
      "seek target " + writes[0] + " != " + (spec.duration - SEEK_END_MARGIN));
    assert(insideRanges(spec.seekable, writes[0]),
      "seek target " + writes[0] + " is outside seekable " + JSON.stringify(spec.seekable));
    env.advance(5000);
    env.pass();
    assert(env.video.seekWrites.length === 1,
      "a second pass re-seeked the ad: " + JSON.stringify(env.video.seekWrites));
    console.log("INFO I1 seekWrites=" + JSON.stringify(writes) +
      " currentTime=" + env.video.currentTime);
  });

  // ---------------------------------------------------------------- I2
  await check("I2", "an ad end outside every seekable range is never seeked (mid-roll case)", async () => {
    const spec = { duration: 312, currentTime: 95, seekable: [[0, 120]] };
    const env = bootEnv({ video: spec });
    await settle();
    assert(env.video.seekWrites.length === 0,
      "unreachable ad end was seeked: " + JSON.stringify(env.video.seekWrites));
    for (let index = 0; index < 4; index += 1) {
      env.advance(1000);
      env.pass();
    }
    assert(env.video.seekWrites.length === 0,
      "unreachable ad end was retried: " + JSON.stringify(env.video.seekWrites));
    assert(env.video.currentTime === 95, "playhead moved to " + env.video.currentTime);
    console.log("INFO I2 duration=312 seekable=[0,120] playhead=95 -> seekWrites=" +
      JSON.stringify(env.video.seekWrites));
  });

  // ---------------------------------------------------------------- I3
  await check("I3", "a seekable window that starts after the playhead is still honoured", async () => {
    const spec = { duration: 90, currentTime: 70, seekable: [[70, 90]] };
    const env = bootEnv({ video: spec });
    await settle();
    const writes = env.video.seekWrites;
    assert(writes.length === 1, "seek writes = " + JSON.stringify(writes));
    assert(near(writes[0], 89.9), "seek target " + writes[0] + " != 89.9");
    assert(insideRanges(spec.seekable, writes[0]),
      "seek target " + writes[0] + " is outside seekable " + JSON.stringify(spec.seekable));
  });

  // ---------------------------------------------------------------- I4
  await check("I4", "boundary: range end below the target -> no seek; end at the target -> seek", async () => {
    const below = { duration: 90, currentTime: 70, seekable: [[70, 89.85]] };
    const envBelow = bootEnv({ video: below });
    await settle();
    assert(envBelow.video.seekWrites.length === 0,
      "target 89.9 was seeked although the range ends at 89.85: " +
      JSON.stringify(envBelow.video.seekWrites));

    const exact = { duration: 90, currentTime: 70, seekable: [[70, 89.9]] };
    const envExact = bootEnv({ video: exact });
    await settle();
    assert(envExact.video.seekWrites.length === 1,
      "target 89.9 at the inclusive end of [70, 89.9] was not seeked");
    assert(near(envExact.video.seekWrites[0], 89.9),
      "seek target " + envExact.video.seekWrites[0] + " != 89.9");
    console.log("INFO I4 end=89.85 writes=" + JSON.stringify(envBelow.video.seekWrites) +
      " end=89.9 writes=" + JSON.stringify(envExact.video.seekWrites));
  });

  // ---------------------------------------------------------------- I5
  await check("I5", "no seek while unreachable, playhead untouched, seek once the range grows", async () => {
    const env = bootEnv({ video: { duration: 312, currentTime: 95, seekable: [[0, 120]] } });
    await settle();
    for (let index = 0; index < 6; index += 1) {
      env.advance(1000);
      env.pass();
    }
    assert(env.video.seekWrites.length === 0,
      "unreachable end was seeked across 6 passes: " + JSON.stringify(env.video.seekWrites));
    assert(env.video.currentTime === 95, "playhead moved to " + env.video.currentTime);
    env.video.setSeekable([[0, 312]]);
    env.advance(1000);
    env.pass();
    assert(env.video.seekWrites.length === 1,
      "a range that grew to cover the ad end was not used: " +
      JSON.stringify(env.video.seekWrites));
    assert(near(env.video.seekWrites[0], 311.9),
      "recovered seek target " + env.video.seekWrites[0] + " != 311.9");
    console.log("INFO I5 after widening seekWrites=" + JSON.stringify(env.video.seekWrites));
  });

  // ---------------------------------------------------------------- I6
  await check("I6", "a failing seek is not re-issued inside the 1000 ms cooldown", async () => {
    const env = bootEnv({ video: { duration: 30, currentTime: 5, seekable: [[0, 30]], mode: "throw" } });
    await settle();
    assert(env.video.seekWrites.length === 1,
      "boot attempt count = " + env.video.seekWrites.length);
    env.advance(50);
    env.pass();
    assert(env.video.seekWrites.length === 1,
      "pass at +50ms re-seeked: " + env.video.seekWrites.length + " writes");
    env.advance(900);
    env.pass();
    assert(env.video.seekWrites.length === 1,
      "pass at +950ms re-seeked: " + env.video.seekWrites.length + " writes");
    env.advance(49);
    env.pass();
    assert(env.video.seekWrites.length === 1,
      "pass at +999ms re-seeked: " + env.video.seekWrites.length + " writes");
    env.advance(1);
    env.pass();
    assert(env.video.seekWrites.length === 2,
      "pass at +1000ms did not retry (cooldown should have elapsed): " +
      env.video.seekWrites.length + " writes");
    env.advance(60000);
    env.pass();
    env.pass();
    assert(env.video.seekWrites.length === MAX_SEEK_ATTEMPTS,
      "attempts were not capped at " + MAX_SEEK_ATTEMPTS + ": " + env.video.seekWrites.length);
    console.log("INFO I6 failing-seek writes=" + JSON.stringify(env.video.seekWrites));
  });

  // ---------------------------------------------------------------- I7
  await check("I7", "a stalled seek stops seeking after " + MAX_SEEK_ATTEMPTS + " attempts", async () => {
    const env = bootEnv({ video: { duration: 30, currentTime: 5, seekable: [[0, 30]], mode: "stall" } });
    await settle();
    assert(env.video.seekWrites.length === 1,
      "boot attempt count = " + env.video.seekWrites.length);
    for (let index = 0; index < 12; index += 1) {
      env.advance(2000);
      env.pass();
    }
    assert(env.video.seekWrites.length === MAX_SEEK_ATTEMPTS,
      "12 later passes produced " + env.video.seekWrites.length + " seeks, expected exactly " +
      MAX_SEEK_ATTEMPTS);
    const settled = env.video.seekWrites.length;
    for (let index = 0; index < 5; index += 1) {
      env.advance(10000);
      env.pass();
    }
    assert(env.video.seekWrites.length === settled,
      "an abandoned seek was re-issued: " + env.video.seekWrites.length + " writes");
    assert(env.video.currentTime === 5,
      "playhead is " + env.video.currentTime + " in a stalled seek fixture");
    console.log("INFO I7 stalled-seek writes=" + JSON.stringify(env.video.seekWrites) +
      " playCalls=" + env.video.playCalls);
  });

  // ---------------------------------------------------------------- I8
  await check("I8", "an abandoned seek calls video.play() exactly once", async () => {
    const env = bootEnv({ video: { duration: 30, currentTime: 5, seekable: [[0, 30]], mode: "stall" } });
    await settle();
    for (let index = 0; index < 12; index += 1) {
      env.advance(2000);
      env.pass();
    }
    assert(env.video.playCalls === 1,
      "video.play() calls = " + env.video.playCalls + ", expected 1 after the seek was abandoned" +
      " (no play() recovery exists in the script under test)");
    for (let index = 0; index < 3; index += 1) {
      env.advance(10000);
      env.pass();
    }
    assert(env.video.playCalls === 1,
      "video.play() was called " + env.video.playCalls + " times, expected exactly 1");
    console.log("INFO I8 playCalls=" + env.video.playCalls);
  });

  // ---------------------------------------------------------------- I9
  await check("I9", "skip-button clicks still happen on later passes and the button stays visible", async () => {
    const env = bootEnv({ video: { duration: 30, currentTime: 5, seekable: [[0, 30]], mode: "stall" } });
    await settle();
    assert(env.clickCount() === 1, "boot click count = " + env.clickCount());
    env.pass();
    assert(env.clickCount() === 1,
      "a click inside the 1000ms click cooldown was re-issued: " + env.clickCount());
    env.advance(1000);
    env.pass();
    assert(env.clickCount() === 2, "no skip click on the pass after the cooldown: " + env.clickCount());
    env.advance(1000);
    env.pass();
    assert(env.clickCount() === 3, "skip clicks stopped on later passes: " + env.clickCount());
    // A click the user cannot see or reach is not a working skip button: the
    // pre-fix script hid `.ytp-ad-module`, the container the button lives in.
    const hiddenBy = hiddenByRule(env.skipButton, env.rules());
    assert(hiddenBy === null,
      "the skip button that was clicked is hidden by rule " + hiddenBy);
    console.log("INFO I9 click count after 3 spaced passes=" + env.clickCount() +
      " skipButton_hidden_by=" + JSON.stringify(hiddenBy));
  });

  // ---------------------------------------------------------------- I10
  await check("I10", "ad UI visible: .ytp-ad-module/badge/countdown/skip button not hidden, #player-ads and .ytp-ad-overlay-container still hidden", async () => {
    const env = bootEnv({ video: { duration: 30, currentTime: 5, seekable: [[0, 30]] } });
    await settle();
    const rules = env.rules();
    const hideSelectors = readHideSelectors(readSource(SOURCE));
    assert(hideSelectors.indexOf(".ytp-ad-module") === -1,
      ".ytp-ad-module is still in HIDE_SELECTORS");
    assert(rules.indexOf(".ytp-ad-module") === -1,
      "the injected stylesheet still carries a .ytp-ad-module rule");
    [["div.ytp-ad-module", env.adModule], ["div.ytp-ad-badge", env.badge],
      ["div.ytp-ad-duration-remaining", env.countdown],
      ["button.ytp-ad-skip-button", env.skipButton]].forEach((pair) => {
      const matched = selfRule(pair[1], rules);
      assert(matched === null, pair[0] + " is matched by rule " + matched);
      assert(hiddenByRule(pair[1], rules) === null,
        pair[0] + " is hidden through an ancestor by " + hiddenByRule(pair[1], rules));
    });
    assert(hiddenByRule(env.playerAds, rules) === "#player-ads",
      "#player-ads is not hidden by its own rule (hidden_by=" +
      JSON.stringify(hiddenByRule(env.playerAds, rules)) + ")");
    assert(hiddenByRule(env.overlay, rules) === ".ytp-ad-overlay-container",
      ".ytp-ad-overlay-container is not hidden by its own rule (hidden_by=" +
      JSON.stringify(hiddenByRule(env.overlay, rules)) + ")");
    console.log("INFO I10 rules=" + rules.length +
      " module_hidden_by=" + JSON.stringify(hiddenByRule(env.adModule, rules)) +
      " playerAds_hidden_by=" + JSON.stringify(hiddenByRule(env.playerAds, rules)) +
      " overlay_hidden_by=" + JSON.stringify(hiddenByRule(env.overlay, rules)));
  });

  // ---------------------------------------------------------------- I11
  // Updated 2026-11-30 (QA Addendum 4). The 0.1.2 invariant was "only
  // .ytp-ad-module was removed". The AdGuard-derived batch (G5) then added the
  // four merch/shopping/product overlay selectors, so the invariant is now:
  // .ytp-ad-module removed, exactly those four added, nothing else changed.
  const G5_ADDED = [
    "#related ytd-merch-shelf-renderer",
    "#shopping-timely-shelf",
    "yt-overlay-product-sticker",
    ".ytp-suggested-action-badge"
  ];
  await check("I11", "HIDE_SELECTORS = pre-fix minus .ytp-ad-module plus exactly the four G5 overlays", async () => {
    assert(fs.existsSync(BASELINE),
      "baseline copy " + path.relative(ROOT, BASELINE) + " is missing");
    const before = readHideSelectors(readSource(BASELINE));
    const now = readHideSelectors(readSource(SOURCE));
    assert(before.indexOf(".ytp-ad-module") !== -1,
      "baseline is not the pre-fix script: .ytp-ad-module is not in its HIDE_SELECTORS");
    const removed = before.filter((selector) => now.indexOf(selector) === -1);
    const added = now.filter((selector) => before.indexOf(selector) === -1);
    assert(removed.length === 1 && removed[0] === ".ytp-ad-module",
      "removed entries = " + JSON.stringify(removed));
    assert(added.length === G5_ADDED.length &&
      G5_ADDED.every((selector) => added.indexOf(selector) !== -1),
      "added entries = " + JSON.stringify(added));
    assert(now.length === before.length - 1 + G5_ADDED.length,
      "HIDE_SELECTORS count " + now.length + " != " + (before.length - 1 + G5_ADDED.length));
    console.log("INFO I11 HIDE_SELECTORS " + before.length + " -> " + now.length +
      " removed=" + JSON.stringify(removed) + " added=" + JSON.stringify(added));
  });

  // ---------------------------------------------------------------- I12
  await check("I12", "adBlocking=false at boot: no style, observer, listener or timer, and no seek/click", async () => {
    const env = bootEnv({ adBlocking: false, video: { duration: 30, currentTime: 5, seekable: [[0, 30]] } });
    await settle();
    assert(env.styleEl() === null, "a style element was injected");
    assert(env.head.children.length === 0, "something was appended to <head>");
    assert(env.observers.length === 0, "a MutationObserver was created");
    assert(env.documentListeners.size === 0, "document navigation listeners were attached");
    assert(env.windowListeners.size === 0, "window navigation listeners were attached");
    assert(env.timers.length === 0, "a timer was scheduled");
    assert(env.storageListeners.length === 1,
      "expected exactly one passive storage listener, got " + env.storageListeners.length);
    assert(env.video.seekWrites.length === 0,
      "a seek ran while ad blocking was off: " + JSON.stringify(env.video.seekWrites));
    assert(env.clickCount() === 0, "a skip click ran while ad blocking was off");
    console.log("INFO I12 off-boot: style=null observers=0 timers=0 docListeners=0 windowListeners=0" +
      " storageListeners=" + env.storageListeners.length +
      " seekWrites=" + JSON.stringify(env.video.seekWrites) + " clicks=0");
  });

  // ---------------------------------------------------------------- I13
  await check("I13", "toggle-off mid-ad disconnects, clears the debounce and stops seeking and clicking", async () => {
    const env = bootEnv({ video: { duration: 30, currentTime: 5, seekable: [[0, 30]], mode: "stall" } });
    await settle();
    assert(env.video.seekWrites.length === 1, "precondition: boot attempt count = " +
      env.video.seekWrites.length);
    assert(env.clickCount() === 1, "precondition: boot click count = " + env.clickCount());
    env.deliverMutationOnly();
    const pending = env.pendingTimer();
    assert(pending, "precondition: the mutation did not schedule a debounce timer");
    assert(pending.delay === DEBOUNCE_MS, "debounce delay = " + pending.delay);
    const observer = env.observer();
    assert(observer.connected, "precondition: observer is not connected");

    env.advance(1000);
    env.setAdBlocking(false);
    assert(pending.cleared, "the pending debounce timer was not cleared");
    assert(env.styleEl() === null, "the injected style was not removed");
    assert(observer.connected === false, "the observer is still connected");
    assert(env.documentListeners.size === 0, "document navigation listeners survived toggle-off");
    assert(env.windowListeners.size === 0, "window navigation listeners survived toggle-off");

    const writesAtStop = env.video.seekWrites.length;
    const clicksAtStop = env.clickCount();
    pending.fn();
    observer.callback([]);
    env.advance(5000);
    assert(env.video.seekWrites.length === writesAtStop,
      "a seek ran after toggle-off: " + JSON.stringify(env.video.seekWrites));
    assert(env.clickCount() === clicksAtStop, "a skip click ran after toggle-off");
    console.log("INFO I13 toggle-off: writes=" + JSON.stringify(env.video.seekWrites) +
      " clicks=" + env.clickCount() + " style=null observerConnected=" + observer.connected);
  });

  // ---------------------------------------------------------------- I14
  await check("I14", "toggle-on restores the style, the observer and the navigation listeners", async () => {
    const env = bootEnv({ video: { duration: 30, currentTime: 5, seekable: [[0, 30]], mode: "stall" } });
    await settle();
    env.setAdBlocking(false);
    assert(env.styleEl() === null, "precondition: toggle-off did not remove the style");
    env.setAdBlocking(true);
    await settle();
    assert(env.styleEl() !== null, "the style was not re-injected");
    // STYLE_SELECTORS = HIDE_SELECTORS + the tile-marker class, so the
    // stylesheet carries one rule per ad selector plus exactly one marker rule.
    const expectedRules = readHideSelectors(readSource(SOURCE)).length + 1;
    assert(env.rules().length === expectedRules,
      "styles incomplete after re-enable: " + env.rules().length + " rules, expected " + expectedRules);
    assert(env.documentListeners.has("yt-navigate-finish"), "yt-navigate-finish listener not re-attached");
    assert(env.windowListeners.has("popstate"), "popstate listener not re-attached");
    const observer = env.observer();
    assert(observer && observer.connected, "the observer was not reconnected");
    console.log("INFO I14 toggle-on: rules=" + env.rules().length +
      " observers=" + env.observers.length +
      " docListeners=" + env.documentListeners.size +
      " windowListeners=" + env.windowListeners.size);
  });

  // ---------------------------------------------------------------- I15
  await check("I15", "source hygiene: one 250ms debounce; no polling, console, network or eval", async () => {
    const source = readSource(SOURCE);
    const setTimeoutCount = (source.match(/\bsetTimeout\s*\(/g) || []).length;
    assert(setTimeoutCount === 1, "setTimeout call count = " + setTimeoutCount);
    assert(/\bDEBOUNCE_MS\s*=\s*250\b/.test(source), "DEBOUNCE_MS is not 250");
    assert(!/\bsetInterval\s*\(/.test(source), "setInterval is used");
    assert(!/\brequestAnimationFrame\s*\(/.test(source), "requestAnimationFrame is used");
    assert(!/\bconsole\s*\./.test(source), "console output is present");
    assert(!/\bfetch\s*\(/.test(source), "fetch is used");
    assert(!/\bXMLHttpRequest\b/.test(source), "XMLHttpRequest is used");
    assert(!/\beval\s*\(/.test(source), "eval is used");
    assert(!/new\s+Function\s*\(/.test(source), "new Function is used");
    assert(!/https?:\/\//.test(source), "a URL literal is present in the content script");
    console.log("INFO I15 setTimeout=" + setTimeoutCount + " delay=250 setInterval=0 raf=0" +
      " console=0 fetch=0 XMLHttpRequest=0 eval=0 newFunction=0 urlLiterals=0");
  });

  // -------------------------------------------------------------- summary
  console.log("");
  console.log("id   status  check");
  rows.forEach((row) => {
    console.log(row.id.padEnd(4) + " " + row.status.padEnd(6) + "  " + row.name);
  });
  console.log("");
  if (failures.length) {
    console.log(failures.length + " check(s) failed");
    failures.forEach((line) => console.log("  - " + line));
    process.exit(1);
  }
  console.log(rows.length + " check(s) passed");
  process.exit(0);
}

main().catch((error) => {
  console.log("HARNESS ERROR " + (error && error.stack ? error.stack : error));
  process.exit(2);
});
