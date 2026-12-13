// Draws the app icon and writes build/icon.png and build/icon.ico.
//
//   npx electron scripts/make-icon.js
//
// Only needs re-running if the drawing below changes.

const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#a78bfa"/>
      <stop offset="1" stop-color="#6d28d9"/>
    </linearGradient>
  </defs>
  <rect x="8" y="8" width="240" height="240" rx="52" fill="url(#bg)"/>
  <!-- picture frame -->
  <rect x="50" y="46" width="156" height="164" rx="14" fill="#15151a"/>
  <rect x="50" y="46" width="156" height="164" rx="14" fill="none" stroke="#ffffff" stroke-width="12"/>
  <!-- question mark -->
  <path d="M100 104c0-18 13-30 29-30s28 11 28 26c0 22-27 22-27 46" fill="none" stroke="#ffffff"
        stroke-width="17" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="130" cy="176" r="11" fill="#ffffff"/>
  <!-- answered -->
  <circle cx="196" cy="198" r="38" fill="#34d399" stroke="#15151a" stroke-width="8"/>
  <path d="M178 199l13 13 24-27" fill="none" stroke="#15151a" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

app.whenReady().then(async () => {
  let code = 0;
  try {
    const win = new BrowserWindow({ width: 256, height: 256, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
    const html = `<html><body style="margin:0;background:transparent;overflow:hidden">${SVG}</body></html>`;
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    await new Promise((r) => setTimeout(r, 300));
    const full = (await win.webContents.capturePage()).resize({ width: 256, height: 256, quality: 'best' });
    const outDir = path.join(__dirname, '..', 'build');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'icon.png'), full.toPNG());

    // An .ico is a small directory followed by one PNG per size.
    const sizes = [16, 24, 32, 48, 64, 128, 256];
    const pngs = sizes.map((s) => (s === 256 ? full : full.resize({ width: s, height: s, quality: 'best' })).toPNG());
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
    console.log(`Wrote ${path.join(outDir, 'icon.png')} and icon.ico`);
  } catch (err) { console.error(err); code = 1; }
  app.exit(code);
});
