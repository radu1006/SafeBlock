"use strict";

// SafeBlock - YouTube ad handling content script.
//
// Injected on YouTube pages only, and only while `adBlocking` is enabled in the
// shared settings. It dismisses skippable ads, fast-forwards in-stream ad
// videos where that is safe, and hides ad slots, overlays and the one grid cell
// that wraps an in-feed ad so no empty tile is left behind.
//
// Hiding is cell-only. The wrapper pass stops at a single cell
// (ytd-rich-item-renderer, or ytm-rich-item-renderer on m.youtube.com) and at a
// Shorts reel cell; a multi-item container (a
// search-result list, a feed section) is never collapsed, because doing that
// took the first-party results that shared it with the ad (N8/DEF-4). The ad
// renderer's own rule hides the ad inside such a container instead.
//
// The player passes are gated per surface, matching what the ad-filter lists
// themselves refuse to touch: nothing is seeked on /tv, tv.youtube.com, /embed/
// or /shorts/, and nothing is marked on /tv, tv.youtube.com or /embed/. The
// skip click and the stylesheet stay on every surface.
//
// The script is self-terminating: when `adBlocking` is switched off it clears
// its pending timer, disconnects its MutationObserver, removes its injected
// style, strips its tile markers and detaches its navigation listeners, so an
// idle page costs nothing.
// One passive storage listener stays registered so the script can start again
// if the user re-enables ad blocking.
//
// There is no polling. Work is driven by a single debounced MutationObserver
// and by YouTube's own `yt-navigate-finish` SPA event.

(function () {
  const SKIP_SELECTORS = [
    ".ytp-ad-skip-button",
    ".ytp-ad-skip-button-modern",
    ".ytp-skip-ad-button"
  ];
  const OVERLAY_CLOSE_SELECTORS = [".ytp-ad-overlay-close-button"];
  const AD_VIDEO_SELECTOR = ".ad-interrupting video, video.ad-showing";
  const HIDE_SELECTORS = [
    // Player-area ads. `.ytp-ad-module` is deliberately not listed: it holds
    // the ad badge, countdown and skip button, which must stay usable so the
    // user can leave an ad that cannot be fast-forwarded safely.
    "#player-ads",
    ".ytp-ad-overlay-container",
    "ytd-display-ad-renderer",
    // In-feed, promoted, shelf and masthead ads. These are first-party DOM, so
    // they can only be hidden here and not through the network rulesets.
    "ytd-ad-slot-renderer",
    "ytd-in-feed-ad-layout-renderer",
    "ytd-promoted-sparkles-web-renderer",
    "ytd-promoted-video-renderer",
    // Watch-page sidebar, search-result text ads and search promoted-video
    // ("pyv") units. These are ad renderers, not first-party content.
    "ytd-compact-promoted-video-renderer",
    "ytd-promoted-sparkles-text-search-renderer",
    "ytd-search-pyv-renderer",
    "ytd-companion-slot-renderer",
    "ytd-banner-promo-renderer",
    "ytd-statement-banner-renderer",
    "ytd-brand-video-shelf-renderer",
    "#masthead-ad",
    // Merch, shopping and product overlays. The merch shelf rule is scoped to
    // the related rail on purpose: a merch shelf under the video metadata is
    // first-party content the user asked for, so it stays. `.ytp-ad-module` is
    // still not listed above; only this separate promo badge is.
    "#related ytd-merch-shelf-renderer",
    "#shopping-timely-shelf",
    "yt-overlay-product-sticker",
    ".ytp-suggested-action-badge"
  ];
  // The wrapper a feed ad sits inside. ytd-rich-item-renderer is a single grid
  // cell; collapsing it removes the ad and leaves no blank tile behind. The
  // removed ytd-rich-grid-media is first-party card markup: it sits *inside* a
  // cell, so stopping there left the outer cell visible. See hideAdTiles().
  //
  // Multi-item containers are deliberately absent. ytd-rich-section-renderer
  // and ytd-item-section-renderer hold many items, so marking one hides every
  // result in it - a search section holding an ad plus a channel result
  // disappeared (N8/DEF-4). The ad renderer's own rule hides the ad there.
  const TILE_WRAPPER_TAGS = ["ytd-rich-item-renderer"];
  // Mobile YouTube (m.youtube.com) uses the Lit web-component tags instead of
  // the desktop ytd-* ones. These are AdGuard Base filter's mobile element
  // hiding rules (2.5.11.62 lines 152586, 152589, 152590). They contain a child
  // combinator and an attribute test, so they are injected and evaluated only
  // on m.youtube.com; desktop pages keep the simple selector set used by the
  // existing probes.
  const MOBILE_HOST = "m.youtube.com";
  const MOBILE_HIDE_SELECTORS = [
    "lazy-list > ad-slot-renderer",
    "ytm-companion-slot[data-content-type] > ytm-companion-ad-renderer",
    "ytm-rich-item-renderer > ad-slot-renderer"
  ];
  const MOBILE_TILE_WRAPPER_TAGS = ["ytm-rich-item-renderer"];
  const TILE_MARKER_CLASS = "safeblock-hidden-tile";
  const TILE_MARKER_SELECTOR = "." + TILE_MARKER_CLASS;
  // Shorts needs its own walk: the pager holds no ytd-rich-item-renderer. The
  // ad slot sits inside the reel renderer, and the cell that has to collapse is
  // the `.ytd-shorts` wrapper, falling back to the reel itself.
  const SHORTS_ANCHOR_SELECTOR = "ytd-reel-video-renderer ytd-ad-slot-renderer";
  const SHORTS_CELL_CLASS = "ytd-shorts";
  const SHORTS_CELL_TAG = "ytd-shorts";
  const SHORTS_REEL_TAG = "ytd-reel-video-renderer";
  // Every element-name entry of HIDE_SELECTORS is an ad renderer and therefore
  // a valid anchor for the wrapper pass; the id/class entries (#player-ads,
  // #masthead-ad, ...) cover player and masthead units that never sit inside a
  // feed cell. The shopping sticker is the exception: it can appear inside a
  // first-party cell, and marking that cell would hide the video with it.
  const TILE_ANCHOR_EXCLUDE = ["yt-overlay-product-sticker"];
  const TILE_ANCHOR_SELECTORS = HIDE_SELECTORS.filter(function (selector) {
    return selector.charAt(0) !== "." && selector.charAt(0) !== "#" &&
      TILE_ANCHOR_EXCLUDE.indexOf(selector) === -1;
  });
  const MAX_WRAPPER_DEPTH = 16;
  const STYLE_SELECTORS = HIDE_SELECTORS.concat([TILE_MARKER_SELECTOR]);
  const STYLE_ID = "safeblock-youtube-ads";
  // The page-world pruner (content/page-world.js) cannot read browser.storage,
  // so the setting is published on <html> as a page-readable flag. That file
  // reads only an explicit "off" as off; a missing flag counts as enabled.
  const AD_BLOCKING_ATTR = "data-safeblock-adblocking";
  // Surface gating. manifest.json matches every youtube.com page, so the path
  // decides which player passes may run at all.
  const SURFACE_DEFAULT = "default";
  const SURFACE_TV = "tv";
  const SURFACE_EMBED = "embed";
  const SURFACE_SHORTS = "shorts";
  const TV_HOST = "tv.youtube.com";
  const TV_PATH = "/tv";
  const EMBED_PATH = "/embed/";
  const SHORTS_PATH = "/shorts";
  const DEBOUNCE_MS = 250;
  const CLICK_COOLDOWN_MS = 1000;
  // A mid-roll ad can report the stitched-stream length as `duration` while the
  // ad's real end is still in unfetched data. A seek is therefore only issued
  // when its target is inside `video.seekable`, spaced by a cooldown, and
  // capped per ad so a bad seek cannot repeat on every 250 ms pass.
  const SEEK_END_MARGIN = 0.1;
  const SEEK_NEAR_END_MARGIN = 0.5;
  const SEEK_COOLDOWN_MS = 1000;
  const MAX_SEEK_ATTEMPTS = 2;

  let running = false;
  let observer = null;
  let observedTarget = null;
  let debounceTimer = null;
  const clickedAt = typeof WeakMap === "function" ? new WeakMap() : null;
  const seekState = typeof WeakMap === "function" ? new WeakMap() : null;

  // Run `fn` for every node matching `selector`, swallowing selector errors.
  function each(selector, fn) {
    if (!document || typeof document.querySelectorAll !== "function") {
      return;
    }
    let nodes = null;
    try {
      nodes = document.querySelectorAll(selector);
    } catch (error) {
      return;
    }
    if (!nodes) {
      return;
    }
    for (let index = 0; index < nodes.length; index += 1) {
      if (nodes[index]) {
        fn(nodes[index]);
      }
    }
  }

  // Rate-limit clicks per node: YouTube can render a skip button before it
  // becomes actionable, so a click must be retried, but never in a tight loop.
  function clickOnce(element) {
    if (!element || typeof element.click !== "function") {
      return;
    }
    const now = Date.now();
    if (clickedAt) {
      const last = clickedAt.get(element);
      if (typeof last === "number" && now - last < CLICK_COOLDOWN_MS) {
        return;
      }
      clickedAt.set(element, now);
    }
    try {
      element.click();
    } catch (error) {
      // Ignore a detached or otherwise unclickable button.
    }
  }

  function dismissAds() {
    SKIP_SELECTORS.forEach(function (selector) {
      each(selector, clickOnce);
    });
    OVERLAY_CLOSE_SELECTORS.forEach(function (selector) {
      each(selector, clickOnce);
    });
  }

  // True only when `target` (seconds) is inside one of the video's seekable
  // ranges. On a mid-roll ad `duration` can be the whole stitched stream while
  // only the buffered part is seekable; jumping past it froze the player on a
  // black frame, so an unreachable target is not seeked at all.
  function isSeekTargetAvailable(video, target) {
    const ranges = video.seekable;
    if (!ranges || typeof ranges.length !== "number") {
      return false;
    }
    for (let index = 0; index < ranges.length; index += 1) {
      let start = null;
      let end = null;
      try {
        start = ranges.start(index);
        end = ranges.end(index);
      } catch (error) {
        continue;
      }
      if (typeof start !== "number" || typeof end !== "number" ||
          !isFinite(start) || !isFinite(end)) {
        continue;
      }
      if (target >= start && target <= end) {
        return true;
      }
    }
    return false;
  }

  // Per-video attempt bookkeeping. A duration change means a new ad or video,
  // which resets the cap; the WeakMap keeps a detached player collectable.
  function seekStateFor(video, duration) {
    if (!seekState) {
      return null;
    }
    let state = seekState.get(video);
    if (!state || state.duration !== duration) {
      state = {
        duration: duration,
        attempts: 0,
        attemptedAt: 0,
        exhausted: false,
        recovered: false
      };
      seekState.set(video, state);
    }
    return state;
  }

  // An abandoned seek can leave the player paused: the write was rejected or it
  // stalled short of the ad's end, so nothing else kicks playback off again.
  // The player is nudged once per ad, and a rejected autoplay promise is
  // swallowed so a browser that refuses it does not raise an unhandled
  // rejection. Retrying is pointless; the ad's own controls stay usable.
  function resumePlayback(video, state) {
    if (!state || state.recovered) {
      return;
    }
    state.recovered = true;
    if (typeof video.play !== "function") {
      return;
    }
    try {
      const pending = video.play();
      if (pending && typeof pending.catch === "function") {
        pending.catch(function () {});
      }
    } catch (error) {
      // Ignore a player that refuses to resume.
    }
  }

  // Seeking an ad to its end is only safe once a finite duration is known and
  // the end is actually seekable. Attempts are spaced out and capped per ad: a
  // seek that throws or does not take effect must not be re-issued on every
  // debounced pass, which is what left the player stuck on a black frame.
  function fastForwardAdVideos() {
    each(AD_VIDEO_SELECTOR, function (video) {
      if (!video || typeof video.currentTime !== "number") {
        return;
      }
      const duration = video.duration;
      if (typeof duration !== "number" || !isFinite(duration) || duration <= 0) {
        return;
      }
      if (video.currentTime >= duration - SEEK_NEAR_END_MARGIN) {
        return;
      }
      const target = Math.max(0, duration - SEEK_END_MARGIN);
      if (!isSeekTargetAvailable(video, target)) {
        return;
      }
      const state = seekStateFor(video, duration);
      if (state) {
        if (state.exhausted) {
          return;
        }
        const now = Date.now();
        if (state.attempts > 0 &&
            now - state.attemptedAt < SEEK_COOLDOWN_MS) {
          return;
        }
        if (state.attempts >= MAX_SEEK_ATTEMPTS) {
          state.exhausted = true;
          resumePlayback(video, state);
          return;
        }
        state.attempts += 1;
        state.attemptedAt = now;
      }
      try {
        video.currentTime = target;
      } catch (error) {
        // Ignore a video that is not seekable yet; the attempt is already
        // counted, so a throwing seek cannot retry on every pass.
        resumePlayback(video, state);
      }
    });
  }

  function injectStyle() {
    if (!document || typeof document.getElementById !== "function") {
      return;
    }
    if (document.getElementById(STYLE_ID)) {
      return;
    }
    const parent = document.head || document.documentElement;
    if (!parent || typeof document.createElement !== "function" ||
        typeof parent.appendChild !== "function") {
      return;
    }
    const style = document.createElement("style");
    style.id = STYLE_ID;
    const selectors = isMobileHost()
      ? HIDE_SELECTORS.concat(MOBILE_HIDE_SELECTORS, [TILE_MARKER_SELECTOR])
      : STYLE_SELECTORS;
    style.textContent = selectors.map(function (selector) {
      return selector + " { display: none !important; }";
    }).join("\n");
    parent.appendChild(style);
  }

  function removeStyle() {
    if (!document || typeof document.getElementById !== "function") {
      return;
    }
    const style = document.getElementById(STYLE_ID);
    if (style && typeof style.remove === "function") {
      style.remove();
    }
  }

  // --- Feed / Shorts cell wrappers -----------------------------------------
  //
  // Hiding an ad renderer inside `ytd-rich-item-renderer` removes the card but
  // leaves the wrapper (and its grid cell) in place, which shows up as a blank
  // tile. A CSS parent selector would be shorter, but the relational :has
  // pseudo-class only shipped in Firefox 121 while manifest.json allows gecko
  // strict_min_version 113.0, so such a rule would silently match nothing on
  // Firefox 113-120. Instead the pass walks up to the nearest cell and marks it
  // with a class hidden by the injected stylesheet. No inline element.style is
  // used, so stop() can restore the page completely.
  //
  // The walk is cell-only. A multi-item container is not a wrapper target, so a
  // search list or feed section that holds an ad next to first-party results is
  // never marked and its results stay visible (N8/DEF-4).

  function elementTag(element) {
    const name = element && (element.localName || element.tagName);
    return name ? String(name).toLowerCase() : "";
  }

  function hasClass(element, className) {
    if (!element || !element.classList ||
        typeof element.classList.contains !== "function") {
      return false;
    }
    try {
      return element.classList.contains(className);
    } catch (error) {
      return false;
    }
  }

  function hasTileMarker(element) {
    return hasClass(element, TILE_MARKER_CLASS);
  }

  function addTileMarker(element) {
    if (!element || !element.classList || hasTileMarker(element)) {
      return;
    }
    if (typeof element.classList.add !== "function") {
      return;
    }
    try {
      // The guard above skips the write for an already marked tile, so a pass
      // triggered by our own class mutation finds nothing to change and the
      // observer feedback loop dies out after the first marking.
      element.classList.add(TILE_MARKER_CLASS);
    } catch (error) {
      // Ignore a node whose class list cannot be written.
    }
  }

  function removeTileMarker(element) {
    if (!element || !element.classList ||
        typeof element.classList.remove !== "function") {
      return;
    }
    try {
      element.classList.remove(TILE_MARKER_CLASS);
    } catch (error) {
      // Ignore a node whose class list cannot be written.
    }
  }

  function isTileWrapper(element) {
    const tag = elementTag(element);
    if (!tag) {
      return false;
    }
    for (let index = 0; index < TILE_WRAPPER_TAGS.length; index += 1) {
      if (tag === TILE_WRAPPER_TAGS[index]) {
        return true;
      }
    }
    if (isMobileHost()) {
      for (let index = 0; index < MOBILE_TILE_WRAPPER_TAGS.length; index += 1) {
        if (tag === MOBILE_TILE_WRAPPER_TAGS[index]) {
          return true;
        }
      }
    }
    return false;
  }

  // Walk up from the ad renderer to the nearest feed cell wrapper. The depth cap
  // keeps the pass cheap on deep pages and bounds the work per ad node.
  function nearestTileWrapper(node) {
    let current = node ? node.parentNode : null;
    let depth = 0;
    while (current && depth < MAX_WRAPPER_DEPTH) {
      if (isTileWrapper(current)) {
        return current;
      }
      current = current.parentNode;
      depth += 1;
    }
    return null;
  }

  // A Shorts reel holds its own ad slot, and the cell that must collapse is the
  // `.ytd-shorts` wrapper; a build without that wrapper leaves the reel as the
  // cell. Same depth cap and marker scheme as the feed cells.
  function nearestShortsCell(node) {
    let current = node ? node.parentNode : null;
    let depth = 0;
    let reel = null;
    while (current && depth < MAX_WRAPPER_DEPTH) {
      const tag = elementTag(current);
      if (tag === SHORTS_CELL_TAG || hasClass(current, SHORTS_CELL_CLASS)) {
        return current;
      }
      if (!reel && tag === SHORTS_REEL_TAG) {
        reel = current;
      }
      current = current.parentNode;
      depth += 1;
    }
    return reel;
  }

  function containsAdRenderer(tile) {
    if (!tile || typeof tile.querySelector !== "function") {
      return true;
    }
    try {
      return !!tile.querySelector(activeTileAnchorSelectors().join(", "));
    } catch (error) {
      return true;
    }
  }

  // A marked cell may be hidden while it holds an ad renderer. Only single
  // cells and Shorts reel cells are ever marked (see TILE_WRAPPER_TAGS and
  // nearestShortsCell), so this cannot collapse a multi-item container.
  function shouldHideTile(tile) {
    return containsAdRenderer(tile);
  }

  // Idempotent: marking an already marked tile performs no DOM write. The prune
  // step drops a stale marker when YouTube recycles a cell for a normal video or
  // swaps an ad reel for an organic one, so a reused cell cannot stay hidden.
  function hideAdTiles() {
    activeTileAnchorSelectors().forEach(function (selector) {
      each(selector, function (adNode) {
        const wrapper = nearestTileWrapper(adNode);
        if (wrapper && shouldHideTile(wrapper)) {
          addTileMarker(wrapper);
        }
      });
    });
    each(SHORTS_ANCHOR_SELECTOR, function (adNode) {
      const cell = nearestShortsCell(adNode);
      if (cell && shouldHideTile(cell)) {
        addTileMarker(cell);
      }
    });
    each(TILE_MARKER_SELECTOR, function (tile) {
      if (!shouldHideTile(tile)) {
        removeTileMarker(tile);
      }
    });
  }

  function stripTileMarkers() {
    each(TILE_MARKER_SELECTOR, removeTileMarker);
  }

  function observerTarget() {
    if (!document) {
      return null;
    }
    const player = typeof document.getElementById === "function"
      ? document.getElementById("movie_player")
      : null;
    return player || document.body || document.documentElement || null;
  }

  // Keep one observer attached, re-targeted when YouTube swaps the player.
  function attachObserver() {
    if (!running || typeof MutationObserver !== "function") {
      return;
    }
    const target = observerTarget();
    if (!target) {
      return;
    }
    if (observer && observedTarget === target) {
      return;
    }
    if (observer) {
      observer.disconnect();
    }
    try {
      observer = new MutationObserver(schedule);
      observer.observe(target, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class"]
      });
      observedTarget = target;
    } catch (error) {
      observer = null;
      observedTarget = null;
    }
  }

  // Coalesce bursts of mutations into at most one pass per DEBOUNCE_MS.
  function schedule() {
    if (!running || debounceTimer !== null) {
      return;
    }
    debounceTimer = setTimeout(function () {
      debounceTimer = null;
      runChecks();
    }, DEBOUNCE_MS);
  }

  // The manifest matches every youtube.com page, so the path decides which
  // player passes may run. Read defensively: the stub-DOM probes load this file
  // without a browser location.
  function currentLocation() {
    if (typeof location !== "undefined" && location) {
      return location;
    }
    if (document && document.location) {
      return document.location;
    }
    return null;
  }

  function currentHost() {
    const loc = currentLocation();
    return loc && typeof loc.hostname === "string" ? loc.hostname : "";
  }

  function isMobileHost() {
    return currentHost() === MOBILE_HOST;
  }

  // The mobile ad selectors use a child combinator and an attribute test, so
  // they are added to the anchor query only on m.youtube.com. Desktop probes
  // and desktop pages keep the simple TILE_ANCHOR_SELECTORS set.
  function activeTileAnchorSelectors() {
    if (isMobileHost()) {
      return TILE_ANCHOR_SELECTORS.concat(MOBILE_HIDE_SELECTORS);
    }
    return TILE_ANCHOR_SELECTORS;
  }

  function currentSurface() {
    const loc = currentLocation();
    if (!loc) {
      return SURFACE_DEFAULT;
    }
    const path = typeof loc.pathname === "string" ? loc.pathname : "";
    const host = typeof loc.hostname === "string" ? loc.hostname : "";
    if (host === TV_HOST) {
      return SURFACE_TV;
    }
    if (path.indexOf(EMBED_PATH) !== -1) {
      return SURFACE_EMBED;
    }
    if (path === TV_PATH || path.indexOf(TV_PATH + "/") === 0) {
      return SURFACE_TV;
    }
    if (path === SHORTS_PATH || path.indexOf(SHORTS_PATH + "/") === 0) {
      return SURFACE_SHORTS;
    }
    return SURFACE_DEFAULT;
  }

  function runChecks() {
    if (!running) {
      return;
    }
    // The skip click is safe everywhere: it only presses a button YouTube
    // already shows, and the stylesheet only matches the desktop DOM shapes.
    dismissAds();
    injectStyle();
    const surface = currentSurface();
    if (surface === SURFACE_TV || surface === SURFACE_EMBED) {
      // YouTube drives these players itself and a seek or a collapsed cell can
      // break its UI, so neither pass runs. Markers a previous page left behind
      // are cleared so an SPA navigation cannot keep a stale cell hidden.
      stripTileMarkers();
    } else {
      // Shorts keeps the cell hiding but not the seek: a write can advance the
      // pager past the wrong reel.
      if (surface !== SURFACE_SHORTS) {
        fastForwardAdVideos();
      }
      hideAdTiles();
    }
    attachObserver();
  }

  function onNavigate() {
    if (!running) {
      return;
    }
    injectStyle();
    attachObserver();
    schedule();
  }

  // Toggle the document-level navigation listeners alongside `running`.
  function watchNavigation(enable) {
    const method = enable ? "addEventListener" : "removeEventListener";
    if (document && typeof document[method] === "function") {
      document[method]("yt-navigate-finish", onNavigate);
    }
    if (typeof window !== "undefined" && window && typeof window[method] === "function") {
      window[method]("popstate", onNavigate);
    }
  }

  // Keep the page-readable adBlocking flag in sync. Best effort: if the page
  // refuses the attribute write, page-world keeps its enabled default.
  function publishAdBlocking(enabled) {
    try {
      if (!document || !document.documentElement ||
          typeof document.documentElement.setAttribute !== "function") {
        return;
      }
      document.documentElement.setAttribute(AD_BLOCKING_ATTR, enabled ? "on" : "off");
    } catch (error) {
      // The flag is advisory; page-world's absence default applies.
    }
  }

  function start() {
    if (running) {
      return;
    }
    running = true;
    publishAdBlocking(true);
    injectStyle();
    watchNavigation(true);
    attachObserver();
    runChecks();
  }

  function stop() {
    running = false;
    publishAdBlocking(false);
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    observedTarget = null;
    watchNavigation(false);
    // Strip markers only after the observer is disconnected, so removing class
    // attributes here cannot schedule another pass.
    stripTileMarkers();
    removeStyle();
  }

  function loadSettings() {
    if (typeof getSettings !== "function") {
      stop();
      return;
    }
    let pending = null;
    try {
      pending = getSettings();
    } catch (error) {
      stop();
      return;
    }
    if (!pending || typeof pending.then !== "function") {
      stop();
      return;
    }
    pending.then(function (settings) {
      if (settings && settings.adBlocking) {
        start();
      } else {
        stop();
      }
    }).catch(function () {
      stop();
    });
  }

  // React to the popup/options toggles without waiting for a page reload.
  function onStorageChanged(changes, area) {
    if (area && area !== "local") {
      return;
    }
    if (!changes || !Object.prototype.hasOwnProperty.call(changes, "adBlocking")) {
      return;
    }
    const next = changes.adBlocking ? changes.adBlocking.newValue : undefined;
    publishAdBlocking(next !== false);
    if (next === false) {
      stop();
    } else {
      loadSettings();
    }
  }

  function boot() {
    if (typeof document === "undefined" || !document) {
      return;
    }
    if (typeof getSettings !== "function") {
      return;
    }
    if (typeof browser !== "undefined" && browser && browser.storage &&
        browser.storage.onChanged &&
        typeof browser.storage.onChanged.addListener === "function") {
      browser.storage.onChanged.addListener(onStorageChanged);
    }
    loadSettings();
  }

  boot();
})();
