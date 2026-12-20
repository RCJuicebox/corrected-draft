// QE brush plan up to a chosen reset.
//
// Simulates the game's Concept chain and QE gain for a brush schedule, using the game's own
// formulas (its `ks` / `Tu` functions), and searches for the schedule that leaves the most QE
// at the reset. Read-only: it only uses numbers from the save.
//
// The chain, per second of game time (real seconds × Time Acceleration):
//   Concepts[i-1]' = k[i] · brush(concept:i) · Concepts[i]     for each running link i ≥ 1
//   raw QE'        = kq   · brush(qe)        · Concepts[0]     (Graphite Concepts make QE)
// k[i] = Milestone factor × (1 + Concept Boost %) × (universe bonus + recycled bonus)
//        × victory boost × 10 in easy mode. Pending QE grows by raw QE divided by the softcap
// divisor of the tier it is in, which never changes which schedule is best, so the search
// maximises raw QE and the softcap is only applied to the numbers shown.
//
// A brush (or two with the second hand) is constant over each step, which makes one step an
// exact linear map: the chain matrix is a single superdiagonal, so exp(A·h) has a closed form.
// The search is coordinate ascent over the steps (forward with the state, backward with the
// costate), which improves the plan with every change and stops at a schedule no single
// step can improve.

const ln10 = Math.log(10);

function lg(v) {
  if (v === null || v === undefined) return -Infinity;
  if (typeof v === 'number') return v > 0 ? Math.log10(v) : -Infinity;
  const s = String(v).trim();
  const n = Number(s);
  if (Number.isFinite(n)) return n > 0 ? Math.log10(n) : -Infinity;
  const m = /^([\d.]+)e\+?(-?\d+)$/i.exec(s);
  return m && Number(m[1]) > 0 ? Math.log10(Number(m[1])) + Number(m[2]) : -Infinity;
}

// Concept Milestone factor (`Xn`): ×1e3 for M2–M4, ×1e6 for M5–M7, ×1e9 for M8–M10, ×1e12 at M11.
function milestoneLog(m) {
  let l = 0;
  for (let n = 2; n <= m; n++) l += n <= 4 ? 3 : n <= 7 ? 6 : n <= 10 ? 9 : n === 11 ? 12 : 0;
  return l;
}

// Universe Concept production bonuses (`yn`), and the Rarity Victory boosts (`Cr`).
const PRODUCTION_KEY = { Wax: 'waxConceptProductionMultiplier', Charcoal: 'charcoalConceptProductionMultiplier',
  Coffee: 'coffeeConceptProductionMultiplier', Ink: 'inkConceptProductionMultiplier', Marker: 'markerConceptProductionMultiplier',
  Acrylic: 'acrylicConceptProductionMultiplier', Spray: 'sprayConceptProductionMultiplier', Photon: 'photonConceptProductionMultiplier' };
const VICTORY_BOOST = { Wax: ['waxRarityVictoryConceptBoost', 1e-5], Charcoal: ['charcoalRarityVictoryConceptBoost', 3e-5],
  Coffee: ['coffeeRarityVictoryConceptBoost', 5e-5], Ink: ['inkRarityVictoryConceptBoost', 1e-4] };
const camel = (cur) => cur.charAt(0).toLowerCase() + cur.slice(1).replace(/\s+/g, '');

// Softcap divisor for a tier (`rf`): 2n per tier, every 10th tier 10d·n instead.
function softcapDivisorLog(tier, n, reduction) {
  if (tier <= 0) return 0;
  const tens = Math.floor(tier / 10);
  let l = (tier - tens) * Math.log10(2 * n);
  for (let d = 1; d <= tens; d++) l += Math.log10(Math.max(2, 10 * d - reduction) * n);
  return l;
}

// Brush-free rates of the chain, from the save.
//   currencies: the game's currency order (Graphite first); universe: the current universe's data.
function chainRates(state, currencies, universe) {
  const f = state.fundamentals || {};
  const mv = state.multiverse || {};
  const eff = mv.resolvedEffects || {};
  const recycled = ((mv.collectibles || {}).recycled) || {};
  const cons = (universe && universe.constraints) || {};
  const easyLog = state.gameMode === 'easy' ? 1 : 0;
  const ms = state.conceptMilestones || {};
  const links = []; // index i: production of currency i into currency i-1 (links[0] unused)
  for (let i = 1; i < currencies.length; i++) {
    const cur = currencies[i];
    const m = Number(ms[cur]) || 0;
    const only = cons.conceptCurrencyOnly;
    if (only && !only.includes(cur)) { links[i] = null; continue; }
    const base = (PRODUCTION_KEY[cur] ? Math.max(1e-4, 1 + (Number(eff[PRODUCTION_KEY[cur]]) || 0)) : 1) + (Number(recycled[`concept:${cur}`]) || 0);
    let l = Math.log10(1 + (Number(f[`${camel(cur)}ConceptBoost`]) || 0) / 100) + Math.log10(base) + easyLog;
    const vb = VICTORY_BOOST[cur];
    if (vb && Number(f[vb[0]]) > 0) l += Math.log10(1 + (Number((state.conceptVictoryBoostCounts || {})[cur]) || 0) * vb[1]);
    links[i] = { currency: cur, key: `concept:${cur}`, baseLog: l, m };
  }
  // QE from Graphite Concepts.
  const mG = Number(ms[currencies[0]]) || 0;
  let qe = null;
  {
    const empty = Number(state.redrawVictories) > 0 && Object.values(state.availableSketchCountsByRarity || {}).every((n) => !(Number(n) > 0));
    let l = Math.log10(1 + (Number(f.quintessenceGain) || 0) / 100) + lg(state.quintessencePinnacleMultiplier || 1) + easyLog
      + Math.log10(Math.max(1e-4, 1 + (Number(eff.quintessenceSquaredMultiplier) || 0)) + (Number(recycled.qe) || 0))
      + Math.max(0, Number(eff.quintessenceFirstClearDoublings) || 0) * Math.log10(2)
      + (mv.currentUniverseId === 'mv-original' ? Math.log10(Math.max(1, Number(eff.originalUniverseQuintessenceMultiplier) || 1)) : 0)
      + Math.max(0, Number(cons.quintessenceGlossaryPower) || 0) * lg(state.glossaryMultiplier || 1)
      + (empty ? Math.log10(1 + Math.max(0, Number(eff.emptyGalleryQuintessenceMultiplier) || 0)) : 0);
    qe = { currency: currencies[0], key: 'qe', baseLog: l, m: mG };
  }
  // Seconds of run time after which pending QE stops growing in this universe, if capped.
  const runSec = Math.max(0, (Number(state.activeTime) || 0) + (Number(state.offlineTime) || 0));
  const capSec = cons.potentialQuintessenceCapSeconds !== undefined ? Math.max(0, Number(cons.potentialQuintessenceCapSeconds) - runSec) : Infinity;
  return {
    currencies, links, qe, capSec,
    ta: Number(f.timeAcceleration) || 1,
    stockLog: currencies.map((c) => lg((state.concepts || {})[c])),
    pendingLog: lg(state.pendingQuintessence),
    softcapBaseLog: Number(state.redrawCount) === 0
      ? Math.log10(1000 + Math.max(0, Number(eff.firstSoftcapAndRedrawQuintessenceBonus) || 0)) : lg(state.totalQuintessenceGained),
    softcapN: Math.max(1, Number(cons.softcapTierPenaltyMultiplier) || 1),
    softcapReduction: Math.max(0, Math.floor(Number(eff.softcapMilestonePenaltyReduction) || 0)),
    brushesLocked: Boolean(cons.brushChangesDisabled),
  };
}

// A link's rate (log10 per game second) at Milestone m; a link without Milestone 1 makes nothing.
const rateLog = (link, m) => (link && m > 0 ? link.baseLog + milestoneLog(m) : -Infinity);

// Pending QE (log10) after adding raw QE (log10), tier by tier through the softcap.
function addThroughSoftcap(rates, pendingLog, rawLog) {
  const base = rates.softcapBaseLog;
  if (rawLog === -Infinity) return pendingLog;
  if (!(base > -Infinity)) return Math.max(pendingLog, rawLog);
  // Work relative to the base: p = pending / base, r = raw / base.
  let p = pendingLog === -Infinity ? 0 : Math.pow(10, Math.min(300, pendingLog - base));
  let r = Math.pow(10, Math.min(300, rawLog - base));
  for (let guard = 0; guard < 2000 && r > 0; guard++) {
    const tier = p < 1 ? 0 : Math.floor(Math.log2(p) + 1e-12) + 1;
    const w = Math.pow(10, -softcapDivisorLog(tier, rates.softcapN, rates.softcapReduction));
    const next = Math.pow(2, tier); // the next tier starts at base · 2^tier
    const need = (next - p) / w;
    if (!(need > 0) || r <= need || !Number.isFinite(need)) { p += r * w; r = 0; break; }
    p = next * (1 + 1e-12);
    r -= need;
  }
  return base + Math.log10(Math.max(p, 1e-300));
}

// Sets up the scaled linear system for a horizon of `minutes` real minutes in `steps` steps.
// State order: [raw QE, Concepts[0], Concepts[1], …]; each step's map is upper bidiagonal.
// `events`: Milestones expected during the horizon ({ currency, level, atMin }), which raise
// that link's rate (or switch it on) from then on.
function buildSystem(rates, combos, minutes, steps, events = []) {
  const H = Math.max(1, minutes * 60 * rates.ta); // horizon in game seconds
  const h = H / steps;
  const n = rates.currencies.length;
  const linkOf = (cur) => (cur === rates.qe.currency ? 'qe' : rates.currencies.indexOf(cur));
  // Milestones per phase: phase p starts at step phaseStart[p].
  const evs = events.filter((e) => e.atMin < minutes && linkOf(e.currency) !== -1).sort((a, b) => a.atMin - b.atMin);
  const phaseStart = [0];
  const first = { qe: rates.qe.m };
  for (let i = 1; i < n; i++) first[i] = rates.links[i] ? rates.links[i].m : 0;
  const phaseMs = [first];
  for (const e of evs) {
    const k = Math.min(steps - 1, Math.max(0, Math.round((e.atMin / minutes) * steps)));
    const ms = { ...phaseMs[phaseMs.length - 1] };
    const key = linkOf(e.currency);
    ms[key] = Math.max(ms[key] || 0, e.level);
    if (phaseStart[phaseStart.length - 1] === k) phaseMs[phaseMs.length - 1] = ms;
    else { phaseStart.push(k); phaseMs.push(ms); }
  }
  const qLogAt = (p) => rateLog(rates.qe, phaseMs[p].qe);
  const linkLogAt = (p, i) => rateLog(rates.links[i], phaseMs[p][i]);
  const maxOver = (fn) => phaseMs.reduce((m, _, p) => Math.max(m, fn(p)), -Infinity);
  // Highest currency whose Concepts exist and that feeds something at some point: above it the chain is idle.
  let top = 0;
  for (let i = 1; i < n; i++) if (rates.stockLog[i] > -Infinity && maxOver((p) => linkLogAt(p, i)) > -Infinity) top = i;
  const maxMult = (key) => combos.reduce((m, c) => Math.max(m, c.effects[key] || 1), 1);
  // Scale each stock so its coefficients times the horizon stay at most about 1 (no overflow).
  const L = rates.stockLog.slice(0, top + 1).map((x) => (x > -Infinity ? x : -300));
  for (let i = top; i >= 1; i--) {
    const k = maxOver((p) => linkLogAt(p, i));
    if (k > -Infinity) L[i - 1] = Math.max(L[i - 1], L[i] + k + Math.log10(maxMult(rates.links[i].key)) + Math.log10(H));
  }
  const qMax = maxOver(qLogAt);
  const LQ = L[0] + (qMax > -Infinity ? qMax + Math.log10(maxMult('qe')) + Math.log10(H) : 0);
  const scaleLog = [LQ, ...L];
  // Superdiagonal entries: a[0] raw QE <- Concepts[0], a[j] Concepts[j-1] <- Concepts[j].
  const coef = (lk, from, to, mult) => (lk === -Infinity ? 0 : Math.pow(10, Math.max(-300, Math.min(300, lk + from - to))) * mult * h);
  const diag = (p, combo, qeOn) => {
    const a = [qeOn ? coef(qLogAt(p), L[0], LQ, combo.effects.qe || 1) : 0];
    for (let j = 1; j <= top; j++) a[j] = rates.links[j] ? coef(linkLogAt(p, j), L[j], L[j - 1], combo.effects[rates.links[j].key] || 1) : 0;
    return a;
  };
  // exp(A·h) for an upper bidiagonal A: M[p][q] = Π a[p..q-1] / (q-p)!.
  const toMatrix = (a) => {
    const d = a.length + 1;
    const M = [];
    for (let p = 0; p < d; p++) {
      const row = new Float64Array(d);
      row[p] = 1;
      let prod = 1;
      for (let q = p + 1; q < d; q++) {
        prod *= a[q - 1] / (q - p);
        if (prod === 0) break;
        row[q] = prod;
      }
      M.push(row);
    }
    return M;
  };
  const capStep = Number.isFinite(rates.capSec) ? Math.floor((rates.capSec * rates.ta) / h) : Infinity;
  const cache = new Map();
  const phaseOf = (k) => { let p = 0; while (p + 1 < phaseStart.length && phaseStart[p + 1] <= k) p++; return p; };
  const stepPhase = Array.from({ length: steps }, (_, k) => phaseOf(k));
  const mat = (k, c) => {
    const p = stepPhase[k], on = k < capStep;
    const id = `${p}|${on ? 1 : 0}|${c}`;
    let M = cache.get(id);
    if (!M) { M = toMatrix(diag(p, combos[c], on)); cache.set(id, M); }
    return M;
  };
  const x0 = new Float64Array(top + 2);
  for (let i = 0; i <= top; i++) x0[i + 1] = rates.stockLog[i] > -Infinity ? Math.pow(10, rates.stockLog[i] - L[i]) : 0;
  return { steps, h, H, top, d: top + 2, scaleLog, x0, mat, events: evs };
}

function mulVec(M, x, out) {
  const d = x.length;
  for (let p = 0; p < d; p++) {
    const row = M[p];
    let s = 0;
    for (let q = p; q < d; q++) s += row[q] * x[q];
    out[p] = s;
  }
  return out;
}
function mulVecT(M, y, out) {
  const d = y.length;
  out.fill(0);
  for (let p = 0; p < d; p++) {
    const yp = y[p];
    if (yp === 0) continue;
    const row = M[p];
    for (let q = p; q < d; q++) out[q] += row[q] * yp;
  }
  return out;
}

// Raw QE (scaled) at the end of a schedule (one combo index per step).
function evaluate(sys, schedule) {
  let x = Float64Array.from(sys.x0);
  let y = new Float64Array(sys.d);
  for (let k = 0; k < sys.steps; k++) { mulVec(sys.mat(k, schedule[k]), x, y); [x, y] = [y, x]; }
  return x[0];
}

// Coordinate ascent from a starting schedule.
function improve(sys, nCombos, start, maxPasses = 25) {
  const N = sys.steps, d = sys.d;
  const sched = start.slice();
  const lam = Array.from({ length: N + 1 }, () => new Float64Array(d));
  const tmp = new Float64Array(d);
  for (let pass = 0; pass < maxPasses; pass++) {
    // Backward: lam[k] = value of the state after step k (normalised; only ratios matter).
    lam[N].fill(0);
    lam[N][0] = 1;
    for (let k = N; k >= 1; k--) {
      mulVecT(sys.mat(k - 1, sched[k - 1]), lam[k], lam[k - 1]);
      let m = 0;
      for (let i = 0; i < d; i++) m = Math.max(m, Math.abs(lam[k - 1][i]));
      if (m > 0) for (let i = 0; i < d; i++) lam[k - 1][i] /= m;
    }
    // Forward: pick each step's best combo given the (updated) state and the later steps.
    let changed = 0;
    let x = Float64Array.from(sys.x0);
    for (let k = 0; k < N; k++) {
      let best = sched[k], bestV = -Infinity;
      for (let c = 0; c < nCombos; c++) {
        mulVec(sys.mat(k, c), x, tmp);
        let v = 0;
        for (let i = 0; i < d; i++) v += lam[k + 1][i] * tmp[i];
        if (v > bestV * (1 + 1e-12) || (c === sched[k] && v >= bestV)) { bestV = v; best = c; }
      }
      if (best !== sched[k]) { sched[k] = best; changed++; }
      x = mulVec(sys.mat(k, sched[k]), x, new Float64Array(d));
    }
    if (!changed) break;
  }
  return sched;
}

// Merges segments shorter than minSteps into a neighbour when that costs (almost) nothing.
function tidy(sys, sched, minSteps) {
  let s = sched.slice();
  const keep = new Set(); // short segments (by start step) that are worth keeping
  for (let guard = 0; guard < 60; guard++) {
    const segs = toSegments(s);
    const i = segs.length > 1 ? segs.findIndex((g) => g.to - g.from < minSteps && !keep.has(g.from)) : -1;
    if (i < 0) break;
    const g = segs[i];
    const base = evaluate(sys, s);
    let bestS = null, bestV = -Infinity;
    for (const nb of [segs[i - 1], segs[i + 1]].filter(Boolean)) {
      const t = s.slice();
      for (let k = g.from; k < g.to; k++) t[k] = nb.c;
      const v = evaluate(sys, t);
      if (v > bestV) { bestV = v; bestS = t; }
    }
    if (bestS && bestV >= base * (1 - 0.002)) s = bestS; // costs less than 0.2%
    else keep.add(g.from);
  }
  return s;
}

function toSegments(sched) {
  const segs = [];
  sched.forEach((c, k) => {
    if (segs.length && segs[segs.length - 1].c === c) segs[segs.length - 1].to = k + 1;
    else segs.push({ c, from: k, to: k + 1 });
  });
  return segs;
}

// Every brush set you could wear: each brush alone, and with the second hand each pair.
function brushCombos(brushes, hands) {
  const combos = brushes.map((b) => ({ ids: [b.id], names: [b.name], effects: { ...b.effects } }));
  if (hands >= 2) {
    for (let i = 0; i < brushes.length; i++) {
      for (let j = i + 1; j < brushes.length; j++) {
        const effects = { ...brushes[i].effects };
        for (const [k, v] of Object.entries(brushes[j].effects)) effects[k] = (effects[k] || 1) * v;
        combos.push({ ids: [brushes[i].id, brushes[j].id], names: [brushes[i].name, brushes[j].name], effects });
      }
    }
  }
  return combos;
}

// Drops brush sets another set beats or matches on every effect that matters (ties keep the
// set with fewer brushes, then the earlier one).
function prune(combos, keys) {
  const v = (c, k) => c.effects[k] || 1;
  return combos.filter((c, i) => !combos.some((d, j) => j !== i
    && keys.every((k) => v(d, k) >= v(c, k))
    && (keys.some((k) => v(d, k) > v(c, k)) || d.ids.length < c.ids.length || (d.ids.length === c.ids.length && j < i))));
}

// The plan. brushes: [{ id, name, effects }] (only effects that matter are needed);
// equippedIds: what is worn now. Returns null when the chain does not make QE.
function planBrushes({ state, currencies, universe, brushes, hands = 1, equippedIds = [], minutes, milestoneEvents = [] }) {
  const rates = chainRates(state, currencies, universe);
  if (!(minutes > 0)) return null;
  if (!(rates.qe.m > 0) && !milestoneEvents.some((e) => e.currency === rates.qe.currency)) return null;
  const keys = new Set(['qe', ...rates.links.filter(Boolean).map((l) => l.key)]);
  const relevant = brushes.map((b) => ({ ...b, effects: Object.fromEntries(Object.entries(b.effects || {}).filter(([k, v]) => keys.has(k) && Number(v) > 0).map(([k, v]) => [k, Number(v)])) }));
  const pool = relevant.filter((b) => Object.keys(b.effects).length);
  const equipped = relevant.filter((b) => equippedIds.includes(b.id));
  // What you wear now, even if it does nothing for QE, so the plan can be compared with it.
  const nowCombo = { ids: equipped.map((b) => b.id), names: equipped.map((b) => b.name), effects: {} };
  for (const b of equipped) for (const [k, v] of Object.entries(b.effects)) nowCombo.effects[k] = (nowCombo.effects[k] || 1) * v;
  const combos = rates.brushesLocked ? [nowCombo] : prune(brushCombos(pool, hands), [...keys]);
  const sameAsNow = (c) => c.ids.length === nowCombo.ids.length && c.ids.every((id) => nowCombo.ids.includes(id));
  let nowIndex = combos.findIndex(sameAsNow);
  if (nowIndex < 0) { combos.push(nowCombo); nowIndex = combos.length - 1; }
  if (!combos.length) return null;

  const steps = Math.max(12, Math.min(240, Math.round(minutes * 2))); // 30 s steps, at most 240
  const sys = buildSystem(rates, combos, minutes, steps, milestoneEvents);
  const constant = combos.map((_, c) => ({ c, v: evaluate(sys, new Array(steps).fill(c)) })).sort((a, b) => b.v - a.v);
  // Search from the two best constant choices; keep the better result.
  let best = null;
  for (const start of constant.slice(0, 2)) {
    const s = improve(sys, combos.length, new Array(steps).fill(start.c));
    const v = evaluate(sys, s);
    if (!best || v > best.v) best = { s, v };
  }
  const minSteps = Math.max(1, Math.round(steps / 40)); // segments shorter than 1/40 of the horizon
  const tidied = tidy(sys, best.s, minSteps);
  const value = evaluate(sys, tidied);

  const stepMin = minutes / steps;
  const rawLog = (v) => (v > 0 ? sys.scaleLog[0] + Math.log10(v) : -Infinity);
  const endLog = (v) => addThroughSoftcap(rates, rates.pendingLog, rawLog(v));
  const segments = toSegments(tidied).map((g) => ({
    fromMin: g.from * stepMin, toMin: g.to * stepMin, ids: combos[g.c].ids, names: combos[g.c].names, effects: combos[g.c].effects,
  }));
  const bestConst = constant[0];
  const nowV = constant.find((x) => x.c === nowIndex).v;
  return {
    minutes,
    segments,
    pendingNowLog: rates.pendingLog,
    planEndLog: endLog(value),
    planRawLog: rawLog(value),
    bestConstant: { ids: combos[bestConst.c].ids, names: combos[bestConst.c].names, effects: combos[bestConst.c].effects, endLog: endLog(bestConst.v), rawLog: rawLog(bestConst.v) },
    current: { ids: nowCombo.ids, names: nowCombo.names, effects: nowCombo.effects, endLog: endLog(nowV), rawLog: rawLog(nowV) },
    capped: Number.isFinite(rates.capSec) && rates.capSec < minutes * 60,
    brushesLocked: rates.brushesLocked,
    milestones: sys.events,
    rates,
  };
}

module.exports = { planBrushes, chainRates, rateLog, addThroughSoftcap, milestoneLog, brushCombos, _test: { buildSystem, evaluate, improve, toSegments } };
