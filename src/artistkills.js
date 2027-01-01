// Your ATK and HP when each universe's Artist died, for the Universe records table.
//
// The save keeps your highest QE and your lowest-QE win per universe, but not your stats at the win,
// so each save write is watched for the moment currentUniverseArtistDefeated turns true. The stats
// come from the saves on either side of it (about 10 s apart), the higher of the two: shopping just
// before the last try only shows in the later one, and the game resets Meditation buffs at the win.
// One entry per visit to a universe. A win the helper wasn't running for is left out rather than
// logged with the stats you grew to afterwards.
// Kept on disk (artist-kills.json in the helper's data folder). The save itself is only read.

const fs = require('fs');

const MAX_GAP_MS = 120000; // an older "before" save may be far below your stats at the win
const FRESH_S = 60; // how long after the win your current stats still stand for it
const MAX_ENTRIES = 2000;

function createKillTracker({ file, lg }) {
  let log = [];
  try { log = JSON.parse(fs.readFileSync(file, 'utf8')).filter((e) => e && e.universe && Number.isFinite(e.atkLog) && Number.isFinite(e.hpLog)); } catch { /* none yet */ }
  let prev = null;

  const snap = (state, mtime) => {
    const mv = state.multiverse || {}, stats = mv.currentUniverseStats || {}, me = state.playerStats || {};
    const runS = (Number(state.activeTime) || 0) + (Number(state.offlineTime) || 0);
    return {
      mtime, runS,
      universe: mv.currentUniverseId || null,
      visit: Number(mv.currentUniverseStartedAt) || null,
      defeated: Boolean(mv.currentUniverseArtistDefeated),
      // Seconds since the win, by the game's own clock for this universe.
      sinceWin: typeof mv.currentUniverseClearTime === 'number'
        ? (Number(stats.activeTime) || 0) + (Number(stats.offlineTime) || 0) + runS - mv.currentUniverseClearTime : Infinity,
      atkLog: lg(me.attack), hpLog: lg(me.maxHp), qeLog: lg(state.totalQuintessenceGained),
    };
  };

  // Call with each new save (and its write time). Returns the entry it added, or null.
  function observe(state, mtime) {
    if (prev && prev.mtime === mtime) return null;
    const cur = snap(state, mtime);
    const before = prev;
    prev = cur;
    if (!cur.defeated || !cur.universe) return null;
    if (log.some((e) => e.universe === cur.universe && e.visit === cur.visit)) return null;
    const sources = [];
    if (before && !before.defeated && before.universe === cur.universe && before.visit === cur.visit && mtime - before.mtime <= MAX_GAP_MS) sources.push(before);
    // A run shorter than the time since the win means you have Redrawn, which reset your stats.
    if (cur.sinceWin <= FRESH_S && cur.runS >= cur.sinceWin) sources.push(cur);
    if (!sources.length) return null;
    const entry = { t: mtime, universe: cur.universe, visit: cur.visit,
      atkLog: Math.max(...sources.map((s) => s.atkLog)), hpLog: Math.max(...sources.map((s) => s.hpLog)), qeLog: sources[0].qeLog };
    if (!Number.isFinite(entry.atkLog) || !Number.isFinite(entry.hpLog)) return null;
    log.push(entry);
    if (log.length > MAX_ENTRIES) log = log.slice(-MAX_ENTRIES);
    try { fs.writeFileSync(file, JSON.stringify(log)); } catch { /* kept in memory */ }
    return entry;
  }

  return { observe, entries: () => log };
}

module.exports = { createKillTracker };
