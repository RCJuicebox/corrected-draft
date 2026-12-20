// Fight outcomes next to the simulator's prediction, so wrong odds show up on their own.
//
// The save has no fight log, only counters, so each save write is compared with the one before:
//   losses  the rise in redrawDeaths, put down to lastEnemyId (the sketch being fought). If that
//           sketch also gained wins between the two saves, the last fight was a win and the
//           loss came from an earlier fight against an unknown sketch: it is not logged.
//   wins    the rise in a sketch's sketchRunVictories. One win can add several victories
//           (extra victories per win, overkill), so wins = rise / (1 + extra victories per win),
//           at least 1. Overkill only happens in lopsided fights, so close fights count right.
// The prediction is the win chance worked out from the save written before those fights.
// Kept on disk (fight-log.json in the helper's data folder) so it builds up across sessions.

const fs = require('fs');

const MAX_ENTRIES = 5000;
const MAX_GAP_MS = 120000; // a longer gap between saves means offline progress: not counted

function createFightTracker({ file, predict }) {
  let log = [];
  try { log = JSON.parse(fs.readFileSync(file, 'utf8')).filter((e) => e && e.id && (e.result === 'win' || e.result === 'loss')); } catch { /* none yet */ }
  // Logs from before that rule: drop a loss logged at the same moment as a win on the same sketch.
  const winAt = new Set(log.filter((e) => e.result === 'win').map((e) => `${e.id}|${e.t}`));
  const cleaned = log.filter((e) => !(e.result === 'loss' && winAt.has(`${e.id}|${e.t}`)));
  const dirtyOnLoad = cleaned.length !== log.length;
  log = cleaned;
  let prev = null;
  let dirty = dirtyOnLoad;

  const snap = (state, mtime) => ({
    state, mtime,
    redraw: Number(state.redrawCount) || 0,
    universe: (state.multiverse || {}).currentUniverseId || null,
    deaths: Number(state.redrawDeaths) || 0,
    wins: { ...(state.sketchRunVictories || {}) },
    enemy: state.lastEnemyId || null,
  });

  // Call with each new save (and its write time). Returns the entries it added.
  function observe(state, mtime, now = Date.now()) {
    if (prev && prev.mtime === mtime) return [];
    const cur = snap(state, mtime);
    const before = prev;
    prev = cur;
    if (!before) return [];
    if (before.redraw !== cur.redraw || before.universe !== cur.universe || mtime - before.mtime > MAX_GAP_MS) return [];
    const perWin = 1 + Math.max(0, Number((state.fundamentals || {}).extraVictoriesPerWin) || 0);
    const added = [];
    const add = (id, result, n) => {
      let p = null, unknown = [];
      try { const r = predict(before.state, id); if (r) { p = r.winRate; unknown = r.unknown || []; } } catch { /* no prediction */ }
      const entry = { t: now, universe: cur.universe, redraw: cur.redraw, id, result, n, p };
      if (unknown.length) entry.unknown = unknown;
      log.push(entry);
      added.push(entry);
    };
    const won = [];
    for (const [id, v] of Object.entries(cur.wins)) {
      const dv = (Number(v) || 0) - (Number(before.wins[id]) || 0);
      if (dv > 0) won.push([id, Math.max(1, Math.round(dv / perWin))]);
    }
    const dDeaths = cur.deaths - before.deaths;
    if (dDeaths > 0 && cur.enemy && !won.some(([id]) => id === cur.enemy)) add(cur.enemy, 'loss', dDeaths);
    for (const [id, n] of won) add(id, 'win', n);
    if (added.length) {
      if (log.length > MAX_ENTRIES) log = log.slice(-MAX_ENTRIES);
      dirty = true;
    }
    return added;
  }

  function flush() {
    if (!dirty) return;
    try { fs.writeFileSync(file, JSON.stringify(log)); dirty = false; } catch { /* kept in memory */ }
  }

  return { observe, flush, entries: () => log };
}

// Per-sketch tallies in one universe: fights, wins, the average predicted chance, and whether
// the two disagree by more than luck explains.
function summarize(entries, universe) {
  const by = new Map();
  for (const e of entries) {
    if (universe && e.universe !== universe) continue;
    let s = by.get(e.id);
    if (!s) by.set(e.id, (s = { id: e.id, wins: 0, losses: 0, pSum: 0, pN: 0, last: 0, unknown: new Set() }));
    if (e.result === 'win') s.wins += e.n; else s.losses += e.n;
    if (typeof e.p === 'number') { s.pSum += e.p * e.n; s.pN += e.n; }
    for (const k of e.unknown || []) s.unknown.add(k);
    s.last = Math.max(s.last, e.t);
  }
  const rows = [];
  for (const s of by.values()) {
    const n = s.wins + s.losses;
    const predicted = s.pN ? s.pSum / s.pN : null;
    const observed = n ? s.wins / n : null;
    // Off when the gap is wider than about two standard deviations of luck, and at least 15 points.
    let off = false;
    if (predicted !== null && n >= 3) {
      const sd = Math.sqrt(Math.max(predicted * (1 - predicted), 0.02) / n);
      off = Math.abs(observed - predicted) > Math.max(0.15, 2 * sd);
    }
    rows.push({ id: s.id, fights: n, wins: s.wins, losses: s.losses, predicted, observed, off, last: s.last, unknown: [...s.unknown] });
  }
  rows.sort((a, b) => (b.off - a.off) || b.fights - a.fights);
  // Calibration over every fight with a prediction: average predicted vs actual wins.
  let pTot = 0, wTot = 0, nTot = 0;
  for (const e of entries) {
    if ((universe && e.universe !== universe) || typeof e.p !== 'number') continue;
    pTot += e.p * e.n; wTot += e.result === 'win' ? e.n : 0; nTot += e.n;
  }
  return { rows, fights: nTot, expectedWins: pTot, actualWins: wTot, since: entries.length ? entries[0].t : null };
}

module.exports = { createFightTracker, summarize };
