# Store screenshots

Two 1280×800 PNGs — the size the Chrome Web Store accepts (it also takes
640×400), and the minimum is one image.

| File | Shows |
|---|---|
| `screenshot-1-popup-1280x800.png` | The toolbar popup: "Block ads and trackers" on, "Block adult content (opt-in)" off |
| `screenshot-2-options-1280x800.png` | The options page, including the note that the adult filter stays off until it is confirmed |

## What these images are

They are **drawings of the shipped interface**, not captures of a running
browser. `tools/make_store_screenshots.js` draws them from the same values the
extension uses — the font sizes, spacing and colours of `popup/popup.css` and
`options/options.css`, and the labels and note text of `popup/popup.html` and
`options/options.html` — in the real default state (`adBlocking` on,
`adultFilter` off). That is why the labels and the toggle states are exact while
the glyph rendering is not a screenshot's.

This repository has no browser binary, so a literal capture cannot be produced
here. The store accepts either; if you prefer a capture, see the next section.
Keep the filenames unchanged so `store/listing.md` stays correct.

## Regenerate the drawings

The canvas module is a dev-only dependency, installed outside the package tree so
the extension keeps having none:

```sh
npm install --no-save --prefix tmp/shot @napi-rs/canvas
SAFEBLOCK_CANVAS_MODULES=tmp/shot/node_modules node tools/make_store_screenshots.js
```

The script refuses to write a file if any block would leave its 64 px safe frame
(that guard caught a card overflowing the right edge during development), and two
consecutive runs produce byte-identical PNGs.

## Capture the real UI instead

1. Load the extension unpacked (`chrome://extensions` → Developer mode → Load
   unpacked → this folder).
2. Open the surface you want: click the toolbar icon for the popup, or
   `chrome://extensions` → SafeBlock → **Extension options**.
3. Open DevTools (`F12`) → device toolbar (`Ctrl+Shift+M`) → set
   **1280 × 800** → the ⋮ menu → **Capture screenshot**. For the popup, the page
   is only ~240 px wide, so capture it, then place it in the 1280 × 800 frame on a
   plain background — that is what the drawings do.
4. Save over the existing filename, e.g.

   ```sh
   mv ~/Downloads/screenshot.png store/screenshots/screenshot-1-popup-1280x800.png
   ```

Verify before uploading:

```sh
python3 - <<'PY'
import struct, glob
for f in sorted(glob.glob("store/screenshots/*.png")):
    d = open(f, "rb").read()
    w, h = struct.unpack(">II", d[16:24])
    print(f, w, "x", h, len(d), "bytes")
PY
```
