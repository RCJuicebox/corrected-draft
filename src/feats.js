// Feat medals: which ones you can get now, which are close, and how to line up the Gallery ones.
// Main-process only. Read-only: works from the save and the game data the extractor pulled.
//
// Progress uses the game's own getProgress code for each medal (kept as text by the extractor)
// with stand-ins for the handful of game helpers it calls, so targets and counters match the
// game's Feats screen. Gallery (Feng Shui) feats follow the game's check: the listed sketches
// must sit next to each other, in order, among the sketches the Gallery shows this Redraw
// (the game's sketch order, only sketches in this Redraw, hidden ones left out, and no further
// than your lookahead past the last sketch you have beaten).

const vm = require('vm');

const RARITY_NAME = { scrap: 'Scrap', rough: 'Rough', framed: 'Framed', opus: 'Opus', masterpiece: 'Masterpiece' };

// A save number ("8711.7", "2.6e+93", 5) as a plain number (Infinity when too large).
const toNum = (v) => {
  if (v === null || v === undefined) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && 'mantissa' in v) return Number(v.mantissa) * Math.pow(10, Number(v.exponent));
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const fmt = (v) => {
  const n = Number(v) || 0;
  if (Math.abs(n) < 1e6) return Number.isInteger(n) ? n.toLocaleString('en-US') : String(Number(n.toPrecision(3)));
  const e = Math.floor(Math.log10(Math.abs(n)));
  const units = ['M', 'B', 'T'];
  const g = Math.floor(e / 3) - 2;
  return g >= 0 && g < units.length ? `${(n / Math.pow(10, (g + 2) * 3)).toFixed(2)}${units[g]}` : n.toExponential(2);
};
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

// ---- running the game's progress code ----

const compiled = new WeakMap(); // data -> { fn by medal id }

function progressFns(data, universes) {
  if (compiled.has(data)) return compiled.get(data);
  const H = data.featHelpers || {};
  const C = (e, t, o, a = false) => ({ current: Number.isFinite(e) ? Math.max(0, e) : 0, target: t, suffix: o, isBest: a });
  // Best value of a stat this run or in any universe's highest-run record (Attack Speed: lowest).
  const fe = (e, stat) => {
    let v = toNum((e.playerStats || {})[stat]);
    for (const rec of Object.values(e.highestRunStatsByUniverse || {})) {
      if (!rec || rec[stat] === undefined) continue;
      const r = toNum(rec[stat]);
      v = stat === 'attackSpeed' ? Math.min(v || r, r) : Math.max(v, r);
    }
    return v;
  };
  const clears = (e) => (e.multiverse && e.multiverse.totalClearsByUniverse) || {};
  const pr = (e, r) => Math.max((e.runTotalSketchCountsByRarity || {})[r] || 0, (e.availableSketchCountsByRarity || {})[r] || 0);
  const impl = {
    C,
    Ce: (e, s, target, suffix) => C(fe(e, s), target, suffix, true),
    pr,
    jr: (e, r, n) => C(pr(e, r), n, undefined, true),
    Nr: (e) => Math.max((e.playthroughStats.counters.maxNoDeathRedrawVictories) || 0, e.redrawDeaths === 0 ? e.redrawVictories : 0),
    da: (e) => { let m = e.featMedalTracking.calendarDays.weekdaysPlayedMask, n = 0; for (; m > 0; m >>>= 1) n += m & 1; return n; },
    Ut: (e, p) => universes.filter((u) => u.typeCode.startsWith(p) && (clears(e)[u.id] || 0) > 0).length,
    Hr: (e, p) => universes.filter((u) => u.typeCode.startsWith(p)).reduce((s, u) => s + (clears(e)[u.id] || 0), 0),
    la: (e) => Math.max(0, ...Object.values(clears(e))),
    dt: (col) => { let n = 0; for (const a of Object.values((col && col.cards) || {})) for (const c of Object.values(a)) if (c > 0) n++; return n; },
    na: (e) => ['roughSketches', 'framedSketches', 'opusSketches', 'masterpieceSketches'].reduce((s, k) => s + (Number(e.fundamentals[k]) || 0), 0),
    ca: (e) => Object.values(e.guaranteedSketchSelections || {}).reduce((s, o) => s + ((o && (o.size ?? o.length)) || 0), 0),
    oa: (e, id) => { const o = e.featMedalTracking; const out = (o.politicalOpusIds || []).includes(id); return C(out ? 0 : (o.politicalOpusIds || []).length, (data.featConsts.ze || 1) - 1); },
  };
  const sandbox = { Math, Object, Number, Set, ...data.featConsts };
  for (const [k, name] of Object.entries(H)) if (impl[k]) sandbox[name] = impl[k];
  vm.createContext(sandbox);
  const fns = {};
  for (const f of data.feats || []) {
    if (!f.progress) continue;
    try { fns[f.id] = vm.runInContext(`(${f.progress})`, sandbox, { timeout: 200 }); } catch { /* no bar for this one */ }
  }
  compiled.set(data, fns);
  return fns;
}

// The save keeps Sets as arrays; the game's code asks some of them for .size.
function stateView(state) {
  const e = { ...state };
  for (const [k, v] of Object.entries(state)) {
    if (Array.isArray(v)) { const c = v.slice(); Object.defineProperty(c, 'size', { value: c.length }); e[k] = c; }
  }
  return e;
}

// The game's second argument: progress it keeps between checks, merged with now.
function progressContext(state) {
  const fmp = state.featMedalProgress || {};
  const max = Number(state.fundamentals && state.fundamentals.maxVictories) || Infinity;
  const glossary = { ...(fmp.glossaryRarityCounts || {}) };
  for (const [k, v] of Object.entries(state.glossaryRarityCounts || {})) glossary[k] = Math.max(glossary[k] || 0, v || 0);
  const sv = { ...(fmp.sketchVictories || {}) };
  for (const [k, v] of Object.entries(state.sketchVictories || {})) sv[k] = Math.max(sv[k] || 0, v || 0);
  return { ...fmp, glossaryRarityCounts: glossary, sketchVictories: sv, maxedSketchCount: Object.values(sv).filter((v) => v >= max).length };
}

function allProgress(ctx) {
  const data = ctx.data;
  const fns = progressFns(data, ctx.universes || []);
  const e = stateView(ctx.state);
  const t = progressContext(ctx.state);
  const out = new Map();
  for (const [id, fn] of Object.entries(fns)) {
    try {
      const p = fn(e, t, e);
      const target = Number(p && p.target);
      if (p && Number.isFinite(target) && target > 0) out.set(id, { current: Number(p.current) || 0, target, isBest: !!p.isBest, suffix: p.suffix || '' });
    } catch { /* this medal's progress needs something the save lacks */ }
  }
  return out;
}

// ---- the Gallery ----

function galleryView(ctx) {
  const { state, data } = ctx;
  const available = new Set(state.availableSketches || []);
  const order = (data.sketchInfo || []).map((s) => s.id).filter((id) => available.has(id));
  const wins = state.sketchVictories || {};
  let last = -1;
  order.forEach((id, i) => { if ((wins[id] || 0) > 0) last = i; });
  const shownCount = Math.min(order.length, last + 1 + (Number(state.fundamentals && state.fundamentals.lookahead) || 0));
  return {
    available, order, shownCount,
    hidden: new Set(state.hiddenSketches || []),
    showHidden: !!state.showHiddenSketches,
    filtered: !!(state.activeStatFilter || state.activeCurrencyFilter),
    known: new Set([...(state.glossaryUnlocks || []), ...(state.priorReincarnationGlossaryUnlocks || [])]),
  };
}

const sketchName = (ctx, id) => ((ctx.data.sketchInfo || []).find((s) => s.id === id) || {}).name || id;
const nameList = (ctx, ids, max = 8) => {
  const names = ids.map((id) => sketchName(ctx, id));
  return names.length > max ? `${names.slice(0, max).join(', ')} and ${names.length - max} more` : names.join(', ');
};

// What to hide and unhide so `ids` (already in Gallery order) sit next to each other.
function lineUp(g, ids) {
  const pos = ids.map((id) => g.order.indexOf(id));
  const want = new Set(ids);
  const between = g.order.slice(pos[0], pos[pos.length - 1] + 1).filter((id) => !want.has(id));
  return { hide: between.filter((id) => g.showHidden || !g.hidden.has(id)), unhide: ids.filter((id) => g.hidden.has(id)) };
}

function lineUpText(ctx, g, plan) {
  const parts = [];
  if (plan.hide.length) parts.push(`Hide ${plan.hide.length === 1 ? 'the sketch' : `the ${plan.hide.length} sketches`} between them: ${nameList(ctx, plan.hide)}.`);
  if (plan.unhide.length) parts.push(`Unhide ${nameList(ctx, plan.unhide)}.`);
  if (g.showHidden && plan.hide.length) parts.push('Turn off Show Hidden in the Gallery.');
  if (g.filtered) parts.push('Clear the Gallery stat or currency filter, or make sure it keeps all of them.');
  parts.push('The medal pops as soon as the Gallery shows them together; unhide the rest afterwards.');
  return parts.join(' ');
}

// Gallery feats with a fixed list of sketches.
// Guarantee slots by rarity: how many, which sketches fill them, and whether the rarity can roll here.
// A sketch can be guaranteed once it is unlocked in the Glossary this reincarnation; it then
// arrives at the next Redraw. Each sketch takes one slot (a Paragon takes your Paragon slot count).
const RARITIES = ['scrap', 'rough', 'framed', 'opus', 'masterpiece'];
const rarityOf = (ctx, id) => ((ctx.data.sketchInfo || []).find((s) => s.id === id) || {}).rarity;
function guaranteeSlots(ctx) {
  const st = ctx.state;
  const f = st.fundamentals || {};
  const disabled = new Set(((ctx.universe && ctx.universe.constraints) || {}).disabledRarities || []);
  const cost = (id) => (/_paragon$|^the_false_paragon$/.test(id) ? Number(f.paragonSlots) || 1 : 1);
  const out = {};
  for (const r of RARITIES) {
    const chosen = ((st.guaranteedSketchSelections || {})[r] || []).slice();
    out[r] = { limit: Number(f[`${r}Sketches`]) || 0, chosen, used: chosen.reduce((n, id) => n + cost(id), 0), disabled: disabled.has(r) };
  }
  out.unlocked = new Set([...(st.glossaryUnlocks || []), ...(st.unscrambledGlossaryItems || [])]);
  return out;
}
const slotsText = (ctx, r, sl) => {
  const k = sl[r];
  const name = RARITY_NAME[r];
  if (!k.limit) return `no ${name} guarantee slots yet`;
  const free = Math.max(0, k.limit - k.used);
  return `${name}: ${k.limit} slot${k.limit === 1 ? '' : 's'}, ${free ? `${free} free` : 'all in use'}${k.chosen.length ? ` (${nameList(ctx, k.chosen)})` : ''}`;
};

// Can guarantees bring in every non-Scrap sketch a Gallery feat needs, at the next Redraw?
// (Scrap sketches are in every Redraw; everything else is rolled unless guaranteed.)
function guaranteePlan(ctx, ids) {
  const sl = guaranteeSlots(ctx);
  const rolled = ids.filter((id) => rarityOf(ctx, id) && rarityOf(ctx, id) !== 'scrap');
  const blockers = [];
  const byR = {};
  const locked = [];
  for (const id of rolled) {
    const r = rarityOf(ctx, id);
    (byR[r] = byR[r] || []).push(id);
    if (sl[r].disabled) blockers.push(`${RARITY_NAME[r]} sketches cannot roll in this universe`);
    else if (!sl.unlocked.has(id)) locked.push(id);
  }
  const here = new Set(ctx.state.availableSketches || []);
  const beatNow = locked.filter((id) => here.has(id));
  const later = locked.filter((id) => !here.has(id));
  if (beatNow.length) blockers.push(`${nameList(ctx, beatNow)} ${beatNow.length === 1 ? 'is' : 'are'} in this Redraw: beat ${beatNow.length === 1 ? 'it' : 'them'} to unlock ${beatNow.length === 1 ? 'it' : 'them'} in the Glossary`);
  if (later.length) blockers.push(`${nameList(ctx, later)} must be unlocked in the Glossary first (beat ${later.length === 1 ? 'it' : 'each'} once when ${later.length === 1 ? 'it rolls' : 'they roll'})`);
  for (const [r, list] of Object.entries(byR)) {
    if (sl[r].disabled) continue;
    if (list.length > sl[r].limit) blockers.push(sl[r].limit ? `it needs ${list.length} ${RARITY_NAME[r]} guarantees and you have ${sl[r].limit} slot${sl[r].limit === 1 ? '' : 's'}` : `you have no ${RARITY_NAME[r]} guarantee slots yet`);
  }
  const slotLines = Object.keys(byR).filter((r) => sl[r].limit && !sl[r].disabled).map((r) => slotsText(ctx, r, sl));
  if (blockers.length) return { ok: false, blockers: [...new Set(blockers)], slotLines };
  const steps = [];
  let adds = 0;
  for (const [r, list] of Object.entries(byR)) {
    const k = sl[r];
    const add = list.filter((id) => !k.chosen.includes(id));
    const keep = list.filter((id) => k.chosen.includes(id));
    const spare = k.chosen.filter((id) => !list.includes(id));
    const drop = spare.slice(0, Math.max(0, k.used + add.length - k.limit));
    adds += add.length;
    if (drop.length) steps.push(`Untick ${nameList(ctx, drop)} to make room.`);
    if (add.length) steps.push(`Guarantee ${nameList(ctx, add)} (${RARITY_NAME[r]}: ${list.length} of your ${k.limit} slots).`);
    if (keep.length) steps.push(`Keep ${nameList(ctx, keep)} guaranteed.`);
  }
  return { ok: true, adds, steps, slotLines };
}

// Gallery feats with a fixed list of sketches.
function galleryListFeat(ctx, g, f, medal) {
  const ids = f.sketches;
  const label = medal ? medal.name : f.id;
  const chain = nameList(ctx, ids, 10).replace(/, /g, ' → ');
  const missing = ids.filter((id) => !g.available.has(id));
  if (missing.length) {
    const plan = guaranteePlan(ctx, ids);
    if (plan.ok) {
      return { ready: false, plan: true, item: { kind: 'do', feat: `${f.id}/guarantee`,
        text: `${label}: ${plan.adds ? `guarantee ${plural(plan.adds, 'sketch', 'sketches')}, then Redraw` : 'already guaranteed, Redraw to bring them in'}`,
        sub: `Missing this Redraw: ${nameList(ctx, missing)}. ${plan.steps.join(' ')} After the Redraw, beat sketches until ${chain} all show in your Gallery, then line them up.` } };
    }
    const parts = [`Not in this Redraw: ${nameList(ctx, missing)}.`];
    parts.push(`To guarantee them: ${plan.blockers.join('; ')}.`);
    if (plan.slotLines.length) parts.push(`Your slots: ${plan.slotLines.join('; ')}.`);
    return { ready: false, item: { kind: 'locked', text: `${label}: ${ids.length - missing.length} of ${ids.length} in this Redraw`,
      sub: `Needs ${chain} side by side in the Gallery. ${parts.join(' ')}` } };
  }
  const far = ids.filter((id) => g.order.indexOf(id) >= g.shownCount);
  if (far.length) {
    return { ready: false, item: { kind: 'meter', text: `${label}: all ${ids.length} are in this Redraw`,
      sub: `${nameList(ctx, far)} ${far.length === 1 ? 'is' : 'are'} past the end of your Gallery. Beat the sketches before ${far.length === 1 ? 'it' : 'them'} to reveal ${far.length === 1 ? 'it' : 'them'}, then line them up (${chain}).` } };
  }
  const plan = lineUp(g, ids);
  return { ready: true, item: { kind: 'do', feat: f.id, text: `${label}: line up ${chain}`, sub: lineUpText(ctx, g, plan) } };
}

// The art version a sketch shows now (favorite, else this Redraw's rotation) and the versions you can pick.
function artVersions(ctx, id) {
  const { state, data } = ctx;
  const artists = (data.sketchArtists || {})[id] || [];
  const avail = (state.availableSketchVersionIndices || {})[id] || [0];
  const excluded = new Set((state.excludedSketchVersions || {})[id] || []);
  const fav = (state.favoriteSketchVersions || {})[id];
  const rot = avail.filter((v) => !excluded.has(v));
  const list = rot.length ? rot : [0];
  const now = artists.length <= 1 ? 0 : fav !== undefined && fav >= 0 && fav < artists.length ? fav : list[(Number(state.redrawCount) || 0) % list.length];
  return { artists, avail, now };
}

// Gallery feats that need a run of one artist's art: Frutchy Five, Plus Eight.
function galleryArtistFeat(ctx, g, f, medal) {
  const label = medal ? medal.name : f.id;
  const cands = [];
  g.order.forEach((id, i) => {
    const a = artVersions(ctx, id);
    const versions = a.avail.filter((v) => a.artists[v] === f.artist);
    if (versions.length) cands.push({ id, i, versions, now: a.artists[a.now] === f.artist });
  });
  const inView = cands.filter((c) => c.i < g.shownCount);
  if (inView.length < f.count) {
    return { ready: false, item: { kind: 'locked', text: `${label}: ${inView.length} of ${f.count} ${f.artist} sketches in your Gallery`,
      sub: `Needs ${f.count} sketches in a row showing art by ${f.artist}. ${cands.length > inView.length ? `${cands.length - inView.length} more ${cands.length - inView.length === 1 ? 'is' : 'are'} in this Redraw past the end of your Gallery. ` : ''}Sketches whose ${f.artist} art version you have unlocked count.` } };
  }
  // The run of `count` candidates that needs the fewest sketches hidden.
  let best = null;
  for (let s = 0; s + f.count <= inView.length; s++) {
    const run = inView.slice(s, s + f.count);
    const plan = lineUp(g, run.map((c) => c.id));
    const cost = plan.hide.length + plan.unhide.length + run.filter((c) => !c.now).length;
    if (!best || cost < best.cost) best = { run, plan, cost };
  }
  const fav = best.run.filter((c) => !c.now);
  const favText = fav.length ? `Favorite the ${f.artist} art version of ${fav.map((c) => `${sketchName(ctx, c.id)} (version ${c.versions[0] + 1})`).join(', ')}. ` : '';
  return { ready: true, item: { kind: 'do', feat: f.id, text: `${label}: ${f.count} ${f.artist} sketches in a row`,
    sub: `Use ${nameList(ctx, best.run.map((c) => c.id), 10)}. ${favText}${lineUpText(ctx, g, best.plan)}` } };
}

// ---- sections ----

// Feats with nothing to count, that you can just go and do.
const QUICK = {
  credits_deep_cut: () => true,
  critique_enthusiast: () => true,
  artist_link_click: () => true,
  first_unscramble: () => true,
  triple_favorite: () => true,
  manual_control: (s) => ['autoChallenge', 'autoRetry', 'autoAdvance', 'randomizer', 'victoryLap', 'cleanSlate'].every((k) => s[`${k}Unlocked`]),
  erased_face_precise_eraser: (s) => (s.availableSketches || []).includes('erased_face'),
  miranara_frailty: (s) => (s.availableSketches || []).includes('miranara'),
};

function featState(ctx) {
  if (ctx._feats) return ctx._feats;
  const achieved = new Set(ctx.state.achievedMedals || []);
  const medals = (ctx.data.feats || []).filter((f) => !achieved.has(f.id));
  const byId = new Map((ctx.data.feats || []).map((f) => [f.id, f]));
  const progress = allProgress(ctx);
  const g = galleryView(ctx);
  const gallery = [
    ...(ctx.data.galleryFeats || []).filter((f) => !achieved.has(f.id)).map((f) => galleryListFeat(ctx, g, f, byId.get(f.id))),
    ...(ctx.data.galleryArtistFeats || []).filter((f) => !achieved.has(f.id)).map((f) => galleryArtistFeat(ctx, g, f, byId.get(f.id))),
  ];
  ctx._feats = { achieved, medals, byId, progress, gallery, galleryIds: new Set([...(ctx.data.galleryFeats || []), ...(ctx.data.galleryArtistFeats || [])].map((f) => f.id)) };
  return ctx._feats;
}

const pctText = (p) => `${fmt(p.current)} of ${fmt(p.target)}${p.suffix && p.suffix !== '%' ? '' : p.suffix}${p.isBest ? ' (your best)' : ''}`;

function featsNow(ctx) {
  if (!(ctx.data.feats || []).length) return [];
  const f = featState(ctx);
  const items = [];
  // Progress already at the target: the game awards it at its next check.
  for (const m of f.medals) {
    const p = f.progress.get(m.id);
    if (p && p.current >= p.target) items.push({ kind: 'do', feat: m.id, text: `${m.name}: done, waiting for the game`, sub: `${m.task} ${pctText(p)}. The game checks again on its next event (a victory, a Redraw, opening the Feats screen).` });
  }
  for (const r of f.gallery) if (r.ready) items.push(r.item);
  for (const r of f.gallery) if (r.plan) items.push(r.item);
  for (const m of f.medals) {
    const ok = QUICK[m.id];
    if (!ok || !ok(ctx.state)) continue;
    const p = f.progress.get(m.id);
    if (p && p.current >= p.target) continue;
    items.push({ kind: 'tip', text: m.name, sub: `${m.task}${p ? ` ${pctText(p)}.` : ''}` });
  }
  if (!items.length) items.push({ kind: 'ok', text: 'Nothing you can finish right now.', sub: 'The sections below show what is close and what each Gallery feat still needs.' });
  return items;
}

function featsClose(ctx) {
  if (!(ctx.data.feats || []).length) return [];
  const f = featState(ctx);
  const rows = f.medals.filter((m) => !QUICK[m.id] && !f.galleryIds.has(m.id)).map((m) => ({ m, p: f.progress.get(m.id) }))
    .filter((r) => r.p && r.p.current < r.p.target && r.p.current / r.p.target >= 0.5)
    .sort((a, b) => b.p.current / b.p.target - a.p.current / a.p.target);
  if (!rows.length) return [{ kind: 'note', text: 'No feat is past halfway yet.' }];
  return rows.slice(0, 12).map(({ m, p }) => ({ kind: 'meter', text: `${m.name}: ${Math.floor((p.current / p.target) * 100)}%`,
    sub: `${m.task} ${pctText(p)}.`, bar: p.current / p.target }));
}

function featsGallery(ctx) {
  if (!(ctx.data.feats || []).length) return [];
  const f = featState(ctx);
  const waiting = f.gallery.filter((r) => !r.ready && !r.plan).map((r) => r.item);
  if (!f.gallery.length) return [{ kind: 'ok', text: 'Every Gallery feat is done.' }];
  if (!waiting.length) return [{ kind: 'ok', text: 'Every open Gallery feat can be lined up now (see above).' }];
  return [{ kind: 'note', text: 'Sketches that must sit side by side in the Gallery',
    sub: 'The Gallery lists this Redraw\'s sketches in the game\'s order; hiding sketches closes the gaps. Only sketches up to your lookahead past the last one you have beaten are shown.' }, ...waiting];
}

function featsEnhance(ctx) {
  const st = ctx.state;
  const purchased = new Set(st.purchasedMedals || []);
  const auto = new Set((ctx.data.feats || []).filter((m) => m.auto).map((m) => m.id));
  const waiting = (st.achievedMedals || []).filter((id) => !purchased.has(id) && !auto.has(id));
  if (!waiting.length) return [];
  const home = ctx.universe && ctx.universe.id === 'mv-original';
  return [{ kind: home ? 'do' : 'note', text: `${plural(waiting.length, 'achieved medal')} not enhanced yet`,
    sub: `Each counts only 10% of the Feat Medal Base until enhanced. Enhancing is only possible in 00-0000${home ? ', where you are now' : ''}.` }];
}

function featsOther(ctx) {
  if (!(ctx.data.feats || []).length) return [];
  const f = featState(ctx);
  const shown = new Set([...f.galleryIds]);
  const rows = f.medals.filter((m) => !shown.has(m.id) && !(QUICK[m.id] && QUICK[m.id](ctx.state)))
    .filter((m) => { const p = f.progress.get(m.id); return !p || p.current / p.target < 0.5; });
  if (!rows.length) return [];
  const byCat = new Map();
  for (const m of rows) { if (!byCat.has(m.category)) byCat.set(m.category, []); byCat.get(m.category).push(m); }
  const items = [{ kind: 'note', text: `${plural(rows.length, 'feat')} not done yet`, sub: `${f.achieved.size} of ${(ctx.data.feats || []).length} achieved.` }];
  for (const [cat, list] of byCat) {
    for (const m of list) {
      const p = f.progress.get(m.id);
      items.push({ kind: 'skip', text: `${cat} · ${m.name}${p ? `: ${Math.floor((p.current / p.target) * 100)}%` : ''}`, sub: `${m.task}${p ? ` ${pctText(p)}.` : ''}` });
    }
  }
  return items;
}

module.exports = { featsNow, featsClose, featsGallery, featsEnhance, featsOther, _test: { allProgress, galleryView, artVersions } };
