// Kill plan for universes where the first win on a sketch removes another one (PA-4). Read-only:
// it only suggests an order and the priorities to set in the game.
//
// Rules it plans around, all from the game's code:
//  - The first win on a sketch in a Redraw removes one other sketch with 0 wins this Redraw and a
//    rarity no higher than the one beaten (redraw.js works out which one). A sketch with a win can
//    no longer be removed, and hiding or guaranteeing a sketch does not protect it.
//  - Auto-challenge fights the visible, unhidden, not-maxed sketch with the lowest priority number
//    (1 first; X never; unset counts as 9), the earliest in the list on a tie. Priorities carry
//    over through Redraws.
//  - Visible: the available sketches in the game's list order, up to the last one with a win this
//    Redraw plus the Lookahead. Removed sketches drop out of that list, which pulls later ones in.
// So unbeaten junk is worth keeping: every 0-win sketch is one more place a removal can land
// instead of on something you want. The plan kills what is worth having in an order whose
// removals land on junk, and only kills junk when that is the way to see further down the list.

const { removedBy } = require('./redraw');

const RANK = { scrap: 0, rough: 1, framed: 2, opus: 3, masterpiece: 4 };
const GLOSSARY_VALUE = { scrap: 0.01, rough: 0.03, framed: 0.1, opus: 0.33, masterpiece: 1 }; // `Mh`
const WEIGHT = { attack: 1, maxHp: 0.6, armor: 0.3 }; // what the plan cares about, ATK most
const FLOOR = { attack: 10, maxHp: 100, armor: 10 }; // stands in for tiny battle stats early in a run
const READY = 0.9; // win chance treated as a sure kill
const WORTH_STATS = 0.03; // value below this is junk (about +3% ATK equivalent)
const WORTH_SIM = 0.05; // in Artist win-rate points: below 5 is within the simulation's noise
const TOOL_SOURCE = 100; // a sketch whose one win buys the Artist tool

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const asSet = (v) => new Set(Array.isArray(v) ? v : v instanceof Set ? [...v] : []);

function decaySum(n, decay) {
  let t = 0;
  for (let k = 0; k < n; k++) t += 1 / (1 + k * decay);
  return t;
}

// `inputs` from strategy.killPlanInputs: { chances, tool }. Null when the universe has no
// first-win removal rule.
function killPlan(state, data, inputs) {
  const universe = (data.universes || []).find((u) => u.id === (state.multiverse || {}).currentUniverseId);
  if (!universe || !(universe.constraints || {}).removeZeroVictorySketchOnFirstVictory) return null;
  const info = new Map((data.sketchInfo || []).map((s) => [s.id, s]));
  const fund = state.fundamentals || {};
  const available = (Array.isArray(state.availableSketches) ? state.availableSketches : []).filter((id) => info.has(id));
  const runWins = { ...(state.sketchRunVictories || {}) };
  const winsForWindow = { ...(state.sketchVictories || {}) };
  const hidden = asSet(state.hiddenSketches);
  const glossary = asSet(state.glossaryUnlocks);
  const priorities = state.sketchPriorities || {};
  const maxPriority = Math.max(1, num(fund.portfolioPriorityMax) || 3);
  const lookahead = Math.max(0, num(fund.lookahead));
  const seed = removalSeedOf(state);
  const chances = inputs.chances || {};
  const tool = inputs.tool || null;

  // A sketch's worth: its stat rewards as a share of your battle stats (each victory's reward
  // decays like currency, so a maxed sketch gives eff × amount), a new Glossary entry (a
  // permanent ATK and HP multiplier, counted double), and its pay toward the Artist tool.
  const eff = decaySum(num(fund.maxVictories) || 190, num(fund.rewardDecay) || 1) * (num((universe.constraints || {}).statRewardMultiplier) || 1);
  const battle = state.battleStats || {};
  const gloss = Math.max(1, num(state.glossaryMultiplier));
  const valueMemo = new Map();
  // With `inputs.values` (strategy's Artist simulation), worth is in win-rate points at the
  // Artist fight target: what a full run of the sketch's rewards adds. Shares of current battle
  // stats overrate anything you have little of early in a run (2,500 Armor next to 190).
  const sim = inputs.values || null;
  const WORTH = sim ? WORTH_SIM : WORTH_STATS;
  const value = (id) => {
    if (valueMemo.has(id)) return valueMemo.get(id);
    const s = info.get(id);
    let v = 0;
    const why = [];
    if (sim) {
      v += sim.pts[id] || 0;
      if (!glossary.has(id) && GLOSSARY_VALUE[s.rarity]) { v += 2 * (GLOSSARY_VALUE[s.rarity] / gloss) * sim.perAtkHp; why.push('new'); }
    }
    for (const r of sim ? [] : s.statRewards || []) {
      const w = WEIGHT[r.stat];
      if (!w || !(r.amount > 0)) continue;
      const share = r.amount * eff / Math.max(num(battle[r.stat]), FLOOR[r.stat]);
      v += w * share;
    }
    if (!sim && !glossary.has(id) && GLOSSARY_VALUE[s.rarity]) {
      v += 2 * (GLOSSARY_VALUE[s.rarity] / gloss) * (WEIGHT.attack + WEIGHT.maxHp);
      why.push('new');
    }
    if (tool && tool.pay[id]) {
      const p = tool.pay[id];
      if (p.winLog >= tool.gapLog) { v += TOOL_SOURCE; why.push('tool'); } else v += 3 * Math.min(1, Math.pow(10, p.totalLog - tool.gapLog));
    }
    const out = { v, why };
    valueMemo.set(id, out);
    return out;
  };
  const describe = (id) => {
    const s = info.get(id);
    const val = value(id);
    return {
      id, name: s.name, rarity: s.rarity,
      gains: (s.statRewards || []).map((g) => ({ stat: g.stat, amount: g.amount })),
      value: val.v, isNew: val.why.includes('new'), toolSource: val.why.includes('tool'),
      chance: typeof chances[id] === 'number' ? chances[id] : null,
      hidden: hidden.has(id),
      priority: Object.prototype.hasOwnProperty.call(priorities, id) ? priorities[id] : null,
    };
  };

  // Walk forward: each step is the kill with the best worth minus the worth of what it removes.
  const order = (data.sketchInfo || []).map((s) => s.id);
  let pool = available.slice(); // the save's order, which the removal pick walks
  const wins = { ...runWins };
  const steps = [];
  const held = new Map();
  const ready = (id) => (chances[id] || 0) >= READY;
  const keep = (id) => value(id).v >= WORTH;
  const visibleNow = () => {
    const listed = order.filter((id) => pool.includes(id));
    let last = -1;
    listed.forEach((id, i) => { if ((winsForWindow[id] || 0) > 0) last = i; });
    return { listed, end: Math.min(listed.length, last + 1 + lookahead), last };
  };
  for (let guard = 0; guard < 200; guard++) {
    const { listed, end, last } = visibleNow();
    const vis = new Set(listed.slice(0, end));
    const open = pool.filter((id) => !((wins[id] || 0) > 0) && vis.has(id) && ready(id));
    const cost = (id) => {
      const gone = removedBy(pool, wins, id, seed, info);
      return { gone, c: gone ? value(gone).v : 0 };
    };
    let best = null;
    for (const id of open.filter(keep)) {
      const { gone, c } = cost(id);
      const gain = value(id).v;
      if (c >= gain * 0.5 && c >= WORTH) { held.set(id, gone); continue; }
      const net = gain - c;
      if (!best || net > best.net) best = { id, gone, net, kind: 'keep' };
    }
    if (!best) {
      // Nothing worth having is open: kill the cheapest sketch that shows more of the list, if
      // anything worth having is waiting past the edge.
      const beyond = listed.slice(end).filter((id) => !((wins[id] || 0) > 0) && keep(id));
      if (beyond.length) {
        for (const id of open) {
          const i = listed.indexOf(id);
          if (i <= last) continue; // would not move the edge
          const { gone, c } = cost(id);
          if (c >= WORTH) continue;
          const reveals = Math.min(listed.length, i + 1 + lookahead) - end;
          if (reveals <= 0) continue;
          // Fewer reveals beat a riskier rarity: a Frame's first win can remove any Frame.
          const score = reveals - c * 100 - RANK[info.get(id).rarity] * 3;
          if (!best || score > best.score) best = { id, gone, score, kind: 'stone', reveals };
        }
      }
    }
    if (!best) break;
    held.delete(best.id);
    steps.push({ ...describe(best.id), kind: best.kind, removes: best.gone ? describe(best.gone) : null, reveals: best.reveals || 0 });
    wins[best.id] = 1;
    winsForWindow[best.id] = 1;
    if (best.gone) pool = pool.filter((id) => id !== best.gone);
  }

  // Everything still unbeaten after the plan: worth having but not winnable yet, held back, or junk.
  const planned = new Set(steps.map((s) => s.id));
  const removedInPlan = new Set(steps.filter((s) => s.removes).map((s) => s.removes.id));
  const unbeaten = available.filter((id) => !((runWins[id] || 0) > 0));
  const later = unbeaten.filter((id) => !planned.has(id) && !removedInPlan.has(id) && keep(id) && !held.has(id))
    .map(describe).sort((a, b) => b.value - a.value);
  const holds = [...held.entries()].filter(([id]) => !planned.has(id) && !removedInPlan.has(id))
    .map(([id, gone]) => ({ ...describe(id), removes: gone ? describe(gone) : null }));
  const junk = unbeaten.filter((id) => !planned.has(id) && !keep(id));

  // Priorities: the first planned kills get 1, 2, 3… in order (auto-challenge farms each to the
  // cap before the next, so the order holds); a tool source waits at the last number; every
  // other unbeaten sketch goes to X so auto-challenge can't give it a first win.
  const want = new Map();
  steps.slice(0, Math.max(1, maxPriority - 1)).forEach((s, i) => want.set(s.id, i + 1));
  for (const id of unbeaten) {
    if (want.has(id)) continue;
    if (value(id).why.includes('tool')) { want.set(id, maxPriority); continue; }
    // X only where it matters: auto-challenge already skips hidden sketches, and one you can't
    // win yet can't take a first win (the plan is redone after every save, so it comes up then).
    if (!hidden.has(id) && !planned.has(id) && (chances[id] || 0) >= 0.01) want.set(id, 0);
  }
  const label = (p) => (p === null || p === undefined ? 'unset' : p === 0 ? 'X' : String(p));
  const changes = [...want.entries()]
    .filter(([id, p]) => (priorities[id] === undefined ? 9 : priorities[id]) !== p)
    .map(([id, p]) => ({ id, name: info.get(id).name, rarity: info.get(id).rarity, from: label(priorities[id]), to: label(p), hidden: hidden.has(id) }))
    // Frames first: only a Frame's first win can remove a Frame (Mega Pan, say).
    .sort((a, b) => RANK[b.rarity] - RANK[a.rarity]);

  return {
    steps, holds, later: later.map((l) => ({ ...l, atRisk: rarityThreat(l, steps) })), junkCount: junk.length,
    changes, maxPriority, tool: tool ? { cur: tool.cur, brush: tool.brush } : null, softcap: inputs.softcap || null,
    unbeaten: unbeaten.length, measuring: sim ? sim.left : 0, scored: sim ? 'artist' : 'stats', worth: WORTH,
  };
}

// Whether any planned first win could still land on this sketch (same or higher rarity).
function rarityThreat(sketch, steps) {
  return steps.some((s) => RANK[s.rarity] >= RANK[sketch.rarity]);
}

function removalSeedOf(state) {
  const a = state.sketchRemovalSeed;
  if (typeof a === 'number' && Number.isInteger(a) && a >= 0 && a <= 4294967295) return a;
  // Same fallback as redraw.js (hash of universe and Redraw) when the save has no valid seed.
  const fnv = (text, h = 2166136261) => { for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0; };
  const mv = state.multiverse || {};
  return fnv(`${mv.currentUniverseId || ''}:${mv.totalReincarnations || 0}:${state.redrawCount || 0}:${state.lastRedrawTime || 0}`);
}

module.exports = { killPlan };
