// Finds the Pop Critique dialog in a captured frame of the game window and
// identifies which artwork it is showing.
//
// Works in both the Electron main process (require) and the renderer (script tag).
//
// How it works:
//   1. The quiz dialog has a solid violet border. Find that rectangle.
//   2. The artwork is a square, centred in the left column of the dialog. Its
//      exact size and height on screen depend on window size and UI zoom, so
//      slide a square window over the column at many sizes and compare a tiny
//      greyscale thumbnail of each against every known artwork.
//   3. Remember where the artwork was found; later frames only re-check that spot.
//
// Comparison is zero-mean normalised correlation, so it ignores brightness and
// contrast, and its absolute value also matches colour-inverted artwork.

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Matcher = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const COARSE = 16;
  const FINE = 32;
  const ACCEPT = 0.72;        // minimum correlation to call it a match
  const LOOKALIKE = 0.93;     // two reference artworks this similar are flagged as lookalikes

  // ---------- small helpers ----------

  function normalize(v) {
    let mean = 0;
    for (let i = 0; i < v.length; i++) mean += v[i];
    mean /= v.length;
    let ss = 0;
    for (let i = 0; i < v.length; i++) { v[i] -= mean; ss += v[i] * v[i]; }
    const std = Math.sqrt(ss / v.length);
    if (std < 4) return false; // flat region: nothing to match
    const inv = 1 / Math.sqrt(ss);
    for (let i = 0; i < v.length; i++) v[i] *= inv;
    return true;
  }

  // Summed-area table of luma over a sub-rectangle of the frame.
  function lumaIntegral(frame, rx0, ry0, rx1, ry1) {
    rx0 = Math.max(0, Math.floor(rx0)); ry0 = Math.max(0, Math.floor(ry0));
    rx1 = Math.min(frame.width, Math.ceil(rx1)); ry1 = Math.min(frame.height, Math.ceil(ry1));
    const W = Math.max(0, rx1 - rx0), H = Math.max(0, ry1 - ry0);
    const I = new Float64Array((W + 1) * (H + 1));
    const d = frame.data, fw = frame.width;
    const wr = frame.bgr ? 29 : 77, wb = frame.bgr ? 77 : 29;
    for (let y = 0; y < H; y++) {
      let row = 0;
      let p = ((ry0 + y) * fw + rx0) * 4;
      const o = (y + 1) * (W + 1), po = y * (W + 1);
      for (let x = 0; x < W; x++, p += 4) {
        row += d[p] * wr + d[p + 1] * 150 + d[p + 2] * wb;
        I[o + x + 1] = I[po + x + 1] + row;
      }
    }
    return { I, W, H, x0: rx0, y0: ry0 };
  }

  // Box-averaged n-by-n thumbnail of the square at (x, y) with side s (frame coordinates).
  function thumb(ii, x, y, s, n, out) {
    const stride = ii.W + 1;
    const xs = new Int32Array(n + 1), ys = new Int32Array(n + 1);
    for (let i = 0; i <= n; i++) {
      xs[i] = Math.round(x + (i * s) / n) - ii.x0;
      ys[i] = Math.round(y + (i * s) / n) - ii.y0;
    }
    if (xs[0] < 0 || ys[0] < 0 || xs[n] > ii.W || ys[n] > ii.H) return false;
    const I = ii.I;
    let k = 0;
    for (let j = 0; j < n; j++) {
      const ya = ys[j] * stride, yb = ys[j + 1] * stride, hgt = ys[j + 1] - ys[j];
      for (let i = 0; i < n; i++) {
        const xa = xs[i], xb = xs[i + 1];
        const area = (xb - xa) * hgt;
        if (area <= 0) return false;
        out[k++] = (I[yb + xb] - I[ya + xb] - I[yb + xa] + I[ya + xa]) / area / 256;
      }
    }
    return true;
  }

  // ---------- reference artwork ----------

  // image: { data (RGBA or BGRA bytes), width, height, bgr }
  function buildRef(image) {
    const ii = lumaIntegral(image, 0, 0, image.width, image.height);
    const fine = new Float32Array(FINE * FINE);
    const side = Math.min(image.width, image.height);
    if (!thumb(ii, 0, 0, side, FINE, fine)) return null;
    const coarse = new Float32Array(COARSE * COARSE);
    const f = FINE / COARSE;
    for (let j = 0; j < COARSE; j++) {
      for (let i = 0; i < COARSE; i++) {
        let sum = 0;
        for (let b = 0; b < f; b++) for (let a = 0; a < f; a++) sum += fine[(j * f + b) * FINE + i * f + a];
        coarse[j * COARSE + i] = sum / (f * f);
      }
    }
    if (!normalize(fine) || !normalize(coarse)) return null;
    return { fine, coarse };
  }

  // ---------- dialog detection ----------

  // The dialog border is Tailwind violet-500, about rgb(142, 81, 255).
  //
  // The frames come from a video capture, which stores colour at half resolution
  // (4:2:0). A 2-pixel border that starts on an odd row or column shares its colour
  // samples with the neighbouring pixels and arrives washed out, around
  // rgb(130, 106, 186). The thresholds are loose enough to accept that too.
  function isViolet(r, g, b) {
    return b >= 150 && r >= 85 && r <= 185 && g >= 35 && g <= 135 && b - r >= 35 && b - g >= 55;
  }

  function findDialog(frame) {
    const d = frame.data, w = frame.width, h = frame.height;
    const ri = frame.bgr ? 2 : 0, bi = frame.bgr ? 0 : 2;
    const minRun = Math.max(200, Math.round(w * 0.12));
    const runs = []; // { y, a, b } longest violet run on each row that has a long one
    for (let y = 0; y < h; y++) {
      const base = y * w * 4;
      let hit = false;
      for (let x = 4; x < w; x += 16) {
        const p = base + x * 4;
        if (isViolet(d[p + ri], d[p + 1], d[p + bi])) { hit = true; break; }
      }
      if (!hit) continue;
      // Longest violet run on this row. Bright content behind the dimmed backdrop can
      // knock a pixel or two out of the border's colour, so short gaps do not end a run.
      const maxGap = 6;
      let bestA = 0, bestLen = 0, start = -1, last = -1;
      for (let x = 0; x <= w; x++) {
        const p = base + x * 4;
        const v = x < w && isViolet(d[p + ri], d[p + 1], d[p + bi]);
        if (v) { if (start < 0) start = x; last = x; } else if (start >= 0 && (x === w || x - last > maxGap)) {
          if (last + 1 - start > bestLen) { bestLen = last + 1 - start; bestA = start; }
          start = -1;
        }
      }
      if (bestLen >= minRun) runs.push({ y, a: bestA, b: bestA + bestLen });
    }
    if (runs.length < 2) return null;
    const tol = Math.max(3, Math.round(w * 0.004));
    // Several violet rectangles can be on screen (the answer buttons form one too);
    // the dialog is the largest one whose left edge is an unbroken violet line.
    let found = null, foundArea = 0;
    for (let t = 0; t < runs.length; t++) {
      const top = runs[t];
      for (let k = runs.length - 1; k > t; k--) {
        const bot = runs[k];
        if (bot.y - top.y < 150) break;
        if (Math.abs(bot.a - top.a) > tol || Math.abs(bot.b - top.b) > tol) continue;
        const area = (top.b - top.a) * (bot.y - top.y);
        if (area <= foundArea) break;
        let violet = 0, total = 0;
        for (let y = top.y; y <= bot.y; y += 2) {
          total++;
          for (let x = Math.max(0, top.a - 2); x < top.a + 4 && x < w; x++) {
            const p = (y * w + x) * 4;
            if (isViolet(d[p + ri], d[p + 1], d[p + bi])) { violet++; break; }
          }
        }
        if (violet / total >= 0.9) {
          found = { x0: top.a, y0: top.y, x1: top.b, y1: bot.y + 1 };
          foundArea = area;
          break;
        }
      }
    }
    return found;
  }

  // ---------- question detection ----------
  //
  // The question is a single centred line of text just above the artwork. Rather than
  // reading the letters, this measures the words: how many there are and how wide each
  // is. The seven question sentences have clearly different word patterns
  // ("Who drew this artwork?" is 4 words, "What rarity is this sketch?" is 5 with a
  // long second word, and so on), and that holds whatever font the game uses.

  const NARROW = new Set([..."iljtfrI.,:;!'’|"]);
  const WIDE = new Set([...'mwMWHAGOQDNU']);
  function wordWeight(word) {
    let sum = 0;
    for (const ch of word) sum += NARROW.has(ch) ? 0.55 : WIDE.has(ch) ? 1.4 : ch >= 'A' && ch <= 'Z' ? 1.2 : 1;
    return sum;
  }

  // questions: { type: sentence } -> [{ type, shares }] where shares are each word's part of the line.
  function questionPatterns(questions) {
    return Object.entries(questions || {}).map(([type, text]) => {
      const weights = text.trim().split(/\s+/).map(wordWeight);
      const total = weights.reduce((a, b) => a + b, 0);
      return { type, shares: weights.map((x) => x / total) };
    });
  }

  // Returns { type, score } or null. rect is the artwork square found by the matcher.
  function readQuestion(frame, dialog, rect, patterns) {
    if (!patterns.length) return null;
    const d = frame.data, fw = frame.width;
    const wr = frame.bgr ? 29 : 77, wb = frame.bgr ? 77 : 29;
    const luma = (x, y) => { const p = (y * fw + x) * 4; return (d[p] * wr + d[p + 1] * 150 + d[p + 2] * wb) >> 8; };
    const w = dialog.x1 - dialog.x0, s = rect.size;
    const xa = Math.round(dialog.x0 + w * 0.03), xb = Math.round(dialog.x1 - w * 0.03);
    // Look at the strip just above the artwork and split it into horizontal bands of
    // "ink". From the artwork upwards these are: the question, the thin timer bar, then
    // the small difficulty/timer labels. The question is the lowest band of text height.
    const yEnd = Math.round(rect.y - s * 0.012);
    const yStart = Math.max(dialog.y0 + 4, Math.round(rect.y - s * 0.24));
    if (yEnd - yStart < 12) return null;
    const bg = luma(dialog.x0 + Math.max(5, Math.round(w * 0.008)), yEnd);
    const inked = (yy) => {
      for (let x = xa; x < xb; x++) if (Math.abs(luma(x, yy) - bg) > 60) return true;
      return false;
    };
    const bands = [];
    let bandStart = -1, blank = 0;
    for (let y = yStart; y <= yEnd + 1; y++) {
      const ink = y <= yEnd && inked(y);
      if (ink) { if (bandStart < 0) bandStart = y; blank = 0; }
      else if (bandStart >= 0 && (++blank > 2 || y > yEnd)) {
        bands.push({ top: bandStart, bottom: y - blank, open: y > yEnd && blank === 1 });
        bandStart = -1; blank = 0;
      }
    }
    let band = null;
    for (let i = bands.length - 1; i >= 0; i--) {
      const hgt = bands[i].bottom - bands[i].top + 1;
      // A band still running at the bottom of the strip is the artwork's own top edge.
      if (bands[i].open || hgt < Math.max(7, s * 0.02) || hgt > s * 0.09) continue;
      band = bands[i];
      break;
    }
    if (!band) return null;
    const yTop = band.top, yBottom = band.bottom;

    // Columns that contain ink, grouped into runs separated by gaps.
    const segs = [];
    let start = -1;
    for (let x = xa; x <= xb; x++) {
      let ink = false;
      if (x < xb) for (let yy = yTop; yy <= yBottom; yy++) if (Math.abs(luma(x, yy) - bg) > 70) { ink = true; break; }
      if (ink) { if (start < 0) start = x; } else if (start >= 0) { segs.push([start, x]); start = -1; }
    }
    if (segs.length < 4) return null;
    if (segs[segs.length - 1][1] - segs[0][0] > (xb - xa) * 0.95) return null; // a bar, not a sentence
    const gaps = [];
    for (let i = 1; i < segs.length; i++) gaps.push({ at: i, size: segs[i][0] - segs[i - 1][1] });
    const bySize = [...gaps].sort((a, b) => b.size - a.size);

    let best = null, second = 0;
    for (const pattern of patterns) {
      const breaks = pattern.shares.length - 1;
      if (breaks > gaps.length) continue;
      // Treat the widest gaps as the spaces between words.
      const cut = new Set(bySize.slice(0, breaks).map((g) => g.at));
      const widths = [];
      let wordStart = segs[0][0];
      for (let i = 1; i <= segs.length; i++) {
        if (i === segs.length || cut.has(i)) {
          widths.push(segs[i - 1][1] - wordStart);
          if (i < segs.length) wordStart = segs[i][0];
        }
      }
      const total = widths.reduce((a, b) => a + b, 0);
      let diff = 0;
      for (let i = 0; i < widths.length; i++) diff += Math.abs(widths[i] / total - pattern.shares[i]);
      let score = 1 - diff / 2;
      // The spaces should stand clear of the gaps between letters.
      if (breaks > 0 && breaks < bySize.length && bySize[breaks - 1].size < bySize[breaks].size * 1.25) score -= 0.25;
      if (!best || score > best.score) { second = best ? best.score : 0; best = { type: pattern.type, score }; }
      else if (score > second) second = score;
    }
    if (!best || best.score < 0.8 || best.score - second < 0.04) return null;
    return best;
  }

  // ---------- matcher ----------

  // options.questions: { type: sentence } from the game's strings; enables question detection.
  function create(refs, options = {}) {
    const patterns = questionPatterns(options.questions);
    const n = refs.length;
    const C2 = COARSE * COARSE, F2 = FINE * FINE;
    const coarseAll = new Float32Array(n * C2);
    const fineAll = new Float32Array(n * F2);
    refs.forEach((r, i) => { coarseAll.set(r.coarse, i * C2); fineAll.set(r.fine, i * F2); });

    const dotFine = (v, i) => {
      let s = 0;
      for (let k = 0, o = i * F2; k < F2; k++) s += v[k] * fineAll[o + k];
      return s;
    };

    // For each artwork, the other artworks that look nearly identical to it.
    const lookalikes = refs.map(() => []);
    for (let i = 0; i < n; i++) {
      const vi = fineAll.subarray(i * F2, (i + 1) * F2);
      for (let j = i + 1; j < n; j++) {
        const s = Math.abs(dotFine(vi, j));
        if (s >= LOOKALIKE) { lookalikes[i].push(j); lookalikes[j].push(i); }
      }
    }

    let cache = null; // { dialog, x, y, s }

    // Scores one square against every artwork. Returns the best two.
    function rank(ii, x, y, s) {
      const v = new Float32Array(F2);
      if (!thumb(ii, x, y, s, FINE, v) || !normalize(v)) return null;
      let best = -1, bestScore = 0, bestSigned = 0, second = -1, secondScore = 0;
      for (let i = 0; i < n; i++) {
        const signed = dotFine(v, i);
        const sc = Math.abs(signed);
        if (sc > bestScore) { second = best; secondScore = bestScore; best = i; bestScore = sc; bestSigned = signed; }
        else if (sc > secondScore) { second = i; secondScore = sc; }
      }
      return { index: best, score: bestScore, inverted: bestSigned < 0, second, secondScore };
    }

    function locate(frame, dialog) {
      const w = dialog.x1 - dialog.x0;
      const sx0 = dialog.x0 + 2, sx1 = dialog.x0 + w * 0.53;
      const sy0 = dialog.y0 + 2, sy1 = dialog.y1 - 2;
      const ii = lumaIntegral(frame, sx0, sy0, sx1, sy1);
      const xc = dialog.x0 + w * 0.256; // centre of the left column
      const v = new Float32Array(C2);
      const top = []; // best few windows from the coarse pass
      const keep = 4;
      for (let s = w * 0.2; s <= w * 0.495; s *= 1.03) {
        if (s > ii.H) break;
        const x = xc - s / 2;
        const step = s / (COARSE * 2);
        for (let y = sy0; y + s <= sy1; y += step) {
          if (!thumb(ii, x, y, s, COARSE, v) || !normalize(v)) continue;
          let bestI = -1, bestS = 0;
          for (let i = 0, o = 0; i < n; i++, o += C2) {
            let dot = 0;
            for (let k = 0; k < C2; k++) dot += v[k] * coarseAll[o + k];
            if (dot < 0) dot = -dot;
            if (dot > bestS) { bestS = dot; bestI = i; }
          }
          if (top.length < keep || bestS > top[top.length - 1].score) {
            top.push({ x, y, s, score: bestS, index: bestI });
            top.sort((a, b) => b.score - a.score);
            if (top.length > keep) top.pop();
          }
        }
      }
      // Refine position and size around each coarse candidate at full thumbnail size.
      let best = null;
      const fv = new Float32Array(F2);
      for (const c of top) {
        for (const ds of [0.97, 0.985, 1, 1.015, 1.03]) {
          const s = c.s * ds;
          const unit = s / 64;
          const cx = c.x + c.s / 2, cy = c.y + c.s / 2;
          for (let dy = -3; dy <= 3; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const x = cx - s / 2 + dx * unit, y = cy - s / 2 + dy * unit;
              if (!thumb(ii, x, y, s, FINE, fv) || !normalize(fv)) continue;
              const sc = Math.abs(dotFine(fv, c.index));
              if (!best || sc > best.score) best = { x, y, s, score: sc };
            }
          }
        }
      }
      if (!best) return null;
      const r = rank(ii, best.x, best.y, best.s);
      return r ? { ...r, x: best.x, y: best.y, s: best.s } : null;
    }

    function describe(r) {
      return {
        index: r.index,
        score: r.score,
        inverted: r.inverted,
        second: r.second,
        secondScore: r.secondScore,
        lookalikes: lookalikes[r.index],
        rect: { x: r.x, y: r.y, size: r.s },
      };
    }

    // frame: { data, width, height, bgr } -> { state: 'idle' | 'searching' | 'match', ... }
    function process(frame) {
      const dialog = findDialog(frame);
      if (!dialog) { cache = null; return { state: 'idle' }; }
      if (cache && Math.abs(cache.dialog.x0 - dialog.x0) <= 2 && Math.abs(cache.dialog.x1 - dialog.x1) <= 2 &&
          Math.abs(cache.dialog.y0 - dialog.y0) <= 2) {
        const m = 3;
        const ii = lumaIntegral(frame, cache.x - m, cache.y - m, cache.x + cache.s + m, cache.y + cache.s + m);
        const r = rank(ii, cache.x, cache.y, cache.s);
        if (r && r.score >= ACCEPT + 0.08) {
          const out = { state: 'match', dialog, fast: true, ...describe({ ...r, x: cache.x, y: cache.y, s: cache.s }) };
          out.question = readQuestion(frame, dialog, out.rect, patterns);
          return out;
        }
      }
      const r = locate(frame, dialog);
      if (!r || r.score < ACCEPT) {
        return { state: 'searching', dialog, bestScore: r ? r.score : 0 };
      }
      cache = { dialog, x: r.x, y: r.y, s: r.s };
      const out = { state: 'match', dialog, fast: false, ...describe(r) };
      out.question = readQuestion(frame, dialog, out.rect, patterns);
      return out;
    }

    return { process, lookalikes, reset: () => { cache = null; } };
  }

  return { create, buildRef, findDialog, ACCEPT };
});
