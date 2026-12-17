"use strict";

// SafeBlock - EPORNER in-player ad overlay hider.
//
// The network rules block EPORNER's /dot/dot.php, /dot/inplayer.php and
// /xhr/vast/ ad requests, but the site's video.js in-player plugin still builds
// its ad-only container (.vjs-inplayer-container with #adPlayerIfr /
// #adPlayerIfrMob) and leaves it visible over the video when the page loads.
// An injected stylesheet hides that ad-only overlay while `adBlocking` is on.
// Turning ad blocking off removes the stylesheet again; nothing else on the
// page is touched, and no inline element styles are changed.

(function () {
  const STYLE_ID = "safeblock-eporner-ads";
  const HIDE_SELECTORS = [
    ".vjs-inplayer-container",
    "#adPlayerIfr",
    "#adPlayerIfrMob"
  ];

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
    style.textContent = HIDE_SELECTORS.map(function (selector) {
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

  function apply(settings) {
    if (settings && settings.adBlocking === false) {
      removeStyle();
    } else {
      injectStyle();
    }
  }

  function currentSettings() {
    if (typeof getSettings === "function") {
      return getSettings();
    }
    return Promise.resolve({ adBlocking: true });
  }

  currentSettings().then(apply, function () {
    apply({ adBlocking: true });
  });

  if (typeof browser !== "undefined" && browser.storage &&
      browser.storage.onChanged &&
      typeof browser.storage.onChanged.addListener === "function") {
    browser.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local" || !changes || !changes.adBlocking) {
        return;
      }
      apply({ adBlocking: changes.adBlocking.newValue !== false });
    });
  }
})();
