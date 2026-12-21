// Self-test: renders a replica of the Pop Critique dialog with every artwork,
// screenshots it, and checks the matcher identifies the artwork.
//
//   npm run selftest            full run
//   npm run selftest -- --quick  a sample of artworks only

const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const Matcher = require('../src/matcher');
const { loadData } = require('../src/refs');

const quick = process.argv.includes('--quick');
// --shot=file.png keeps the last rendered quiz screenshot, for eyeballing the replica.
const shotPath = (process.argv.find((a) => a.startsWith('--shot=')) || '').slice(7);
// --failshot=file.png keeps the last frame (as the matcher saw it) that was not identified.
const failShotPath = (process.argv.find((a) => a.startsWith('--failshot=')) || '').slice(11);

// Mimics 4:2:0 video capture: brightness stays per pixel, colour is averaged over 2x2 blocks.
// `phase` (0 or 1) shifts where the blocks start. Frame is BGRA, modified in place.
function subsample420(frame, phase) {
  const { data: d, width: w, height: h } = frame;
  for (let by = phase - 2; by < h; by += 2) {
    for (let bx = phase - 2; bx < w; bx += 2) {
      let cb = 0, cr = 0, n = 0;
      for (let y = Math.max(0, by); y < Math.min(h, by + 2); y++) {
        for (let x = Math.max(0, bx); x < Math.min(w, bx + 2); x++) {
          const p = (y * w + x) * 4;
          const lum = 0.299 * d[p + 2] + 0.587 * d[p + 1] + 0.114 * d[p];
          cb += (d[p] - lum) * 0.564; cr += (d[p + 2] - lum) * 0.713; n++;
        }
      }
      if (!n) continue;
      cb /= n; cr /= n;
      for (let y = Math.max(0, by); y < Math.min(h, by + 2); y++) {
        for (let x = Math.max(0, bx); x < Math.min(w, bx + 2); x++) {
          const p = (y * w + x) * 4;
          const lum = 0.299 * d[p + 2] + 0.587 * d[p + 1] + 0.114 * d[p];
          d[p + 2] = Math.max(0, Math.min(255, Math.round(lum + 1.402 * cr)));
          d[p + 1] = Math.max(0, Math.min(255, Math.round(lum - 0.344 * cb - 0.714 * cr)));
          d[p] = Math.max(0, Math.min(255, Math.round(lum + 1.772 * cb)));
        }
      }
    }
  }
  return frame;
}

async function run() {
  const { records, refs, artDir, notes, questions, strategyData } = loadData();
  // Everything the advice reads from the game data has to be in what the app hands it: a missing
  // table is skipped without an error, and the advice is quietly wrong.
  const dataGaps = [];
  for (const f of ['strategy', 'combat', 'redraw', 'killplan']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', `${f}.js`), 'utf8');
    for (const [, k] of src.matchAll(/\bdata\.([a-zA-Z]\w*)/g)) {
      const v = strategyData[k];
      if (k !== 'statDefs' && !dataGaps.includes(k) && (!v || (Array.isArray(v) ? !v.length : !Object.keys(v).length))) dataGaps.push(k);
    }
  }
  const questionTypes = Object.keys(questions);
  let questionChecks = 0, questionMisses = 0, checks = 0;
  for (const note of notes) console.log(`Note: ${note}`);
  const win = new BrowserWindow({ width: 1600, height: 900, show: false, webPreferences: { offscreen: true } });
  await win.loadFile(path.join(__dirname, 'mock.html'));
  const artUrl = (rec) => pathToFileURL(path.join(artDir, rec.file)).href;

  const capture = async (scene) => {
    await win.webContents.executeJavaScript(`window.setScene(${JSON.stringify(scene)})`);
    await new Promise((r) => setTimeout(r, 30));
    const image = await win.webContents.capturePage();
    const { width, height } = image.getSize();
    if (shotPath && scene.mode === 'quiz') require('fs').writeFileSync(shotPath, image.toPNG());
    // The live overlay reads video frames, so degrade the screenshot the same way,
    // alternating which rows and columns share colour samples.
    return subsample420({ data: image.toBitmap(), width, height, bgr: true }, captures++ % 2);
  };
  let captures = 0;
  const resize = async (w, h) => {
    win.setContentSize(w, h);
    await new Promise((r) => setTimeout(r, 250));
  };

  const failures = [];
  let passed = 0, minScore = 1, slowest = 0, ambiguous = 0;
  const matcher = Matcher.create(refs, { questions });

  // A match is right if it names the artwork or one of its known lookalikes.
  const check = async (label, index, scene, fresh) => {
    if (fresh) matcher.reset();
    const type = questionTypes[checks++ % Math.max(1, questionTypes.length)];
    const frame = await capture({ mode: 'quiz', art: artUrl(records[index]), question: questions[type], ...scene });
    const t0 = process.hrtime.bigint();
    const r = matcher.process(frame);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    slowest = Math.max(slowest, ms);
    const ok = r.state === 'match' && (r.index === index || matcher.lookalikes[index].includes(r.index));
    if (ok && type) {
      questionChecks++;
      if (!r.question || r.question.type !== type) {
        questionMisses++;
        failures.push(`${label}: question "${type}" read as ${r.question ? r.question.type : 'unknown'} (${records[index].file})`);
      }
    }
    if (ok) { passed++; minScore = Math.min(minScore, r.score); if (r.index !== index) ambiguous++; }
    if (!ok && failShotPath) {
      require('fs').writeFileSync(failShotPath, nativeImage.createFromBitmap(Buffer.from(frame.data), { width: frame.width, height: frame.height }).toPNG());
    }
    if (!ok) failures.push(`${label}: ${records[index].file} -> ${r.state}${r.dialog ? ` dialog=${r.dialog.x0},${r.dialog.y0}-${r.dialog.x1},${r.dialog.y1}` : ''}${r.state === 'match' ? ` ${records[r.index].file} (${r.score.toFixed(2)})` : ` (best ${(r.bestScore || 0).toFixed(2)})`}`);
  };

  const sample = (count) => {
    const step = Math.max(1, Math.floor(records.length / count));
    return records.map((_r, i) => i).filter((i) => i % step === 0);
  };

  // 1. Every artwork, dark theme, typical window. Uses the cached position after the first hit.
  await resize(1920, 1009);
  for (const i of (quick ? sample(40) : records.map((_r, k) => k))) await check('dark 1920x1009', i, { dark: true }, false);

  // 2. Other themes, window sizes and UI zoom levels, each located from scratch.
  const variants = [
    ['light 1920x1009', 1920, 1009, { dark: false }],
    ['dark inverted 1920x1009', 1920, 1009, { dark: true, inverted: true }],
    ['dark 1280x720', 1280, 720, { dark: true }],
    ['light 1280x720', 1280, 720, { dark: false }],
    ['dark 2560x1400', 2560, 1400, { dark: true }],
    ['dark 2560x1400 zoom 1.25', 2560, 1400, { dark: true, zoom: 1.25 }],
    ['dark 1600x900 zoom 0.9', 1600, 900, { dark: true, zoom: 0.9 }],
    ['dark 1000x800', 1000, 800, { dark: true }],
    ['light 3440x1400', 3440, 1400, { dark: false }],
  ];
  for (const [label, w, h, scene] of variants) {
    await resize(w, h);
    for (const i of sample(quick ? 8 : 30)) await check(label, i, scene, true);
  }

  // 3. Screens that must not produce a match.
  await resize(1920, 1009);
  const negatives = [];
  for (const [label, scene] of [['no dialog', { mode: 'none', dark: true }], ['lobby dark', { mode: 'lobby', dark: true }], ['lobby light', { mode: 'lobby', dark: false }]]) {
    matcher.reset();
    const r = matcher.process(await capture(scene));
    const expected = scene.mode === 'none' ? 'idle' : 'searching';
    if (r.state === expected) passed++;
    else failures.push(`${label}: expected ${expected}, got ${r.state}${r.state === 'match' ? ` ${records[r.index].file} (${r.score.toFixed(2)})` : ''}`);
    negatives.push(`${label}=${r.state}${r.bestScore !== undefined ? ` best ${r.bestScore.toFixed(2)}` : ''}`);
  }

  const pairs = matcher.lookalikes.reduce((n, l) => n + l.length, 0) / 2;
  console.log(`Artworks: ${records.length}; lookalike pairs: ${pairs}`);
  for (let i = 0; i < records.length; i++) {
    for (const j of matcher.lookalikes[i]) if (j > i) console.log(`  lookalike: ${records[i].file} ~ ${records[j].file}`);
  }
  console.log(`Passed ${passed}, failed ${failures.length}; lowest passing score ${minScore.toFixed(3)}; resolved via lookalike ${ambiguous}; slowest frame ${slowest.toFixed(0)} ms`);
  console.log(`Questions read correctly: ${questionChecks - questionMisses} of ${questionChecks}`);
  console.log(`Negative screens: ${negatives.join('; ')}`);
  console.log(`Game data given to the advice: ${dataGaps.length ? `MISSING ${dataGaps.join(', ')}` : 'complete'}`);
  for (const f of failures.slice(0, 40)) console.log(`  FAIL ${f}`);
  return failures.length || dataGaps.length ? 1 : 0;
}

app.whenReady().then(async () => {
  let code = 1;
  try { code = await run(); } catch (err) { console.error(err); }
  app.exit(code);
});
