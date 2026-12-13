// Runs the matcher on saved screenshots (for example the frames --record writes to debug/).
//
//   npx electron test/replay.js debug/frame-05.png [more.png ...]

const { app, nativeImage } = require('electron');
const path = require('path');
const Matcher = require('../src/matcher');
const { loadData } = require('../src/refs');

app.whenReady().then(() => {
  let code = 0;
  try {
    const { records, refs, questions } = loadData();
    const files = process.argv.slice(2).filter((a) => /\.(png|jpe?g)$/i.test(a));
    for (const file of files) {
      const image = nativeImage.createFromPath(path.resolve(file));
      const { width, height } = image.getSize();
      if (!width) { console.log(`${file}: could not read`); continue; }
      const frame = { data: image.toBitmap(), width, height, bgr: true };
      const matcher = Matcher.create(refs, { questions });
      const t0 = Date.now();
      const r = matcher.process(frame);
      const ms = Date.now() - t0;
      const dialog = r.dialog ? ` dialog=${r.dialog.x0},${r.dialog.y0}-${r.dialog.x1},${r.dialog.y1}` : '';
      if (r.state === 'match') {
        const rec = records[r.index];
        const second = r.second >= 0 ? ` | runner-up ${records[r.second].file} ${r.secondScore.toFixed(3)}` : '';
        console.log(`${path.basename(file)}: MATCH ${rec.file} "${rec.name}" ${r.score.toFixed(3)} question=${r.question ? `${r.question.type} (${r.question.score.toFixed(2)})` : "unknown"}${second} rect=${Math.round(r.rect.x)},${Math.round(r.rect.y)} size=${Math.round(r.rect.size)}${dialog} ${ms}ms`);
      } else {
        console.log(`${path.basename(file)}: ${r.state}${r.bestScore !== undefined ? ` best=${r.bestScore.toFixed(3)}` : ''}${dialog} ${ms}ms`);
      }
    }
  } catch (err) { console.error(err); code = 1; }
  app.exit(code);
});
