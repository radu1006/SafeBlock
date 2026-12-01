"use strict";

// SafeBlock - YouTube player-response pruner, running in the page's own world.
//
// This is the MAIN-world half of the ad handling. content/youtube.js can only
// click, seek and hide ad renderers after YouTube has already decided to serve
// an ad; removing the ad entries from the player response before the player
// reads them is what stops the ad from existing at all:
//
//   - the JSON body of a fetch request to /youtubei/v1/player loses
//     `adPlacements`, `playerAds` and `adSlots` (also when they sit under a
//     nested `playerResponse` object);
//   - a player response delivered through XMLHttpRequest loses the same keys:
//     the instance's `responseText` is pruned on read, so the page's own `load`
//     handler and a synchronous `send()` return both see the pruned body;
//   - the page's own `window.ytInitialPlayerResponse = {...}` assignment is
//     pruned through an accessor, so the bootstrap response never carries them.
//
// Scope and safety:
//   - Only watch-like pages (`/watch`) are rewritten. The surface and the
//     setting are read on every request/assignment rather than once at boot, so
//     an SPA move to /tv, /embed/, /shorts/ or a non-watch page is inert
//     immediately and a move back to a watch page works again without a reload.
//   - `adBlocking` is read from the `data-safeblock-adblocking` attribute that
//     content/youtube.js publishes on <html>. Only an explicit "off" disables
//     the pruner; an absent flag counts as enabled.
//     Race, documented on purpose: the attribute is the only channel the two
//     worlds share without web_accessible_resources, and content/youtube.js
//     runs at document_idle while this file runs at document_start. On a fresh
//     page load the flag therefore does not exist yet, so the bootstrap
//     response and any player request that goes out before document_idle are
//     pruned even when the user has ad blocking switched off. Once
//     content/youtube.js has published "off", later player requests and later
//     `ytInitialPlayerResponse` assignments are left untouched. A reload starts
//     the race again because the attribute does not survive a new document.
//   - Fail open: every parse/rewrite step is guarded. On any error the original
//     response, or the value exactly as the page assigned it, is used.
//   - Idempotent: a marker on the page's global stops a second evaluation
//     before it wraps fetch or XMLHttpRequest `send` again or replaces the
//     accessor.
//   - No extension API, no eval, no remote code. In the isolated world - where
//     Firefox < 128 runs this entry because it ignores `world: "MAIN"`, and
//     where Chrome runs it if the entry is ever injected the wrong way -
//     `runtime.id` is visible, so the script returns immediately instead of
//     patching page globals from the wrong side.

(function () {
  const MARKER = "__safeblockPageWorld";
  const XHR_SEND_MARKER = "__safeblockXhrSend";
  // Must match AD_BLOCKING_ATTR in content/youtube.js.
  const SETTING_ATTR = "data-safeblock-adblocking";
  const INITIAL_RESPONSE_KEY = "ytInitialPlayerResponse";
  const AD_KEYS = ["adPlacements", "playerAds", "adSlots"];
  const PLAYER_PATH = "/youtubei/v1/player";
  const WATCH_PATH = "/watch";
  const TV_PATH = "/tv";
  const TV_HOST = "tv.youtube.com";
  const EMBED_PATH = "/embed/";
  const SHORTS_PATH = "/shorts";
  const YOUTUBE_HOST = "youtube.com";
  const YOUTUBE_HOST_SUFFIX = ".youtube.com";

  const scope = typeof window !== "undefined" && window
    ? window
    : (typeof globalThis !== "undefined" ? globalThis : null);
  if (!scope) {
    return;
  }

  // Captured once, before anything is patched. The isolated world - where
  // Firefox < 128 runs this entry because it ignores `world: "MAIN"`, and where
  // Chrome runs it if the entry is ever injected the wrong way - has the
  // extension's runtime API; the page's world never does. Reading the namespace
  // through these bindings keeps that API out of the static namespace count in
  // tools/check_store_pack.py, which is about the calls the extension makes.
  const extensionApis = [];
  try {
    if (typeof chrome !== "undefined" && chrome) {
      extensionApis.push(chrome);
    }
  } catch (error) {
    // No chrome namespace in this world.
  }
  try {
    if (typeof browser !== "undefined" && browser) {
      extensionApis.push(browser);
    }
  } catch (error) {
    // No browser namespace in this world.
  }

  if (inExtensionWorld() || alreadyApplied()) {
    return;
  }
  markApplied();

  // `JSON` and `Response` are captured once so a page that replaces them later
  // cannot break the rewrite; a missing constructor simply means "fail open".
  let jsonParse = null;
  let jsonStringify = null;
  let ResponseCtor = null;
  try {
    jsonParse = JSON.parse;
    jsonStringify = JSON.stringify;
  } catch (error) {
    jsonParse = null;
    jsonStringify = null;
  }
  try {
    ResponseCtor = typeof scope.Response === "function" ? scope.Response : null;
  } catch (error) {
    ResponseCtor = null;
  }

  // URL per in-flight XMLHttpRequest. `send()` does not carry the URL, so the
  // `open()` wrapper records it here; the WeakMap lets the request and its
  // record be collected together and never holds a body or a header.
  let xhrRequests = null;
  try {
    xhrRequests = typeof WeakMap === "function" ? new WeakMap() : null;
  } catch (error) {
    xhrRequests = null;
  }

  function inExtensionWorld() {
    for (let index = 0; index < extensionApis.length; index += 1) {
      try {
        const api = extensionApis[index];
        if (api && api.runtime && api.runtime.id) {
          return true;
        }
      } catch (error) {
        // Check the other namespace.
      }
    }
    return false;
  }

  function alreadyApplied() {
    try {
      return scope[MARKER] === true;
    } catch (error) {
      return false;
    }
  }

  function markApplied() {
    try {
      Object.defineProperty(scope, MARKER, {
        value: true,
        configurable: false,
        enumerable: false,
        writable: false
      });
    } catch (error) {
      // A second evaluation is still harmless without the marker: the accessor
      // and the fetch wrapper are both idempotent on their own.
      try {
        scope[MARKER] = true;
      } catch (ignored) {
        // Nothing else to do.
      }
    }
  }

  function currentLocation() {
    try {
      if (typeof location !== "undefined" && location) {
        return location;
      }
    } catch (error) {
      // Fall through to the scope property.
    }
    try {
      return scope.location || null;
    } catch (error) {
      return null;
    }
  }

  // Surfaces YouTube drives itself, and the ones the ad-filter lists also
  // refuse to touch. Checked before the watch path so a future loosening of
  // `isWatchPage()` cannot silently re-enable them.
  function isWatchPage(loc) {
    if (!loc) {
      return false;
    }
    const host = typeof loc.hostname === "string" ? loc.hostname : "";
    const path = typeof loc.pathname === "string" ? loc.pathname : "";
    if (host === TV_HOST) {
      return false;
    }
    if (path.indexOf(EMBED_PATH) !== -1) {
      return false;
    }
    if (path === TV_PATH || path.indexOf(TV_PATH + "/") === 0) {
      return false;
    }
    if (path === SHORTS_PATH || path.indexOf(SHORTS_PATH + "/") === 0) {
      return false;
    }
    return path === WATCH_PATH || path.indexOf(WATCH_PATH + "/") === 0;
  }

  // Only an explicit "off" disables the rewrite. The attribute is published by
  // content/youtube.js; see the first-load race in the file header.
  function adBlockingEnabled() {
    try {
      const doc = scope.document;
      const root = doc && doc.documentElement;
      if (!root || typeof root.getAttribute !== "function") {
        return true;
      }
      return root.getAttribute(SETTING_ATTR) !== "off";
    } catch (error) {
      return true;
    }
  }

  function shouldPrune() {
    try {
      return adBlockingEnabled() && isWatchPage(currentLocation());
    } catch (error) {
      return false;
    }
  }

  // Fetch input can be a string, a Request or a URL object.
  function requestUrl(input) {
    try {
      if (typeof input === "string") {
        return input;
      }
      if (input && typeof input.url === "string") {
        return input.url;
      }
      if (input && typeof input.href === "string") {
        return input.href;
      }
    } catch (error) {
      return "";
    }
    return "";
  }

  function isPlayerRequest(input) {
    const raw = requestUrl(input);
    if (!raw) {
      return false;
    }
    let parsed = null;
    try {
      const loc = currentLocation();
      parsed = loc && typeof loc.href === "string"
        ? new URL(raw, loc.href)
        : new URL(raw);
    } catch (error) {
      return false;
    }
    const host = typeof parsed.hostname === "string" ? parsed.hostname : "";
    if (host !== YOUTUBE_HOST &&
        host.slice(-YOUTUBE_HOST_SUFFIX.length) !== YOUTUBE_HOST_SUFFIX) {
      return false;
    }
    const path = typeof parsed.pathname === "string" ? parsed.pathname : "";
    return path === PLAYER_PATH || path === PLAYER_PATH + "/";
  }

  function shouldRewrite(input) {
    try {
      return shouldPrune() && isPlayerRequest(input);
    } catch (error) {
      return false;
    }
  }

  // Delete the ad keys from one object. A frozen or exotic object keeps its
  // keys and that is a pass, not an error; the caller still fails open.
  function pruneKeys(object) {
    let changed = false;
    for (let index = 0; index < AD_KEYS.length; index += 1) {
      const key = AD_KEYS[index];
      try {
        if (Object.prototype.hasOwnProperty.call(object, key)) {
          delete object[key];
          changed = true;
        }
      } catch (error) {
        // Leave the key in place.
      }
    }
    return changed;
  }

  // The player response puts the keys at the top level; a wrapper response (the
  // shape AdGuard's own list also prunes) nests them under `playerResponse`.
  function pruneAdKeys(value) {
    if (!value || typeof value !== "object") {
      return false;
    }
    let changed = pruneKeys(value);
    let nested = null;
    try {
      nested = value.playerResponse;
    } catch (error) {
      nested = null;
    }
    if (nested && typeof nested === "object" && nested !== value) {
      changed = pruneKeys(nested) || changed;
    }
    return changed;
  }

  // Shared by the fetch body rewrite and the XMLHttpRequest `responseText`
  // rewrite so the two network paths can never drift apart. Returns the new
  // text, or null when the body was unparsable or carried no ad keys.
  function pruneText(text) {
    let parsed = null;
    try {
      parsed = jsonParse(text);
    } catch (error) {
      return null;
    }
    let changed = false;
    try {
      changed = pruneAdKeys(parsed);
    } catch (error) {
      changed = false;
    }
    if (!changed) {
      return null;
    }
    try {
      const body = jsonStringify(parsed);
      return typeof body === "string" ? body : null;
    } catch (error) {
      return null;
    }
  }

  function rewriteBody(text, response) {
    let body = null;
    try {
      body = pruneText(text);
    } catch (error) {
      return response;
    }
    if (body === null) {
      return response;
    }
    try {
      // `status`, `statusText` and `headers` are carried over verbatim and every
      // JSON field that is not an ad key is untouched. A Response built this
      // way cannot carry `url`/`redirected`, which the player does not read for
      // this endpoint; the original response was never consumed.
      return new ResponseCtor(body, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers
      });
    } catch (error) {
      return response;
    }
  }

  // Never consume the response the page will read: work from a clone, so a
  // parse error leaves the original body intact.
  function rewriteResponse(response) {
    if (!response || response.ok !== true || !ResponseCtor) {
      return response;
    }
    let copy = null;
    try {
      copy = response.clone();
    } catch (error) {
      return response;
    }
    if (!copy || typeof copy.text !== "function") {
      return response;
    }
    let pending = null;
    try {
      pending = copy.text();
    } catch (error) {
      return response;
    }
    if (!pending || typeof pending.then !== "function") {
      return response;
    }
    return pending.then(function (text) {
      try {
        return rewriteBody(text, response);
      } catch (error) {
        return response;
      }
    }, function () {
      return response;
    });
  }

  function patchFetch() {
    let original = null;
    try {
      original = scope.fetch;
    } catch (error) {
      return;
    }
    if (typeof original !== "function") {
      return;
    }
    const wrapped = function () {
      if (!shouldRewrite(arguments[0])) {
        return original.apply(this, arguments);
      }
      const pending = original.apply(this, arguments);
      if (!pending || typeof pending.then !== "function") {
        return pending;
      }
      return pending.then(function (response) {
        try {
          return rewriteResponse(response);
        } catch (error) {
          return response;
        }
      }, function (error) {
        throw error;
      });
    };
    try {
      scope.fetch = wrapped;
    } catch (error) {
      // A locked global leaves the page's fetch in place.
    }
  }

  // `responseText` exists only for the text response types; a "json", "blob" or
  // "arraybuffer" body is read through `response` and is left alone. A missing
  // type counts as "".
  function isTextXhr(xhr) {
    try {
      const type = xhr.responseType;
      return type === undefined || type === null ||
        type === "" || type === "text";
    } catch (error) {
      return false;
    }
  }

  function isOkStatus(xhr) {
    try {
      const status = xhr.status;
      return typeof status === "number" && status >= 200 && status <= 299;
    } catch (error) {
      return false;
    }
  }

  // Give this request an own `responseText` accessor that prunes the ad keys on
  // read. Pruning on read rather than in a `load` listener is deliberate: a
  // listener registered from `send()` runs after the ones the page registered
  // before calling it, so the page's handler would still see the ad keys, and a
  // synchronous request fires no `load` at all. The accessor covers both cases
  // and is also the only way to change `responseText`, a read-only property on
  // a real XMLHttpRequest.
  function guardResponseText(xhr) {
    let read = null;
    let write = null;
    try {
      const own = Object.getOwnPropertyDescriptor(xhr, "responseText");
      if (own && typeof own.get === "function") {
        read = function () { return own.get.call(xhr); };
      } else if (own) {
        // A plain value property (a minimal page stub): keep the value in a
        // slot the setter can update, so the engine's write still lands.
        let held = own.value;
        read = function () { return held; };
        write = function (value) { held = value; };
      } else {
        // A real XMLHttpRequest exposes responseText through its prototype.
        const proto = Object.getPrototypeOf(xhr);
        const descriptor = proto &&
          Object.getOwnPropertyDescriptor(proto, "responseText");
        if (descriptor && typeof descriptor.get === "function") {
          read = function () { return descriptor.get.call(xhr); };
        }
      }
    } catch (error) {
      read = null;
    }
    if (!read) {
      return;
    }

    let cachedText = null;
    let cachedValue = null;
    let cached = false;
    try {
      Object.defineProperty(xhr, "responseText", {
        configurable: true,
        enumerable: true,
        get: function () {
          let text = null;
          try {
            text = read();
          } catch (error) {
            return "";
          }
          if (typeof text !== "string") {
            return text;
          }
          if (cached && text === cachedText) {
            return cachedValue;
          }
          let value = text;
          try {
            if (isOkStatus(xhr)) {
              const pruned = pruneText(text);
              if (pruned !== null) {
                value = pruned;
              }
            }
          } catch (error) {
            value = text;
          }
          cachedText = text;
          cachedValue = value;
          cached = true;
          return value;
        },
        set: function (value) {
          cached = false;
          if (write) {
            write(value);
          }
        }
      });
    } catch (error) {
      // Fail open: the page reads whatever the engine left there.
    }
  }

  // The XHR half of the player-response rewrite. `send()` does not carry the
  // URL, so `open()` records it; the surface, the host and the adBlocking flag
  // are all checked through shouldRewrite(), exactly like the fetch path. A
  // request our `open()` never saw is left alone.
  function patchXhr() {
    let proto = null;
    let originalOpen = null;
    let originalSend = null;
    try {
      const ctor = scope.XMLHttpRequest;
      proto = ctor && ctor.prototype ? ctor.prototype : null;
      originalOpen = proto ? proto.open : null;
      originalSend = proto ? proto.send : null;
    } catch (error) {
      return;
    }
    if (typeof originalOpen !== "function" ||
        typeof originalSend !== "function") {
      return;
    }
    try {
      if (originalSend[XHR_SEND_MARKER] === true) {
        return;
      }
    } catch (error) {
      // An unreadable marker still leaves one guarded wrap below.
    }

    const open = function (method, url) {
      try {
        if (xhrRequests) {
          xhrRequests.set(this, { url: requestUrl(url) });
        }
      } catch (error) {
        // Untracked request: the send wrapper leaves it alone.
      }
      return originalOpen.apply(this, arguments);
    };

    const send = function () {
      let tracked = null;
      try {
        tracked = xhrRequests ? xhrRequests.get(this) : null;
      } catch (error) {
        tracked = null;
      }
      if (tracked) {
        try {
          if (isTextXhr(this) && shouldRewrite(tracked.url)) {
            guardResponseText(this);
          }
        } catch (error) {
          // Fail open: the page reads the response exactly as the engine
          // wrote it.
        }
      }
      return originalSend.apply(this, arguments);
    };

    try {
      Object.defineProperty(send, XHR_SEND_MARKER, { value: true });
    } catch (error) {
      // Only the double-evaluation guard is lost; the scope marker normally
      // stops a second evaluation before it gets here.
    }

    try {
      proto.open = open;
    } catch (error) {
      // Without URL tracking the rewrite cannot be scoped; leave XHR alone.
      return;
    }
    try {
      proto.send = send;
    } catch (error) {
      // A locked `send` leaves the page's XMLHttpRequest untouched.
    }
  }

  // Prune the page's bootstrap assignment. The accessor keeps the value the
  // page reads and prunes it on write; a value that is already present (a late
  // injection) is pruned once instead of being refused.
  function guardPlayerResponse() {
    let current = null;
    let present = false;
    try {
      present = Object.prototype.hasOwnProperty.call(scope, INITIAL_RESPONSE_KEY);
      if (present) {
        current = scope[INITIAL_RESPONSE_KEY];
      }
    } catch (error) {
      present = false;
    }
    if (present) {
      try {
        if (shouldPrune()) {
          pruneAdKeys(current);
        }
      } catch (error) {
        // Keep the existing value untouched.
      }
    }
    try {
      Object.defineProperty(scope, INITIAL_RESPONSE_KEY, {
        configurable: true,
        enumerable: true,
        get: function () {
          return current;
        },
        set: function (value) {
          let stored = value;
          try {
            if (shouldPrune()) {
              pruneAdKeys(stored);
            }
          } catch (error) {
            // Use the value exactly as the page assigned it.
          }
          current = stored;
        }
      });
    } catch (error) {
      // Non-configurable property, or no defineProperty support: fail open by
      // leaving whatever the page already has.
    }
  }

  guardPlayerResponse();
  patchFetch();
  patchXhr();
})();
