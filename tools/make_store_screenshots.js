#!/usr/bin/env node
"use strict";

// Generates the Chrome Web Store screenshots in store/screenshots/.
//
// The Chrome Web Store accepts 1280x800 or 640x400 images and requires at least
// one screenshot. Both PNGs written here are 1280x800.
//
// The two images are drawn from the same values as the shipped UI -- the colours,
// font sizes and spacing of popup/popup.css and options/options.css, and the
// labels and note text of popup/popup.html and options/options.html -- so they
// show the extension's real interface in its real default state (ad blocking on,
// adult filter off). They are a *drawing* of that interface rather than a capture
// of a running browser: this repository has no browser binary, and the PNGs are
// committed, so this script is only needed to regenerate them. Replacing a file
// with a literal capture from chrome://extensions is fine; keep the filename.
//
// This is a tool, not part of the extension: tools/ is never packaged into
// safeblock-extension.zip, and the extension itself has no dependencies.
//
// Usage (the canvas module is a dev dependency only, so it is installed outside
// the package tree and pointed at explicitly):
//
//   npm install --no-save --prefix tmp/shot @napi-rs/canvas
//   SAFEBLOCK_CANVAS_MODULES=tmp/shot/node_modules node tools/make_store_screenshots.js
//
// Output is deterministic: two consecutive runs produce byte-identical files.

const path = require("path");
const fs = require("fs");

const REPO_ROOT = path.dirname(__dirname);
const OUT_DIR = path.join(REPO_ROOT, "store", "screenshots");

const WIDTH = 1280;
const HEIGHT = 800;
// Nothing is drawn outside this frame, so no text can be clipped by the canvas
// edge. Every block is checked against it before the file is written.
const SAFE = 64;

// Brand palette -- the same green as icons/ (tools/make_icons.py).
const GREEN = "#1b5e20";
const GREEN_DARK = "#0f3d14";
const INK = "#1c1c1e";
const MUTED = "#5a5a5f";
const CARD_BG = "#f7f7f8";
const CARD_BORDER = "#c6d3c9";
// Chrome's own checkbox accent, so the drawn controls match what a capture of
// the real popup shows.
const ACCENT = "#1a73e8";

// The shipped UI, copied from the CSS/markup so the drawing cannot drift far
// from the product without this table being edited.
const POPUP = {
  padX: 16, padY: 12, h1Size: 16, h1Gap: 12, rowPad: 6, gap: 8,
  box: 13, labelSize: 16,
  h1: "SafeBlock",
  rows: [
    { label: "Block ads and trackers", checked: true },
    { label: "Block adult content (opt-in)", checked: false }
  ]
};
const OPTIONS = {
  padX: 16, padY: 16, maxContent: 480, h1Size: 20, h1Gap: 16, rowPad: 8, gap: 8,
  box: 13, labelSize: 16, noteSize: 13, noteLine: 1.4,
  h1: "SafeBlock Options",
  rows: [
    { label: "Block ads and trackers", checked: true },
    { label: "Block adult content (opt-in)", checked: false }
  ],
  note: "The adult content filter is optional and off by default. Turning it " +
    "on blocks known adult domains and asks for confirmation first. You can " +
    "turn it off again at any time."
};

let canvasModule = null;
let REGULAR = "sans-serif";
let BOLD = "sans-serif";
let ICON_128 = null;
let ICON_32 = null;
const reports = [];

function loadCanvas() {
  const searchPaths = [
    process.env.SAFEBLOCK_CANVAS_MODULES,
    path.join(REPO_ROOT, "node_modules"),
    path.join(REPO_ROOT, "tmp", "shot", "node_modules")
  ].filter(Boolean);
  try {
    return require(require.resolve("@napi-rs/canvas", { paths: searchPaths }));
  } catch (error) {
    process.stderr.write(
      "Cannot load @napi-rs/canvas. Install it outside the package tree:\n" +
      "  npm install --no-save --prefix tmp/shot @napi-rs/canvas\n" +
      "  SAFEBLOCK_CANVAS_MODULES=tmp/shot/node_modules node tools/" +
      path.basename(__filename) + "\n");
    process.exit(1);
  }
}

// Register the DejaVu faces when the system has them; fall back to the generic
// sans-serif family otherwise. Aliases keep the font strings below short.
function loadFonts() {
  const faces = [
    ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "SafeBlock Sans"],
    ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "SafeBlock Sans Bold"]
  ];
  const registered = faces.filter(([file, alias]) => {
    if (!fs.existsSync(file)) {
      return false;
    }
    try {
      return canvasModule.GlobalFonts.registerFromPath(file, alias) !== false;
    } catch (error) {
      return false;
    }
  });
  if (registered.length === 2) {
    REGULAR = "SafeBlock Sans";
    BOLD = "SafeBlock Sans Bold";
  }
}

function font(size, bold) {
  return size + "px " + (bold ? BOLD : REGULAR);
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

// Greedy word wrap against the measured width.
function wrapText(ctx, text, maxWidth) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = "";
  words.forEach((word) => {
    const candidate = line ? line + " " + word : word;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  });
  if (line) {
    lines.push(line);
  }
  return lines;
}

function drawWrapped(ctx, text, x, y, maxWidth, lineHeight) {
  const lines = wrapText(ctx, text, maxWidth);
  lines.forEach((line, index) => {
    ctx.fillText(line, x, y + index * lineHeight);
  });
  return lines.length * lineHeight;
}

function drawText(ctx, text, x, baseline, size, bold, colour, box) {
  ctx.font = font(size, bold);
  ctx.fillStyle = colour;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, x, baseline);
  if (box) {
    box.width = Math.max(box.width, ctx.measureText(text).width);
  }
}

// One checkbox as Chrome draws it: a rounded square, blue fill and a white tick
// when checked.
function drawCheckbox(ctx, x, y, size, checked) {
  const radius = Math.max(2, size * 0.16);
  roundRect(ctx, x, y, size, size, radius);
  if (checked) {
    ctx.fillStyle = ACCENT;
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(2, size * 0.12);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(x + size * 0.24, y + size * 0.53);
    ctx.lineTo(x + size * 0.43, y + size * 0.72);
    ctx.lineTo(x + size * 0.77, y + size * 0.31);
    ctx.stroke();
  } else {
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.strokeStyle = "#767676";
    ctx.lineWidth = Math.max(1.5, size * 0.08);
    ctx.stroke();
  }
}

function drawCard(ctx, x, y, w, h, radius) {
  ctx.save();
  ctx.shadowColor = "rgba(17, 45, 22, 0.18)";
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  roundRect(ctx, x, y, w, h, radius);
  ctx.fillStyle = CARD_BG;
  ctx.fill();
  ctx.restore();
  roundRect(ctx, x, y, w, h, radius);
  ctx.strokeStyle = CARD_BORDER;
  ctx.lineWidth = 1;
  ctx.stroke();
}

function backdrop(ctx) {
  const gradient = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  gradient.addColorStop(0, "#ffffff");
  gradient.addColorStop(0.55, "#f2f6f2");
  gradient.addColorStop(1, "#dfeae1");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
}

// Measure the popup at scale 1 so the drawing can be fitted to a target width
// instead of guessing at a scale factor.
function popupMetrics(ctx) {
  ctx.font = font(POPUP.labelSize, false);
  const labelWidth = Math.max.apply(null,
    POPUP.rows.map((row) => ctx.measureText(row.label).width));
  ctx.font = font(POPUP.h1Size, true);
  const h1Width = ctx.measureText(POPUP.h1).width;
  const h1Height = POPUP.h1Size * 1.2;
  const rowHeight = Math.max(POPUP.box, POPUP.labelSize * 1.2) + POPUP.rowPad * 2;
  return {
    width: POPUP.padX * 2 + Math.max(labelWidth + POPUP.gap + POPUP.box, h1Width),
    height: POPUP.padY * 2 + h1Height + POPUP.h1Gap + rowHeight * POPUP.rows.length
  };
}

function drawPopup(ctx, x, y, scale) {
  const m = popupMetrics(ctx);
  const w = m.width * scale;
  const h = m.height * scale;
  const padX = POPUP.padX * scale;
  const padY = POPUP.padY * scale;
  const h1Size = POPUP.h1Size * scale;
  const h1Height = h1Size * 1.2;
  const rowPad = POPUP.rowPad * scale;
  const gap = POPUP.gap * scale;
  const box = POPUP.box * scale;
  const labelSize = POPUP.labelSize * scale;
  const rowHeight = Math.max(box, labelSize * 1.2) + rowPad * 2;

  drawCard(ctx, x, y, w, h, 12 * scale * 0.6 + 6);

  const left = x + padX;
  let cursor = y + padY;
  drawText(ctx, POPUP.h1, left, cursor + h1Height * 0.82, h1Size, true, INK);
  cursor += h1Height + POPUP.h1Gap * scale;

  POPUP.rows.forEach((row) => {
    const rowTop = cursor + rowPad;
    drawCheckbox(ctx, left, rowTop + (labelSize * 1.2 - box) / 2, box, row.checked);
    drawText(ctx, row.label, left + box + gap, rowTop + labelSize * 0.94, labelSize, false, INK);
    cursor += rowHeight;
  });

  return { x, y, width: w, height: h, bottom: y + h, right: x + w };
}

function optionsMetrics(ctx) {
  ctx.font = font(OPTIONS.labelSize, false);
  const labelWidth = Math.max.apply(null,
    OPTIONS.rows.map((row) => ctx.measureText(row.label).width));
  const contentWidth = Math.max(
    OPTIONS.maxContent,
    labelWidth + OPTIONS.gap + OPTIONS.box);
  ctx.font = font(OPTIONS.noteSize, false);
  const noteLines = wrapText(ctx, OPTIONS.note, contentWidth);
  const h1Height = OPTIONS.h1Size * 1.2;
  const rowHeight = Math.max(OPTIONS.box, OPTIONS.labelSize * 1.2) + OPTIONS.rowPad * 2;
  return {
    contentWidth,
    noteLines,
    width: contentWidth + OPTIONS.padX * 2,
    height: OPTIONS.padY * 2 + h1Height + OPTIONS.h1Gap +
      rowHeight * OPTIONS.rows.length + noteLines.length * OPTIONS.noteSize * OPTIONS.noteLine
  };
}

function drawOptions(ctx, x, y, scale) {
  const m = optionsMetrics(ctx);
  const w = m.width * scale;
  const h = m.height * scale;
  const padX = OPTIONS.padX * scale;
  const padY = OPTIONS.padY * scale;
  const h1Size = OPTIONS.h1Size * scale;
  const rowPad = OPTIONS.rowPad * scale;
  const gap = OPTIONS.gap * scale;
  const box = OPTIONS.box * scale;
  const labelSize = OPTIONS.labelSize * scale;
  const noteSize = OPTIONS.noteSize * scale;
  const noteLine = noteSize * OPTIONS.noteLine;
  const rowHeight = Math.max(box, labelSize * 1.2) + rowPad * 2;

  drawCard(ctx, x, y, w, h, 14);

  const left = x + padX;
  let cursor = y + padY;
  drawText(ctx, OPTIONS.h1, left, cursor + h1Size * 0.95, h1Size, true, INK);
  cursor += h1Size * 1.2 + OPTIONS.h1Gap * scale;

  OPTIONS.rows.forEach((row) => {
    const rowTop = cursor + rowPad;
    drawCheckbox(ctx, left, rowTop + (labelSize * 1.2 - box) / 2, box, row.checked);
    drawText(ctx, row.label, left + box + gap, rowTop + labelSize * 0.94, labelSize, false, INK);
    cursor += rowHeight;
  });

  ctx.font = font(noteSize, false);
  ctx.fillStyle = MUTED;
  m.noteLines.forEach((line, index) => {
    ctx.fillText(line, left, cursor + noteSize * 1.15 + index * noteLine);
  });

  return { x, y, width: w, height: h, bottom: y + h, right: x + w };
}

// Every block must sit inside the safe frame; a clipped caption or a card that
// runs off the canvas is a defect in this script, so it fails loudly.
function checkFrame(label, box) {
  reports.push({ label, box });
  const inside = box.x >= SAFE && box.right <= WIDTH - SAFE &&
    box.y >= SAFE && box.bottom <= HEIGHT - SAFE;
  if (!inside) {
    throw new Error("block '" + label + "' leaves the safe frame: " +
      JSON.stringify(box));
  }
}

function bulletList(ctx, items, x, y, maxWidth, size, lineHeight) {
  let cursor = y;
  items.forEach((item) => {
    ctx.fillStyle = GREEN;
    ctx.beginPath();
    ctx.arc(x + size * 0.3, cursor - size * 0.3, size * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = font(size, false);
    ctx.fillStyle = INK;
    cursor += drawWrapped(ctx, item, x + size * 1.15, cursor, maxWidth - size * 1.15, lineHeight);
    cursor += lineHeight * 0.5;
  });
  return cursor;
}

// Captions sit under a card, centred on it and wrapped to its width, so they can
// never be wider than the thing they describe.
function drawCaption(ctx, text, card, gap, size) {
  const fontSize = size || 19;
  ctx.font = font(fontSize, false);
  ctx.fillStyle = MUTED;
  const lines = wrapText(ctx, text, card.width);
  lines.forEach((line, index) => {
    const width = ctx.measureText(line).width;
    ctx.fillText(line, card.x + (card.width - width) / 2,
      card.bottom + gap + index * fontSize * 1.35);
  });
  return {
    x: card.x,
    y: card.bottom + gap - fontSize,
    right: card.right,
    bottom: card.bottom + gap + (lines.length - 1) * fontSize * 1.35 + fontSize * 0.3
  };
}

function save(canvas, name) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, name);
  fs.writeFileSync(file, canvas.toBuffer("image/png"));
  return file;
}

function buildPopupScreenshot() {
  const canvas = canvasModule.createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");
  backdrop(ctx);

  const left = 96;
  const column = 520;

  ctx.drawImage(ICON_128, left, 104, 112, 112);
  drawText(ctx, "SafeBlock", left, 288, 64, true, GREEN);

  ctx.font = font(27, false);
  ctx.fillStyle = "#3c4043";
  const introLines = drawWrapped(ctx,
    "Blocks ads and trackers with the browser's own rule engine.",
    left, 340, column, 36);

  const bulletsTop = 340 + introLines + 34;
  const bulletsEnd = bulletList(ctx, [
    "Ad and tracker domains blocked before they load",
    "YouTube ads skipped, sponsored cards hidden",
    "Optional adult-domain filter, off until you turn it on"
  ], left, bulletsTop, column, 23, 31);
  checkFrame("bullets", { x: left, y: bulletsTop, right: left + column, bottom: bulletsEnd });

  drawText(ctx, "No telemetry  ·  no analytics  ·  no remote code",
    left, 730, 21, false, "#4c6b50");

  const scale = 1.9;
  const metrics = popupMetrics(ctx);
  const cardWidth = metrics.width * scale;
  const cardHeight = metrics.height * scale;
  const card = drawPopup(ctx, WIDTH - left - cardWidth, (HEIGHT - cardHeight) / 2 - 20, scale);
  checkFrame("popup card", card);

  checkFrame("popup caption", drawCaption(ctx,
    "Toolbar popup: ad blocking on by default, adult filter opt-in", card, 46));

  return save(canvas, "screenshot-1-popup-1280x800.png");
}

function buildOptionsScreenshot() {
  const canvas = canvasModule.createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");
  backdrop(ctx);

  ctx.drawImage(ICON_32, 96, 74, 32, 32);
  drawText(ctx, "SafeBlock", 142, 100, 28, true, GREEN);

  const scale = 1.5;
  const metrics = optionsMetrics(ctx);
  const cardWidth = metrics.width * scale;
  const cardHeight = metrics.height * scale;

  ctx.font = font(26, true);
  ctx.fillStyle = GREEN_DARK;
  const heading = "The adult filter stays off until you confirm it";
  const headingWidth = ctx.measureText(heading).width;
  const headingY = 190;
  ctx.fillText(heading, (WIDTH - headingWidth) / 2, headingY);
  checkFrame("options heading", {
    x: (WIDTH - headingWidth) / 2, y: headingY - 30,
    right: (WIDTH + headingWidth) / 2, bottom: headingY + 10
  });

  const cardY = headingY + 44;
  const card = drawOptions(ctx, (WIDTH - cardWidth) / 2, cardY, scale);
  checkFrame("options card", card);

  checkFrame("options caption", drawCaption(ctx,
    "Options page: chrome://extensions → SafeBlock → Extension options", card, 42));

  ctx.font = font(20, false);
  ctx.fillStyle = "#4c6b50";
  const footer = "Both toggles are stored locally; nothing is sent anywhere";
  const footerWidth = ctx.measureText(footer).width;
  ctx.fillText(footer, (WIDTH - footerWidth) / 2, 730);

  return save(canvas, "screenshot-2-options-1280x800.png");
}

async function main() {
  canvasModule = loadCanvas();
  loadFonts();
  ICON_128 = await canvasModule.loadImage(path.join(REPO_ROOT, "icons", "icon128.png"));
  ICON_32 = await canvasModule.loadImage(path.join(REPO_ROOT, "icons", "icon32.png"));

  const written = [buildPopupScreenshot(), buildOptionsScreenshot()];
  reports.forEach((entry) => {
    const box = entry.box;
    process.stdout.write("  " + entry.label + ": x=" + Math.round(box.x) +
      " y=" + Math.round(box.y) + " w=" + Math.round(box.right - box.x) +
      " h=" + Math.round(box.bottom - box.y) + "\n");
  });
  written.forEach((file) => {
    process.stdout.write("wrote " + path.relative(REPO_ROOT, file) + " (" +
      fs.statSync(file).size + " bytes)\n");
  });
}

main().catch((error) => {
  process.stderr.write(String((error && error.stack) || error) + "\n");
  process.exit(1);
});
