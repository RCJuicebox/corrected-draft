// Redraw tab: the Rough-and-up sketches rolled in the current Redraw, read from the save.
// Read-only, like everything else the helper takes from the save.

const RARITIES = ['rough', 'framed', 'opus', 'masterpiece'];

// The Paragons sit outside the rarity order the game uses for spawn odds (`Sn` in its code).
const PARAGONS = new Set(['nascent_paragon', 'awakened_paragon', 'transcendent_paragon', 'the_false_paragon']);

const asSet = (v) => new Set(Array.isArray(v) ? v : v instanceof Set ? [...v] : []);

function redrawList(state, sketchInfo) {
  const info = new Map(sketchInfo.map((s) => [s.id, s]));
  const unlocked = asSet(state.glossaryUnlocks);
  const unscrambled = asSet(state.unscrambledGlossaryItems);
  const encountered = asSet(state.encounteredGlossaryItems);
  const guaranteed = asSet(state.guaranteedSketchIds);
  const bonus = asSet(state.bonusSketchIds);
  const hidden = asSet(state.hiddenSketches);
  const runWins = state.sketchRunVictories || {};
  const maxVictories = Number((state.fundamentals || {}).maxVictories) || 0;
  const chances = state.rarityChances || {};
  const rolled = asSet(state.availableSketches);

  const groups = RARITIES.map((rarity) => {
    const order = sketchInfo.filter((s) => s.rarity === rarity && !PARAGONS.has(s.id)).map((s) => s.id);
    const place = new Map(order.map((id, i) => [id, i]));
    let furthest = -1;
    order.forEach((id, i) => { if (unlocked.has(id)) furthest = i; });
    const chance = Number(chances[rarity]) || 0;

    const sketches = [...rolled]
      .filter((id) => info.has(id) && info.get(id).rarity === rarity)
      .map((id) => {
        const p = place.has(id) ? place.get(id) : null;
        return {
          id,
          name: info.get(id).name,
          place: p === null ? null : p + 1, // 1-based, as a player would count
          isNew: !unlocked.has(id),
          seen: unscrambled.has(id) ? 'unscrambled' : encountered.has(id) ? 'encountered' : 'never',
          guaranteed: guaranteed.has(id),
          bonus: bonus.has(id),
          hidden: hidden.has(id),
          wins: Number(runWins[id]) || 0,
        };
      })
      .sort((a, b) => (a.place ?? -1) - (b.place ?? -1));

    return {
      rarity,
      chance,
      total: order.length,
      unlockedCount: order.filter((id) => unlocked.has(id)).length,
      furthest: furthest < 0 ? null : { place: furthest + 1, name: info.get(order[furthest]).name },
      sketches,
    };
  });

  return {
    redrawCount: Number(state.redrawCount) || 0,
    maxVictories,
    scrapCount: [...rolled].filter((id) => info.has(id) && info.get(id).rarity === 'scrap').length,
    groups,
  };
}

// ---------- First-win removals ----------
// In universes with the removeZeroVictorySketchOnFirstVictory constraint, the first win on a sketch
// in a Redraw removes one other sketch: one with no wins this Redraw and a rarity no higher than
// the one beaten. The game picks it by walking the available list with a random stream seeded
// from the beaten sketch's id and the save's sketchRemovalSeed (Fp/xu/At in its code), so the
// pick is fixed for a given list and can be worked out here. It changes after every first win.
const RANK = { scrap: 0, rough: 1, framed: 2, opus: 3, masterpiece: 4 };
const fnv = (text, h = 2166136261) => {
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
};
const mulberry = (seed) => () => {
  seed = seed + 1831565813 | 0;
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
  t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
};
// The game falls back to a hash of the universe and Redraw when the save has no valid seed.
function removalSeed(state) {
  const a = state.sketchRemovalSeed;
  if (typeof a === 'number' && Number.isInteger(a) && a >= 0 && a <= 4294967295) return a;
  const mv = state.multiverse || {};
  return fnv(`${mv.currentUniverseId || ''}:${mv.totalReincarnations || 0}:${state.redrawCount || 0}:${state.lastRedrawTime || 0}`);
}

function removedBy(available, wins, beaten, seed, info) {
  const limit = RANK[(info.get(beaten) || {}).rarity];
  if (limit === undefined) return null;
  const next = mulberry(fnv(beaten, seed));
  let pick = null, count = 0;
  for (const id of available) {
    if (id === beaten || (wins[id] || 0) > 0) continue;
    const r = RANK[(info.get(id) || {}).rarity];
    if (r === undefined || r > limit) continue;
    count += 1;
    if (next() * count < 1) pick = id;
  }
  return pick;
}

// Stats you would want a sketch for (ATK, HP, Armor); the rest are shown but not flagged.
const KEY_STATS = new Set(['attack', 'maxHp', 'armor']);

// Every sketch not yet beaten this Redraw, with what its first win would remove. Null when the
// current universe has no such rule. `chances` maps id to your win chance (optional).
function firstWinRemovals(state, data, chances = {}) {
  const universe = (data.universes || []).find((u) => u.id === ((state.multiverse || {}).currentUniverseId));
  if (!universe || !(universe.constraints || {}).removeZeroVictorySketchOnFirstVictory) return null;
  const info = new Map((data.sketchInfo || []).map((s) => [s.id, s]));
  const place = new Map();
  for (const rarity of Object.keys(RANK)) {
    (data.sketchInfo || []).filter((s) => s.rarity === rarity && !PARAGONS.has(s.id)).forEach((s, i) => place.set(s.id, i + 1));
  }
  const available = Array.isArray(state.availableSketches) ? state.availableSketches : [];
  const wins = state.sketchRunVictories || {};
  const hidden = asSet(state.hiddenSketches);
  const seed = removalSeed(state);
  const describe = (id) => {
    const s = info.get(id) || {};
    const gains = (s.statRewards || []).map((g) => ({ stat: g.stat, amount: g.amount }));
    return {
      id, name: s.name || id, rarity: s.rarity || '', place: place.get(id) || null,
      gains, key: gains.some((g) => KEY_STATS.has(g.stat)), hidden: hidden.has(id),
      chance: typeof chances[id] === 'number' ? chances[id] : null,
    };
  };
  const rows = available.filter((id) => info.has(id) && !((wins[id] || 0) > 0)).map((id) => {
    const removes = removedBy(available, wins, id, seed, info);
    return { ...describe(id), removes: removes ? describe(removes) : null };
  });
  rows.sort((a, b) => (b.key - a.key) || (RANK[a.rarity] - RANK[b.rarity]) || ((a.place || 0) - (b.place || 0)));
  return {
    removedSoFar: (state.sketchesRemovedByFirstVictory || []).length,
    rows,
  };
}

// ---------- Creative Pivot ----------
// The game picks the replacements when it Redraws, before the tool is even bought: up to two per
// rarity, in preSelectedPivotSketches. A swap takes the first one still valid (not in the Gallery,
// banished or retired) and only rolls at random when none is left (useSketchSwapper in its code).
// Universes with creativePivotHigherRarityChance take the next rarity's pick instead.
const PIVOT_ORDER = ['scrap', 'rough', 'framed', 'opus', 'masterpiece'];

// What Creative Pivot would swap to now, one row per rarity it works on. Null when the save has no
// picks and the tool isn't unlocked.
function pivotPlan(state, data) {
  const picks = state.preSelectedPivotSketches || {};
  const unlocked = Boolean(state.sketchSwapperUnlocked);
  if (!unlocked && !Object.values(picks).some((x) => Array.isArray(x) && x.length)) return null;
  const mv = state.multiverse || {};
  const universe = (data.universes || []).find((u) => u.id === mv.currentUniverseId);
  const cons = (universe && universe.constraints) || {};
  const fund = state.fundamentals || {};
  const info = new Map((data.sketchInfo || []).map((s) => [s.id, s]));
  const glossary = asSet(state.glossaryUnlocks);
  const inGallery = asSet(state.availableSketches);
  const gone = new Set([...asSet(state.redrawBanishedSketchIds), ...(cons.retireMaxedSketches ? asSet(mv.retiredSketchIds) : [])]);
  const swapped = asSet(state.swappedSketchIds);
  const kept = new Set([...asSet(state.guaranteedSketchIds), ...asSet(state.bonusSketchIds), ...swapped, ...PARAGONS]);
  const wins = state.sketchVictories || state.sketchRunVictories || {};
  const upChance = Number(cons.creativePivotHigherRarityChance) || 0;
  const usesLeft = Math.max(0, 1 + (Number(fund.swapperUses) || 0) - swapped.size);
  const off = new Set(cons.disabledRarities || []);

  const works = PIVOT_ORDER.filter((r) => !off.has(r)
    && (r !== 'scrap' || upChance > 0 || (cons.scrapRarityChance ?? 100) < 100)
    && (r !== 'masterpiece' || fund.masterpieceSwapper));
  const valid = (r) => (picks[r] || []).filter((id) => info.has(id) && !inGallery.has(id) && !gone.has(id));
  const left = (r) => (data.sketchInfo || []).some((s) => s.rarity === r && !PARAGONS.has(s.id) && !inGallery.has(s.id) && !gone.has(s.id));
  const rows = works.map((from) => {
    const next = PIVOT_ORDER[PIVOT_ORDER.indexOf(from) + 1];
    const to = upChance >= 1 && next && !off.has(next) && left(next) ? next : from;
    const order = (data.sketchInfo || []).filter((s) => s.rarity === to && !PARAGONS.has(s.id)).map((s) => s.id);
    return {
      from, to,
      swappable: [...inGallery].filter((id) => info.has(id) && info.get(id).rarity === from && !kept.has(id) && !((wins[id] || 0) > 0)).length,
      available: left(to),
      picks: valid(to).map((id) => ({
        id, name: info.get(id).name, place: order.indexOf(id) + 1 || null, isNew: !glossary.has(id),
        gains: (info.get(id).statRewards || []).map((g) => ({ stat: g.stat, amount: g.amount })),
      })),
    };
  });
  return { unlocked, usesLeft, upChance, rows };
}

module.exports = { redrawList, firstWinRemovals, removedBy, pivotPlan };
