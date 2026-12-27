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
const TRY = 0.02; // below READY but at least this: worth attempts once the sure kills are done (a loss costs only time)
const WORTH_STATS = 0.03; // value below this is junk (about +3% ATK equivalent)
const WORTH_SIM = 0.05; // in Artist win-rate points: below 5 is within the simulation's noise
const FILL = 0.002; // least worth of a sure kill taken once the ones worth having are done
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
  // Presets to wear by hand (strategy.brushSwap), without the worth they were weighed by.
  const swaps = inputs.swaps || {};
  const brushOf = (id) => { const w = swaps[id]; if (!w) return null; const { c, ...rest } = w; return rest; };

  // A sketch's worth: its stat rewards as a share of your battle stats (each victory's reward
  // decays like currency, so a maxed sketch gives eff × amount), a new Glossary entry (a
  // permanent ATK and HP multiplier, counted double), and its pay toward the Artist tool.
  const eff = decaySum(num(fund.maxVictories) || 190, num(fund.rewardDecay) || 1) * (num((universe.constraints || {}).statRewardMultiplier) || 1);
  const battle = state.battleStats || {};
  const gloss = Math.max(1, num(state.glossaryMultiplier));
  const valueMemo = new Map();
  const added = { attack: 0, maxHp: 0 }; // battle ATK and HP the planned kills bring
  // With `inputs.values` (strategy's Artist simulation), worth is in win-rate points at the
  // Artist fight target: what a full run of the sketch's rewards adds. Shares of current battle
  // stats overrate anything you have little of early in a run (2,500 Armor next to 190).
  const sim = inputs.values || null;
  const WORTH = sim ? WORTH_SIM : WORTH_STATS;
  // Plus what it does for this run's own ATK and HP (`inputs.growth`), which shrinks as the plan's
  // earlier kills bring some.
  const grow = (id) => (sim && inputs.growth ? inputs.growth(id, added) : null);
  const value = (id) => {
    const b = baseValue(id), g = grow(id);
    return g ? { ...b, v: b.v + g.pts } : b;
  };
  const baseValue = (id) => {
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
    // Concept milestones it pays this run (QE), in the same points.
    const cp = (inputs.concepts || {})[id];
    if (cp && cp.pts > 0) { v += cp.pts * (sim ? 1 : WORTH_STATS / WORTH_SIM); why.push(...cp.what); }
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
    const val = value(id), g = grow(id);
    return {
      id, name: s.name, rarity: s.rarity, raises: g ? { atk: g.atk, hp: g.hp } : null,
      gains: (s.statRewards || []).map((g) => ({ stat: g.stat, amount: g.amount })),
      value: val.v, isNew: val.why.includes('new'), toolSource: val.why.includes('tool'), qe: val.why.filter((w) => / M\d+$/.test(w)),
      chance: typeof chances[id] === 'number' ? chances[id] : null,
      hidden: hidden.has(id),
      priority: Object.prototype.hasOwnProperty.call(priorities, id) ? priorities[id] : null,
      brush: brushOf(id),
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
  const tooCostly = (gain, c) => c >= gain * 0.5 && c >= WORTH;
  const visibleNow = () => {
    const listed = order.filter((id) => pool.includes(id));
    let last = -1;
    listed.forEach((id, i) => { if ((winsForWindow[id] || 0) > 0) last = i; });
    return { listed, end: Math.min(listed.length, last + 1 + lookahead), last };
  };
  // Whether this run can still get to a sketch: you have a chance at it, or would with more ATK and
  // HP. One that needs something else is not worth protecting.
  const reachMemo = new Map();
  const reachable = (id) => {
    if ((chances[id] || 0) >= TRY || !inputs.need) return true;
    if (!reachMemo.has(id)) reachMemo.set(id, inputs.need(id) !== null);
    return reachMemo.get(id);
  };
  const maxWins = num(fund.maxVictories) || 190;
  const stillPaying = available.some((id) => (runWins[id] || 0) > 0 && runWins[id] < maxWins);
  for (let guard = 0; guard < 200; guard++) {
    const { listed, end, last } = visibleNow();
    const vis = new Set(listed.slice(0, end));
    const open = pool.filter((id) => !((wins[id] || 0) > 0) && vis.has(id) && ready(id));
    const cost = (id) => {
      const gone = removedBy(pool, wins, id, seed, info);
      return { gone, c: gone ? value(gone).v : 0 };
    };
    let best = null;
    const blocked = []; // worth having and winnable, but held back by what the first win removes
    for (const id of open.filter(keep)) {
      const { gone, c } = cost(id);
      const gain = value(id).v;
      if (tooCostly(gain, c)) { held.set(id, gone); blocked.push({ id, gone, net: gain - c }); continue; }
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
    if (!best && blocked.length) {
      // Every kill worth having would cost something worth having. A junk first win that removes
      // junk redraws the picks: take the one that frees the most.
      for (const id of open.filter((x) => !keep(x))) {
        const { gone, c } = cost(id);
        if (c >= WORTH) continue;
        const pool2 = gone ? pool.filter((x) => x !== gone) : pool;
        const wins2 = { ...wins, [id]: 1 };
        let score = 0, frees = null, top = 0;
        for (const b of blocked) {
          const g2 = removedBy(pool2, wins2, b.id, seed, info);
          const c2 = g2 ? value(g2).v : 0, gain = value(b.id).v;
          if (tooCostly(gain, c2)) continue;
          score += gain - c2;
          if (gain - c2 > top) { top = gain - c2; frees = b.id; }
        }
        if (frees && (!best || score - c > best.score)) best = { id, gone, score: score - c, kind: 'free', frees };
      }
      // Otherwise take the loss where the kill is still worth more than what it removes.
      if (!best) {
        for (const b of blocked) if (b.net > 0 && (!best || b.net > best.net)) best = { ...b, kind: 'loss' };
      }
      // Nothing beaten yet that still pays, so waiting can't raise your stats: take the smallest loss.
      if (!best && !steps.length && !stillPaying) {
        for (const id of open) {
          const { gone, c } = cost(id);
          const net = value(id).v - c;
          if (!best || net > best.net) best = { id, gone, net, kind: 'least' };
        }
      }
    }
    if (!best) {
      // The big ones are done. A sure win that still adds something costs only time, so take those
      // too, most first, unless its first win would remove something worth more.
      for (const id of open) {
        const { gone } = cost(id);
        const gain = value(id).v;
        const c = gone && reachable(gone) ? value(gone).v : 0;
        if (gain < FILL || gain <= c) continue;
        if (!best || gain - c > best.net) best = { id, gone, net: gain - c, kind: 'fill' };
      }
    }
    if (!best) {
      // Long shots, last: losses cost nothing but time, so any real chance beats leaving it. The
      // most worth per attempt first.
      for (const id of pool) {
        const p = chances[id] || 0;
        if ((wins[id] || 0) > 0 || !vis.has(id) || p < TRY || p >= READY || !keep(id)) continue;
        const { gone, c } = cost(id);
        const gain = value(id).v;
        if (tooCostly(gain, c) && gain <= c) { held.set(id, gone); continue; }
        const score = p * (gain - c);
        if (!best || score > best.score) best = { id, gone, score, kind: 'try' };
      }
    }
    if (!best) break;
    held.delete(best.id);
    steps.push({ ...describe(best.id), kind: best.kind, removes: best.gone ? describe(best.gone) : null, reveals: best.reveals || 0, frees: best.frees ? info.get(best.frees).name : null });
    const g = grow(best.id);
    if (g) { added.attack += g.gain.attack; added.maxHp += g.gain.maxHp; }
    wins[best.id] = 1;
    winsForWindow[best.id] = 1;
    if (best.gone) pool = pool.filter((id) => id !== best.gone);
  }

  // Everything still unbeaten after the plan: worth having but not winnable yet, held back, or junk.
  const planned = new Set(steps.map((s) => s.id));
  const removedInPlan = new Set(steps.filter((s) => s.removes).map((s) => s.removes.id));
  const unbeaten = available.filter((id) => !((runWins[id] || 0) > 0));
  // The Gallery as it will be after the plan: a sketch past its end can't be fought yet.
  const { listed, end } = visibleNow();
  const shown = new Set(listed.slice(0, end));
  const later = unbeaten.filter((id) => !planned.has(id) && !removedInPlan.has(id) && keep(id) && !held.has(id))
    .map((id) => ({ ...describe(id), shown: shown.has(id) })).sort((a, b) => b.value - a.value);
  // What the ones listed are short of: how many times your ATK and HP would win them.
  if (inputs.need) for (const l of later.slice(0, 6)) if ((l.chance || 0) < TRY) l.need = inputs.need(l.id);
  const holds = [...held.entries()].filter(([id]) => !planned.has(id) && !removedInPlan.has(id))
    .map(([id, gone]) => {
      const removes = gone ? describe(gone) : null;
      // What ends the wait: a win on the sketch at risk, which has to be shown and winnable first.
      // `held`: that sketch is waiting too, so any other first win is what moves the pick.
      const until = !gone ? null : !shown.has(gone) ? 'shown' : held.has(gone) ? 'held' : 'win';
      return { ...describe(id), removes, until };
    });
  const junk = unbeaten.filter((id) => !planned.has(id) && !keep(id));
  // Beaten sketches still paying (fought before new first wins) that want a brush by hand.
  const farming = available.filter((id) => (runWins[id] || 0) > 0 && runWins[id] < maxWins && !hidden.has(id) && swaps[id])
    .map((id) => ({ ...describe(id), wins: runWins[id] }));

  // Priorities: the plan changes after every kill, so it doesn't juggle 1–5 and X. Every planned
  // kill goes to 1 and the rest stays as you have it; the plan is redone after every save.
  const label = (p) => (p === null || p === undefined ? 'unset' : p === 0 ? 'X' : String(p));
  // A long shot only goes to 1 when it is the next thing to fight, one at a time: at the same
  // number it would take turns away from the sure kills.
  // Fills go to 1 a few at a time too, once nothing better is planned.
  const main = steps.filter((s) => s.kind !== 'try' && s.kind !== 'fill');
  const fills = steps.filter((s) => s.kind === 'fill');
  // One kill that doubles your ATK or HP goes alone: on a tie the game fights the earliest in the
  // Gallery, which would leave it for last, and the rest go faster after it.
  const lead = main.length && main[0].raises && Math.max(main[0].raises.atk, main[0].raises.hp) >= 2 ? main[0] : null;
  const next = lead ? [lead] : main.length ? main : fills.length ? fills.slice(0, 5) : stillPaying ? [] : steps.slice(0, 1);
  const changes = next.filter((s) => priorities[s.id] !== 1)
    .map((s) => ({ id: s.id, name: info.get(s.id).name, rarity: info.get(s.id).rarity, from: label(priorities[s.id]), to: '1', hidden: hidden.has(s.id) }));

  return {
    brushes: inputs.brushes || null, steps, holds, farming, later: later.map((l) => ({ ...l, atRisk: rarityThreat(l, steps) })), junkCount: junk.length,
    changes, lead: lead ? lead.id : null, stillPaying, maxPriority, tool: tool ? { cur: tool.cur, brush: tool.brush } : null, softcap: inputs.softcap || null,
    unbeaten: unbeaten.length, measuring: sim ? sim.left : 0, scored: sim ? 'artist' : 'stats', against: (sim && sim.against) || 'against the Artist', worth: WORTH,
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
