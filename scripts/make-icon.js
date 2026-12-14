// Draws the app icon and writes build/icon.svg, build/icon.png, build/icon.ico and src/brand.svg.
//
//   npx electron scripts/make-icon.js
//
// Only needs re-running if the drawing below changes. Every size is rendered from the vector
// (not shrunk from the big one), so the small taskbar sizes stay sharp.

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

// A pencil drawing a scribble, with a red correction tick: a draft, corrected.
// The pencil is drawn lying along +x with its point at the origin, then turned to point down-left.
const SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#b06cf7"/>
      <stop offset="1" stop-color="#6a2bd0"/>
    </linearGradient>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="54" fill="url(#bg)"/>
  <!-- scribble the pencil has drawn -->
  <path d="M58 202c10-12 20 6 30-4s18-14 26-2 14 6 22-2" fill="none" stroke="#e9ddff" stroke-width="8"
        stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>
  <!-- pencil -->
  <g transform="translate(64 188) rotate(-45)" stroke="#2b1258" stroke-width="7" stroke-linejoin="round">
    <path d="M0 0L42 -21H174a10 10 0 0 1 10 10V11a10 10 0 0 1 -10 10H42Z" fill="#2b1258"/>
    <path d="M42 -21L0 0L42 21Z" fill="#f8dcb4"/>
    <path d="M0 0L16 -8V8Z" fill="#2b1258" stroke-width="4"/>
    <rect x="42" y="-21" width="104" height="42" fill="#8b5cf6"/>
    <rect x="42" y="-21" width="104" height="14" fill="#a98bfa" stroke="none" transform="translate(0 3.5)"/>
    <rect x="42" y="-21" width="104" height="42" fill="none"/>
    <rect x="146" y="-21" width="14" height="42" fill="#d8ccf5"/>
    <path d="M160 -21H174a10 10 0 0 1 10 10V11a10 10 0 0 1 -10 10H160Z" fill="#f2a7c9"/>
  </g>
  <!-- the correction -->
  <path d="M136 176l24 24 52 -62" fill="none" stroke="#2b1258" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M136 176l24 24 52 -62" fill="none" stroke="#f0475e" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

// The same drawing for 32 px and below: edge to edge, no scribble, a fatter pencil and tick.
const SVG_SMALL = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#b06cf7"/>
      <stop offset="1" stop-color="#6a2bd0"/>
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="256" height="256" rx="52" fill="url(#bg)"/>
  <g transform="translate(50 202) rotate(-45)" stroke="#2b1258" stroke-width="13" stroke-linejoin="round">
    <path d="M0 0L40 -29H184a14 14 0 0 1 14 14V15a14 14 0 0 1 -14 14H40Z" fill="#9466f8"/>
    <path d="M40 -29L0 0L40 29Z" fill="#f8dcb4"/>
    <path d="M0 0L17 -12V12Z" fill="#2b1258" stroke-width="6"/>
    <path d="M160 -29H184a14 14 0 0 1 14 14V15a14 14 0 0 1 -14 14H160Z" fill="#f2a7c9"/>
  </g>
  <path d="M124 174l30 30 64 -76" fill="none" stroke="#2b1258" stroke-width="50" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M124 174l30 30 64 -76" fill="none" stroke="#ff4d66" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

async function render(win, size) {
  const svg = (size <= 32 ? SVG_SMALL : SVG).replace('<svg ', `<svg width="${size}" height="${size}" `);
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden">${svg}</body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise((r) => setTimeout(r, 200));
  // The page is 256 px; the drawing sits in its top-left corner at the size wanted.
  const page = await win.webContents.capturePage();
  const k = page.getSize().width / 256;
  const shot = page.crop({ x: 0, y: 0, width: Math.round(size * k), height: Math.round(size * k) });
  return k === 1 ? shot : shot.resize({ width: size, height: size, quality: 'best' });
}

app.whenReady().then(async () => {
  let code = 0;
  try {
    const win = new BrowserWindow({ width: 256, height: 256, show: false, transparent: true, frame: false, useContentSize: true,
      webPreferences: { offscreen: true, zoomFactor: 1 } });
    const outDir = path.join(__dirname, '..', 'build');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'icon.svg'), `${SVG.trim()}\n`);
    // The title-bar mark in the app itself is 16 px, so it uses the small drawing.
    fs.writeFileSync(path.join(__dirname, '..', 'src', 'brand.svg'), `${SVG_SMALL.trim()}\n`);
    const sizes = [16, 24, 32, 48, 64, 128, 256];
    const images = [];
    for (const s of sizes) images.push(await render(win, s));
    fs.writeFileSync(path.join(outDir, 'icon.png'), images[images.length - 1].toPNG());

    // An .ico is a small directory followed by one PNG per size.
    const pngs = images.map((img) => img.toPNG());
    const header = Buffer.alloc(6 + 16 * sizes.length);
    header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
    let offset = header.length;
    sizes.forEach((s, i) => {
      const e = 6 + 16 * i;
      header.writeUInt8(s === 256 ? 0 : s, e); header.writeUInt8(s === 256 ? 0 : s, e + 1);
      header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
      header.writeUInt32LE(pngs[i].length, e + 8); header.writeUInt32LE(offset, e + 12);
      offset += pngs[i].length;
    });
    fs.writeFileSync(path.join(outDir, 'icon.ico'), Buffer.concat([header, ...pngs]));
    console.log(`Wrote icon.svg, icon.png and icon.ico (${sizes.join(', ')} px) in ${outDir}`);
  } catch (err) { console.error(err); code = 1; }
  app.exit(code);
});
