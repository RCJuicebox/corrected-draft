// Strategy advice computed from the game's save and the extracted game data.
// Pure functions (no Electron), so it can be tested with plain Node:
//   node -e "const s=require('./src/strategy'); console.log(JSON.stringify(s.analyze(state, data), null, 1))"
//
// The rules come from the game's own code (see the notes beside each one). Fight odds are
// estimates: they ignore status effects and other rarer mechanics.

const crypto = require('crypto');
const { simulate, series, longShot, scaleEnemy, setStatDefs, artistAt } = require('./combat');
const { summarize: summarizeFights } = require('./fights');
const { planBrushes } = require('./brushplan');
const feats = require('./feats');

// ---------- community knowledge (KuzziGames Discord, read November 2026) ----------

// Secret codes posted publicly by the developer and moderators (pins in #general-rd and
// #announcements; they say the codes are meant to be shared). The game only stores hashes,
// so each is checked against the installed game's table and dropped if it is not there.
const PUBLIC_CODES = [
  'DOUBLEBATTLESPEEDPLEASE', 'LAUNCHPARTYTIMEWARPS', 'LAUNCHPARTYBATTLES', 'FIRSTTHREESKETCHESOFTHEWEEK',
  'IJUSTWANTADECENTBRUSH', 'PARAGONCARDPLEASE', 'TGIFTIMETOGRIND', 'MIDCLASSHEROSPECIAL', 'READYFORBATTLE',
  'HAPPYTURKEYDAY2020', 'HAPPYTURKEYDAY2021', 'HAPPYTURKEYDAY2022', 'HAPPYTURKEYDAY2023',
  'HAPPYTURKEYDAY2024', 'HAPPYTURKEYDAY2025', 'HAPPYTURKEYDAY2026',
];

// Player tips per universe, summarised from the Discord's PR Universes thread and searches.
const COMMUNITY_TIPS = {
  'mv-easy-2': [
    'Players call PR2 brush-dependent and recommend an Acrylic reward brush of ×7 or more. Clears reported at 2.5 to 4 days.',
    'Once Framed sketches unlock, stack parry chance and parry damage (Reward Booster on Buff Beetle) so Ink Son kills himself; that carries you from about e30 to e66–70 through Dumb Door, Sub Xerox and maybe Eisen.',
    'Around e66–70 Erased Face and Bent Nail become beatable. The Artist needs roughly 2M HP and 800K ATK.',
    'Vulnerable sketches are brutal here; leave them hidden.',
  ],
  'mv-easy-5': [
    'A stat check: about 5e8–1e9 QE spent on HP and ATK (around 1.6K ATK, 8–10K HP) is enough. Having PR3 and PR4 cleared helps (PR4 gives the Reward Booster here).',
    'Early on, do quick Wax runs (rush Fountain Pen Duelist or Mannequin) and Redraw after about 60 seconds. Portfolio Review 5; priority 1: Stick Man, Smudge, Perspective Block, Stick Knight, Broccoli Grove, Static Steed; priority 2: Fountain Pen Duelist, Contrast Crusher, Stick Ribs, Ink Blot, Viscous Blob, Mannequin. Fight Fountain Pen Duelist with Auto-Challenge off.',
    'For the final run, redraw until you have 3 of Ronin, Rusty Mech, Fountain Pen Duelist, Scorp Mech, Spire. Six-Fingered Hand falls at about 1.5K ATK (you strike twice first). Boost Six-Fingered Hand or Off-Center Portrait.',
    'The softcap here applies to pending QE before the time divisor.',
    'Bank Temporal Skips before starting: about 4, or 2 with the code brush (players report about 2 hours that way). Don\'t start PR5 without a decent Graphite, Wax or QE brush.',
  ],
  'mv-easy-3': ['PR3 and PR5 are the usual places to farm brushes. Guide: guarantee Plague Doctor, Griffin Head, Viking Longship, Guillotine, Trebuchet, Broken Astronaut, Erased Face; boost Erased Face and Trebuchet; the Artist needs about 3.7M HP and 1.4M ATK.'],
  'mv-easy-4': ['Players call PR4 the "no softcaps" universe.'],
  'mv-easy-1': ['Community advice: wait until PR2–5 are cleared, you have 50+ enhanced feats and reward brushes for the first four currencies. While there, feats count ×0.111 each instead of ×0.01.'],
  'mv-medium-1': [
    'The usual next step after PR2–5. The first player to clear it suggests: a Home run first to reach 70+ feats, reward brushes of about ×20 (at least ×10) for Graphite, Wax, Charcoal and Marker, the code brush, and a Wax or Charcoal concept brush.',
    'Progress comes from milestone sketches: redraw until Sub Xerox shows (Wax 2); Miranara is an easy kill once rolled (Graphite 3, Charcoal 2); Ink Son also pays Charcoal. The Unlabeled Thing costs Marker.',
    'The PR2 attack-speed perk is about 15% extra damage against this Artist.',
  ],
  'mv-medium-5': ['The developer warns it is much harder than the other Parallax universes: do Orthogonal first.'],
  'mv-original': [
    'Some players return Home after PR2–5 to reach 70+ enhanced feats and level preserved skills before PA1; others go straight to PA1.',
    'Artist guide (pinned): maximise Lifesteal (meditate for it), then Armor; boost Erased Face and Paragon; turn off Victory Lap; ramp up at Porch Pirate (Intercept), then Sacred Elephant (Inspiration/Haste stacks), then Blunt Pencil, then the Artist.',
    'Nascent Paragon at about e54–60 (pinned): guarantee Viking Longship, Ink-drip Stalker, Trebuchet, Broken Astronaut, Erased Face, plus Tockies, Eye Zen and Bikachu (or Patchy Ken); boost Bent Nail and Erased Face; Precise Eraser on Nascent Paragon; meditate for Armor.',
  ],
};

// General tips from the progression threads, shown under Principles.
const COMMUNITY_GENERAL = [
  'Early in a run, surviving matters more than damage: one win is enough to unlock a sketch.',
  'Sketches appear in Glossary order. If a run has passed the spot where a sketch you need would appear, quick-redraw instead of waiting.',
  'Banishing replaces a sketch with one of the same or lower chance; Clockwork Heart is a safe first banish.',
  'Use the Reward Booster on a sketch that pays your next milestone currency, or one whose stats help you beat a new sketch. It is not retroactive, so use it before the first win.',
  'Generators count toward Concept Milestones, so a run left idle can still reach one.',
  'A permanent Graphite milestone is worth a long run even if it barely helps that run.',
  'Pick universes your brushes work in: check which currencies a universe allows, and its length. For a first reincarnation, PR3 and PR4 are the safe picks.',
  'While playing actively, wait at most 30–60 minutes for a Concept milestone; only a permanent Graphite milestone is worth waiting an hour or more. If a generator milestone is close and doubling is slow, Redrawing before softcap 10 is fine.',
  'Don\'t sink more than about 10% of your QE into Targeted Redraw; generators, currencies and ATK/HP come first.',
  'Short, fast Redraws (Portfolio Review at 5, glance and reset) to hunt missing Rough and Framed sketches pay off later: easier sketches make the harder ones beatable.',
  'Most of a sketch\'s rewards come well before Max Victories. With Quintessence Pinnacle each maxed sketch multiplies QE gained from then on, so max the easy ones early in a run, not at the end.',
  'Home Reward Booster order players use: Mannequin, then Flayed Study, then Vanishing Pointless / Stubby Brawler / Tiny-Head Titan, then Erased Face and Paragon. Erased Face is called the best boost; if you can\'t beat it yet, boost Trebuchet.',
  'Not every Redraw is meant to be played: reroll 5–15 times for a good one (your guaranteed sketches plus a few Rough/Framed), then play that one through. Players say 10–15 minutes of rerolling is always worth it.',
  'Guarantees are free, so fill every slot. Guarantee the sketches that pay the most of the currency you need a milestone in, then stat sketches; with only one or two Framed slots, guarantee the furthest ones.',
  'More HP and ATK alone won\'t beat an Artist; it takes the right Rough/Framed loadout. One common route is Berserk with enough Lifesteal to stay alive while Frailty or Brittle stacks build on the Artist.',
  'Showdown is good for a sketch you beat once by luck but usually lose to.',
  'A common order after the first Home clear: PR3, PR3 again, PR4, PR5, PR2. PR3 suits weak brushes; PR5 wants the code brush and banked Temporal Skips.',
  'Brush rotation: equal-time rotation is poor when one brush is far better than the rest. Hit your milestones with the resource brushes, then spend most of the time on your best QE or concept brush.',
  'PR3 is the quickest universe to farm brushes in.',
  'Reincarnate after the Artist dies and QE growth has slowed; hover the universe to preview its repeat rewards. You cannot fight the same Artist again until you reincarnate.',
];

// ---------- numbers ----------

// Power of ten of a save number ("8711.7", "2.6e+93", 5), or -Infinity for zero or junk.
function lg(v) {
  if (v === null || v === undefined) return -Infinity;
  if (typeof v === 'number') return v > 0 ? Math.log10(v) : -Infinity;
  const s = String(v).trim();
  const n = Number(s);
  if (Number.isFinite(n)) return n > 0 ? Math.log10(n) : -Infinity;
  const m = /^([\d.]+)e\+?(-?\d+)$/i.exec(s);
  return m && Number(m[1]) > 0 ? Math.log10(Number(m[1])) + Number(m[2]) : -Infinity;
}
const num = (v) => {
  const n = Number(v);
  if (Number.isFinite(n)) return n;
  const l = lg(v);
  return l === -Infinity ? 0 : Math.pow(10, l);
};
const addLog = (a, b) => (a === -Infinity ? b : b === -Infinity ? a : Math.max(a, b) + Math.log10(1 + Math.pow(10, -Math.abs(a - b))));

const SUFFIX = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No'];
// Formats a number given as its power of ten, like the game's standard notation.
function fmtLog(l) {
  if (l === -Infinity || l === null || Number.isNaN(l)) return '0';
  if (l < 4) {
    const v = Math.pow(10, l);
    return v >= 100 ? String(Math.round(v)) : String(Number(v.toFixed(v >= 10 ? 1 : 2)));
  }
  const e = Math.floor(l + 1e-9);
  const group = Math.floor(e / 3);
  if (group < SUFFIX.length) {
    const lead = Math.pow(10, l - group * 3);
    return `${lead >= 100 ? lead.toFixed(0) : lead >= 10 ? lead.toFixed(1) : lead.toFixed(2)}${SUFFIX[group]}`;
  }
  return `${Math.pow(10, l - e).toFixed(2)}e${e}`;
}
const fmt = (v) => fmtLog(lg(v));
// Over two days in days, and past a year just "over a year" (a rate that far out isn't a plan).
const fmtSecs = (s) => (s < 90 ? `${Math.max(1, Math.round(s))}s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172800 ? `${(s / 3600).toFixed(1)} h` : s < 31536000 ? `${Math.round(s / 86400)} days` : 'over a year');
// A wait past 30 days at the current rate: it won't happen in this Redraw.
const OUT_OF_REACH_MIN = 60 * 24 * 30;
const pretty = (id) => String(id).replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
const camelWords = (k) => k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^\w/, (c) => c.toUpperCase());

// ---------- game rules ----------

const MILESTONE_FALLBACK = [3.2089785172762535, 7.224719895935548, 9.505149978319906, 15, 34.82125143154594, 80, 150, 308.2547148025825, 616, 1024, 1618];
const POP_CRITIQUE_ATTEMPTS = 3; // attempts per Redraw (`Bc=3` in the game's store)
const DIFFICULTY_NAME = { original: 'Home', easy: 'Proximal', medium: 'Parallax', hard: 'Orthogonal', brutal: 'Farfield' };
const GATE = { medium: ['easy', 3], hard: ['medium', 3] }; // three different clears of the previous tier

// Softcap tier for a pending amount: floor(log2(pending / base)) + 1 once pending reaches the base
// (`qr` in the game). The base is lifetime QE in this universe (`Ci`), or 1000 before the first Redraw.
function softcapTier(pendingLog, baseLog) {
  if (pendingLog === -Infinity || pendingLog < baseLog) return 0;
  return Math.floor((pendingLog - baseLog) / Math.log10(2) + 1e-12) + 1;
}
const tierStartLog = (baseLog, tier) => baseLog + (tier - 1) * Math.log10(2);

// Softcap strength (`rf` in the game): each tier divides QE gain by 2n, and every 10th tier by
// 10d·n instead (n = the universe's softcapTierPenaltyMultiplier, 1 by default).
const softcapN = (u) => Number(((u && u.constraints) || {}).softcapTierPenaltyMultiplier) || 1;
function softcapDivisorLog(tier, n, reduction = 0) {
  if (tier <= 0) return 0;
  const tens = Math.floor(tier / 10);
  let l = (tier - tens) * Math.log10(2 * n);
  for (let d = 1; d <= tens; d++) l += Math.log10(Math.max(2, 10 * d - reduction) * n);
  return l;
}
// Concept Milestone multipliers (`Xn`): reaching level m multiplies that link's production by
// 10^this (M1 switches the link on).
const milestoneStepLog = (m) => (m <= 1 ? 0 : m <= 4 ? 3 : m <= 7 ? 6 : m <= 10 ? 9 : 12);
const curKey = (cur) => cur.charAt(0).toLowerCase() + cur.slice(1).replace(/\s+/g, '');
const PERMANENT_WAIT_MIN = 18 * 60; // longest wait for a permanent milestone worth holding a run for

// Stat values from the save's playerStats.
function playerStats(state) {
  const p = {};
  for (const [k, v] of Object.entries(state.playerStats || {})) p[k] = num(v);
  return p;
}

// Seconds to deal `hp` damage at `dps`, where each hit (every `interval` s) adds `ramp` to the
// damage multiplier: hits n solve n + ramp·n²/2 = hp / damagePerHit.
function timeToKill(hp, dps, interval, ramp) {
  if (!(dps > 0)) return Infinity;
  if (!(ramp > 0)) return hp / dps;
  const perHit = dps * interval;
  const hits = (-1 + Math.sqrt(1 + 2 * ramp * hp / perHit)) / ramp;
  return Math.min(hp / dps, hits * interval);
}

// Fight odds from simulating the game's combat loop (see combat.js). `winRate` is the share of
// simulated fights won; `ttk` the average time of a win, `ttd` of a loss (seconds).
// `unknown` lists stats the simulator does not understand (a game update added them): then the
// odds are a guess and the overlay says so.
function estimateFight(P, enemy, universe, ta) {
  const vulnerable = Array.isArray((enemy.stats || {}).vulnerability);
  const r = simulate(P, enemy.erasedDiv ? erasedView(enemy) : enemy, universe, ta, { erased: !!enemy.erasedDiv });
  let verdict = r.winRate >= 0.9 ? 'win' : r.winRate >= 0.35 ? 'close' : 'lose';
  if (verdict === 'win' && r.ttk > 180) verdict = 'slow';
  return { verdict, ttk: r.ttk, ttd: r.ttd, winRate: r.winRate, timeouts: r.timeouts, vulnerable, unknown: r.unknown || [],
    winBy: r.winBy || [], winMedian: r.winMedian };
}

// Precise Eraser (`usePreciseEraser` in the game): an erased sketch fights at max HP ÷ (2 ×
// eraser multiplier) all run, and a Varnish revive comes back at half. The multiplier is
// 1 + 4·(1 − e^(−x/4)) of the multiverse's preciseEraserMultiplier (`hn`). Uses a run:
// 1 + Eraser use skills; the erased list resets at every Redraw.
function eraserDiv(state) {
  const x = Math.max(0, Number((((state.multiverse || {}).resolvedEffects) || {}).preciseEraserMultiplier) || 0);
  return 2 * (1 + 4 * (1 - Math.exp(-x / 4)));
}
function erasedView(s) {
  return { ...s, id: `${s.id}:erased`, erasedDiv: undefined, stats: { ...s.stats, maxHp: num((s.stats || {}).maxHp) / s.erasedDiv } };
}
// A sketch as you will fight it this run: erased if you erased it.
function asFought(state, s) {
  const erased = Array.isArray(state.erasedSketchIds) ? state.erasedSketchIds : [];
  return s && erased.includes(s.id) ? { ...s, erasedDiv: eraserDiv(state) } : s;
}

// Your stats for the simulator, with the stack-cap bonuses (`ia` in the game) attached.
function combatPlayer(state) {
  const P = playerStats(state);
  const fund = state.fundamentals || {};
  const eff = (state.multiverse || {}).resolvedEffects || {};
  P._caps = {
    Haste: Number(eff.hasteStackCapBonus) || 0,
    Inspiration: (Number(fund.inspirationCapBonus) || 0) + (Number(eff.inspirationStackCapBonus) || 0),
  };
  return P;
}

// The old closed-form estimate, kept for comparison in tests: time for each side to bring the
// other to zero with average hits.
function averageHitEstimate(P, enemy, universe, ta) {
  const st = enemy.stats || {};
  const c = (universe && universe.constraints) || {};
  const vulnerable = Object.prototype.hasOwnProperty.call(st, 'vulnerability');
  const hp = (st.maxHp || 1) * (universe ? universe.enemyHealthMultiplier : 1) * (vulnerable ? (c.vulnerableSketchHealthMultiplier || 1) : 1);
  const atk = (st.attack || 0) * (universe ? universe.enemyAttackMultiplier : 1) * (vulnerable ? (c.vulnerableSketchAttackMultiplier || 1) : 1);
  const pct = (x) => Math.min(100, Math.max(0, x || 0)) / 100;

  const pInt = (P.attackSpeed || 1000) / ta / 1000;
  const pAvg = ((P.minDamage || 75) + (P.maxDamage || 125)) / 200;
  const pCrit = 1 + pct(P.critChance) * ((P.critDmg || 150) / 100 - 1) * (1 - 0.5 * pct(st.glancingBlow));
  const pMiss = (1 - pct(st.dodge) * (1 - pct(P.accuracy))) * (1 - pct(st.parry) * (1 - pct(P.accuracy)));
  const pHit = Math.max(0, (P.attack || 0) * pAvg - Math.max(0, (st.armor || 0) - (P.armorPen || 0))) * pCrit * pMiss * (1 - pct(st.absorb));

  const eInt = (st.attackSpeed || 1000) / ta / 1000;
  const eAvg = ((st.minDamage || 75) + (st.maxDamage || 125)) / 200;
  const eCrit = 1 + pct(st.critChance) * ((st.critDmg || 150) / 100 - 1) * (1 - 0.5 * pct(P.glancingBlow));
  const eMiss = (1 - pct(P.dodge) * (1 - pct(st.accuracy))) * (1 - pct(P.parry) * (1 - pct(st.accuracy)));
  const eHitDps = Math.max(0, atk * eAvg - Math.max(0, (P.armor || 0) - (st.armorPen || 0))) * eCrit * eMiss * (1 - pct(P.absorb)) / eInt;

  // Frailty (+1% damage taken per stack) and Electrocute (up to +1% per stack, 0.5% on average)
  // stack on every hit, so damage per hit grows through the fight.
  const ramp = (s) => ((s.frailtyChance || 0) / 100) * 0.01 + ((s.electrocuteChance || 0) / 100) * 0.005;
  const pDps = pHit / pInt - (st.regen || 0) * ta - eHitDps * pct(st.lifesteal);
  const eDps = eHitDps - (P.regen || 0) * ta;
  const ttk = timeToKill(hp, pDps, pInt, ramp(P));
  const ttd = timeToKill(P.maxHp || 1, eDps, eInt, ramp(st));
  let verdict;
  if (ttk === Infinity) verdict = 'lose';
  else if (ttk <= 0.7 * ttd) verdict = 'win';
  else if (ttk <= 1.3 * ttd) verdict = 'close';
  else verdict = 'lose';
  if (verdict === 'win' && ttk > 300) verdict = 'slow';
  return { verdict, ttk, ttd, vulnerable };
}

// ---------- the analysis ----------

// `history` is optional: earlier readings [{ t, redrawCount, pendingLog }] used for the
// pending-QE doubling time (the main process keeps them between polls).
// `events` is optional too: { deaths: [{ t, redrawCount, id, n }] }, deaths the main process saw
// while watching the save (the save itself only has a total, not which sketch did it).
function analyze(state, data, now = Date.now(), history = [], events = {}) {
  const ctx = buildContext(state, data, now, history);
  ctx.history = history || [];
  try { noteRunShares(ctx); } catch { /* next time */ }
  ctx.deaths = (events.deaths || []).filter((d) => d.redrawCount === ctx.redrawCount && now - d.t <= DEATH_WINDOW_MS);
  ctx.reset = events.reset || null;
  ctx.fightLog = events.fightLog || [];
  ctx.kills = events.kills || [];
  const sections = [];
  const run = (title, fn, opts = {}) => {
    try {
      const items = fn(ctx).filter(Boolean);
      if (items.length) sections.push({ title, items, ...opts });
    } catch (err) {
      sections.push({ title, items: [{ kind: 'warn', text: `Could not work this out: ${err.message}` }], ...opts });
    }
  };
  // A game update can rename what the extractor looks for; say so instead of giving thin advice.
  const missing = [['skills', 'skills'], ['universes', 'universes'], ['shopUpgrades', 'Shop upgrades']]
    .filter(([k]) => !(data[k] || []).length).map(([, label]) => label);
  if (missing.length) {
    sections.push({ title: 'Game data incomplete', tab: 'now', items: [{ kind: 'warn', text: `The helper could not read the game's ${missing.join(', ')}.`,
      sub: 'A game update probably changed its layout. Advice that needs them is skipped. Re-run "npm run extract", and if that still reports 0, the extractor needs updating.' }] });
  }
  // Pages (the overlay's tabs): now · goal (Requirements) · run, fights, grow, redraw (Plan, the
  // Strategy) · universe, feats (Progress, the Execution) · brush, presets (Brushes). The order here
  // is the order on each page.
  run('Do now', doNow, { tab: 'now' });
  // Goal: what beating this universe takes.
  run('This universe', universeHere, { tab: 'goal' });
  run('Clear this universe', universePlan, { tab: 'goal' });
  run('Clear checklist', clearChecklist, { tab: 'universe' });
  // A table rather than lines: one row per universe.
  try {
    const records = universeRecords(ctx);
    if (records.length) sections.push({ title: 'Universe records', items: [], records, tab: 'universe' });
  } catch { /* left out this time */ }
  // Plan › Run.
  run('Every run', beatEveryRun, { tab: 'run' });
  run('Concept Milestones', milestones, { tab: 'run' });
  // Plan › Fights.
  run('Fight plan', fightPlan, { tab: 'fights' });
  run('Prediction check', predictionCheck, { tab: 'fights' });
  // Plan › Grow.
  run('Grow between runs', beatGrow, { tab: 'grow' });
  run('Skills to buy (Quintessence)', skills, { tab: 'grow' });
  run('Shop auto-buy', shop, { tab: 'grow' });
  // Plan › Redraw (above this Redraw's sketches).
  run('When to Redraw', redraw, { tab: 'redraw' });
  // Progress › Universe.
  run('Multiverse', multiverseNext, { tab: 'universe' });
  // The Brush tab.
  run(ctx.reset && ctx.reset.mode === 'softcap' ? `QE plan to softcap ${Math.max(1, Math.round(Number(ctx.reset.softcap) || 20))}` : 'QE plan to your reset', qePlan, { tab: 'brush' });
  run('Pending brush', nextBrush, { tab: 'brush' });
  run('Brush tier chances', brushTierChances, { tab: 'brush' });
  // The Presets tab.
  run('Reward presets', (c) => presetItems(c, 0, ALL_CURRENCIES.length), { tab: 'presets' });
  run('QE and Concept presets', (c) => presetItems(c, ALL_CURRENCIES.length, PRESET_KEYS.length), { tab: 'presets' });
  run('Brushes you can recycle', recycleItems, { tab: 'presets' });
  run('Brush to wear', (c) => [brushAdvice(c) || { kind: 'ok', text: 'Your equipped brush is right for now.' }], { tab: 'brush' });
  // Goal, continued: what to finish before leaving, the records, and what you can't beat yet.
  run('Skills this universe keeps', uniSkills, { tab: 'goal', complete: ctx.universe ? skillsComplete(ctx, ctx.universe.preservedSkills || []) : false });
  run('Records to beat here', recordsHere, { tab: 'goal' });
  run('Not beatable yet', beatLater, { tab: 'goal', collapsed: true });
  // Right above the skills kept from each universe: the ranks to buy next, cheapest first.
  run('Next kept skill ranks', nextKeptRanks, { tab: 'universe' });
  // Cleared universes still to finish first, open; complete ones (every skill at max rank) last, collapsed.
  const cleared = clearedUniverses(ctx).map((u) => ({ u, complete: skillsComplete(ctx, u.preservedSkills) }));
  for (const { u, complete } of [...cleared.filter((x) => !x.complete), ...cleared.filter((x) => x.complete)]) {
    run(`Skills kept from ${universeLabel(u)}`, (c) => clearedUniverseSkills(c, u), { tab: 'universe', collapsed: complete, complete });
  }
  // The Feats tab.
  run('Feats you can do now', feats.featsNow, { tab: 'feats' });
  run('Close to a feat', feats.featsClose, { tab: 'feats' });
  run('Gallery feats', feats.featsGallery, { tab: 'feats' });
  run('Medal enhancing', feats.featsEnhance, { tab: 'feats' });
  run('Other feats', feats.featsOther, { tab: 'feats', collapsed: true });
  run('Principles', principles, { tab: 'grow', collapsed: true });
  let matrix = null;
  try { matrix = brushMatrix(ctx); } catch { /* the Brushes tab stays empty */ }
  return { sections, matrix, universe: ctx.universe ? ctx.universe.typeCode : null, universeLabel: ctx.universe ? universeLabel(ctx.universe) : null };
}

// Minutes for pending QE to double, from the oldest reading in this Redraw at least 3 minutes old.
function doublingMinutes(history, redrawCount, pendingLog, now) {
  const base = (history || []).filter((h) => h.redrawCount === redrawCount && now - h.t >= 180000 && h.pendingLog > -Infinity)
    .sort((a, b) => a.t - b.t)[0];
  if (!base || pendingLog === -Infinity) return null;
  const doublings = (pendingLog - base.pendingLog) / Math.log10(2);
  if (doublings <= 0) return Infinity;
  return (now - base.t) / 60000 / doublings;
}

// Power of ten of a currency's earnings per minute in this Redraw, from the readings the main
// process keeps (null: not enough readings yet; -Infinity: not growing).
function earnedRateLog(ctx, cur) {
  const c = ctx.chain.find((x) => x.currency === cur);
  const base = (ctx.history || []).filter((h) => h.redrawCount === ctx.redrawCount && ctx.now - h.t >= 180000 && h.earned && h.earned[cur] !== undefined)
    .sort((a, b) => a.t - b.t)[0];
  if (!c || !base) return null;
  if (!(c.earnedLog > base.earned[cur])) return -Infinity;
  const gainedLog = c.earnedLog + Math.log10(1 - Math.pow(10, base.earned[cur] - c.earnedLog));
  return gainedLog - Math.log10((ctx.now - base.t) / 60000);
}

// Minutes until a currency's earnings this Redraw reach 10^targetLog at the current rate.
function etaMinutes(ctx, cur, targetLog) {
  const c = ctx.chain.find((x) => x.currency === cur);
  if (!c) return null;
  if (c.earnedLog >= targetLog) return 0;
  let r = earnedRateLog(ctx, cur);
  if (r === null) {
    // No readings yet: the scaling generator's rate is known from the save.
    const g = generatorPerMin(ctx, cur);
    if (!(g > 0)) return null;
    r = Math.log10(g);
  }
  if (r === -Infinity) return Infinity;
  const leftLog = targetLog + Math.log10(1 - Math.pow(10, c.earnedLog - targetLog));
  return Math.pow(10, leftLog - r);
}

// Per-minute output of a currency's scaling generator: 0.01%/s of its battle earnings this Redraw.
function generatorPerMin(ctx, cur) {
  if (!ctx.state[SCALING_GENERATOR[cur]]) return 0;
  const B = num((ctx.state.totalBattleEarnedCurrencies || {})[cur]);
  return 1e-4 * (Number(ctx.fund.generatorMultiplier) || 1) * (Number(ctx.fund[`${curKey(cur)}GeneratorMultiplier`]) || 1) * ctx.ta * B * 60;
}

// Whether staying in this Redraw still grows lifetime QE (the next softcap base) faster than the
// run has on average. A Redraw turns lifetime L into L + P, so the run's average growth is
// ln((L+P)/L) per minute of run time and its current growth (dP/dt)/(L+P). Once the current rate
// drops below the average, a fresh run would grow it faster (derived from the game's rules).
function qeGrowth(ctx) {
  const base = (ctx.history || []).filter((h) => h.redrawCount === ctx.redrawCount && ctx.now - h.t >= 180000 && h.pendingLog > -Infinity)
    .sort((a, b) => a.t - b.t)[0];
  const L = ctx.redrawCount === 0 ? ctx.softcapBaseLog : ctx.lifetimeLog;
  if (!base || ctx.pendingLog === -Infinity || L === -Infinity || !(ctx.runMinutes > 1)) return null;
  const rel = (x) => Math.pow(10, Math.min(300, x - L));
  const P = rel(ctx.pendingLog);
  const perMin = (P - rel(base.pendingLog)) / ((ctx.now - base.t) / 60000);
  const now = Math.max(0, perMin) / (1 + P);
  const avg = Math.log(1 + P) / ctx.runMinutes;
  return { now, avg, ratio: avg > 0 ? now / avg : Infinity };
}

// A permanent Concept Milestone (Graphite; Wax and Charcoal with the PR1 perk) that the current
// earnings reach within PERMANENT_WAIT_MIN.
function permanentMilestoneInReach(ctx) {
  const perks = new Set(ctx.mv.firstClearPerkIds || []);
  const keep = new Set(['Graphite', ...(perks.has('preserve-wax-charcoal-milestones') ? ['Wax', 'Charcoal'] : [])]);
  let best = null;
  for (const c of ctx.chain) {
    if (!keep.has(c.currency) || c.index >= ctx.cut || c.milestone < 1) continue;
    const thr = ctx.thresholds[c.milestone];
    if (thr === undefined || c.earnedLog >= thr) continue;
    const eta = etaMinutes(ctx, c.currency, thr);
    if (eta === null || eta > PERMANENT_WAIT_MIN) continue;
    if (!best || eta < best.eta) best = { currency: c.currency, level: c.milestone + 1, eta };
  }
  return best;
}

// The current universe's Artist unlock tool while it is not bought yet. Its cost gets the
// currency's tool discount and the multiverse tool-cost effect, like any tool.
function artistTool(ctx) {
  const { universe, mv, state, fund } = ctx;
  if (!universe || !universe.artistTool || mv.currentUniverseArtistUnlocked || mv.currentUniverseArtistDefeated) return null;
  const cur = universe.artistTool.currency;
  const disc = Math.min(99, Number(fund[`${curKey(cur)}UpgradeCost`]) || 0);
  const costLog = universe.artistTool.costLog10 + Math.log10(1 - disc / 100) - Math.log10(1 + (Number(ctx.eff.toolCostMultiplier) || 0));
  const payers = ctx.fights.filter((f) => (f.verdict === 'win' || f.verdict === 'slow') && paysCurrency(f, cur));
  const rate = earnedRateLog(ctx, cur);
  const c = ctx.chain.find((x) => x.currency === cur);
  // With no history yet, a currency past the chain cut or with no Concepts of its own cannot be growing.
  const cannotGrow = !c || c.index >= ctx.cut || !(c.conceptsLog > -Infinity);
  return { cur, costLog, haveLog: lg((state.currencies || {})[cur]), payers, growing: rate !== null ? rate > -Infinity : !cannotGrow,
    unknown: rate === null && !cannotGrow, earnedLog: c ? c.earnedLog : -Infinity };
}

function artistToolItem(ctx) {
  const t = artistTool(ctx);
  if (!t) return null;
  const name = 'the Artist tool';
  if (t.haveLog >= t.costLog) {
    return { kind: 'do', text: `Buy ${name} now: you have ${fmtLog(t.haveLog)} of ${fmtLog(t.costLog)} ${t.cur}.`,
      sub: 'The unlock stays through Redraws; the currency does not.' };
  }
  const auto = (ctx.data.shopUpgrades || []).filter((u) => u.currency === t.cur && (ctx.state.autoBuyEnabled || {})[u.id]).map((u) => camelWords(u.stat));
  const save = auto.length ? `turn off auto-buy for ${t.cur} upgrades (${auto.join(', ')}) and spend no ${t.cur} on tools or Showdown` : `spend no ${t.cur} (Shop, tools, Showdown)`;
  if (!t.payers.length && !t.growing && !t.unknown) {
    return { kind: 'do', text: `Artist tool: ${fmtLog(t.haveLog)} of ${fmtLog(t.costLog)} ${t.cur}, and this Redraw has no more ${t.cur} to give.`,
      sub: `Every sketch that pays ${t.cur} is maxed or unbeatable. This Redraw earned ${fmtLog(t.earnedLog)} ${t.cur} in all, so ${t.earnedLog >= t.costLog ? 'the next one will be enough if you keep it' : 'it may take more than one Redraw'}: from the start of the next Redraw, ${save}, and buy the tool first. The unlock stays through Redraws.` };
  }
  return { kind: 'do', text: `Save ${t.cur} for ${name}: ${fmtLog(t.haveLog)} of ${fmtLog(t.costLog)}.`,
    sub: `${save.charAt(0).toUpperCase() + save.slice(1)}.${t.payers.length ? ` Beatable sketches still paying ${t.cur}: ${t.payers.slice(0, 3).map((f) => f.name).join(', ')}.` : ''} Don't Redraw first: a Redraw zeroes ${t.cur}, but the unlock stays.` };
}

// Public codes the player has not redeemed, split into usable now and usable later.
function secretCodeStatus(state, data, now) {
  const table = new Map((data.secretCodes || []).map((c) => [c.hash, c]));
  if (!table.size) return { now: [], later: [] };
  const redeemed = new Set(state.redeemedSecretCodeIds || []);
  const clears = Number((state.multiverse || {}).totalArtistClears) || 0;
  const medals = new Set(state.achievedMedals || []);
  const d = new Date(now);
  const month = d.getMonth() + 1, day = d.getDate(), weekday = d.getDay();
  const out = { now: [], later: [] };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // Medals a code waits on, with how to earn them (from the game's medal texts).
  const MEDAL_HINT = { artist_link_click: 'the "Credit Where Due" feat: click any Kuzzi artist credit link in the game' };
  const texts = new Set([...PUBLIC_CODES, ...(data.secretCodes || []).map((c) => c.publishedCode).filter(Boolean)]);
  for (const text of texts) {
    const hash = crypto.createHash('sha256').update(text.toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');
    const c = table.get(hash);
    if (!c || redeemed.has(c.id)) continue;
    const r = c.reward || {};
    const reward = r.kind === 'battleSpeedup' ? `+${r.minutes} min Battle Speedup` : r.kind === 'timeSkips' ? `+${r.amount} Temporal Skips`
      : r.kind === 'cards' ? `${r.cards} card${r.cards > 1 ? 's' : ''}` : r.kind === 'brush' ? `a tier ${r.tier} brush` : r.kind;
    // Same checks as the game's redeem function.
    let wait = null;
    if (clears < c.minimumCompletions) wait = `after ${c.minimumCompletions} Artist clears (you have ${clears})`;
    else if (c.requiredMonth !== undefined && month !== c.requiredMonth) wait = `in month ${c.requiredMonth}`;
    else if (c.requiredMonthOrDay && month !== c.requiredMonthOrDay.month && day !== c.requiredMonthOrDay.day) wait = `in ${MONTHS[c.requiredMonthOrDay.month - 1]} or on day ${c.requiredMonthOrDay.day} of any month`;
    else if (c.requiredWeekday !== undefined && weekday !== c.requiredWeekday) wait = `on ${['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'][c.requiredWeekday]}`;
    else if (c.requiredDayDivisor && day % c.requiredDayDivisor !== 0) wait = `on days divisible by ${c.requiredDayDivisor}`;
    let action = null; // something the player can do right now to make the code usable
    if (!wait && c.requiredMedal && !medals.has(c.requiredMedal)) {
      wait = `after ${MEDAL_HINT[c.requiredMedal] || 'a specific feat medal'}`;
      if (MEDAL_HINT[c.requiredMedal]) action = MEDAL_HINT[c.requiredMedal];
    }
    // Codes that only work on some days; the alert strip watches these so a usable day is not missed.
    const dated = c.requiredMonth !== undefined || !!c.requiredMonthOrDay || c.requiredWeekday !== undefined || !!c.requiredDayDivisor;
    const next = dated && clears >= c.minimumCompletions && !codeDateOk(c, d) ? nextCodeDay(c, d) : null;
    if (next) wait += ` (next: ${MONTHS[next.getMonth()].slice(0, 3)} ${next.getDate()})`;
    (wait ? out.later : out.now).push({ text, reward, wait, action, dated, next: next ? next.getTime() : null, kind: r.kind, minutes: r.minutes || 0 });
  }
  return out;
}

// The game's date checks for a code, on a given local date.
function codeDateOk(c, d) {
  const month = d.getMonth() + 1, day = d.getDate();
  if (c.requiredMonth !== undefined && month !== c.requiredMonth) return false;
  if (c.requiredMonthOrDay && month !== c.requiredMonthOrDay.month && day !== c.requiredMonthOrDay.day) return false;
  if (c.requiredWeekday !== undefined && d.getDay() !== c.requiredWeekday) return false;
  if (c.requiredDayDivisor && day % c.requiredDayDivisor !== 0) return false;
  return true;
}

// Start of the next day (after `from`) on which the code's date checks pass, or null.
function nextCodeDay(c, from) {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  for (let i = 1; i <= 400; i++) {
    d.setDate(d.getDate() + 1);
    if (codeDateOk(c, d)) return new Date(d);
  }
  return null;
}

// Alerts for the always-visible strip: unredeemed date-limited codes usable today.
function codeAlerts(state, data, now) {
  return secretCodeStatus(state, data, now).now.filter((c) => c.dated).map(({ text, reward }) => ({ text, reward }));
}

function buildContext(state, data, now, history) {
  const fund = state.fundamentals || {};
  const mv = state.multiverse || {};
  const universes = data.universes || [];
  const universe = universes.find((u) => u.id === mv.currentUniverseId) || null;
  const currencies = data.currencyOrder && data.currencyOrder.length ? data.currencyOrder : Object.keys(state.currencies || {});
  const thresholds = data.milestonesLog10 && data.milestonesLog10.length ? data.milestonesLog10 : MILESTONE_FALLBACK;
  setStatDefs(data.statTable);
  const P = combatPlayer(state);
  const ta = Number(fund.timeAcceleration) || 1;
  const maxVictories = Number(fund.maxVictories) || 0;
  const victories = state.sketchVictories || {};
  const hidden = new Set(state.hiddenSketches || []);
  const info = new Map((data.sketchInfo || []).map((s) => [s.id, s]));
  const skillById = new Map((data.skills || []).map((s) => [s.id, s]));

  // Concept chain: a currency's Concepts produce the previous currency's Concepts once that
  // currency has Milestone 1. The first gap from the bottom is where the chain is broken.
  const chain = currencies.map((c, i) => ({
    currency: c,
    index: i,
    milestone: Number((state.conceptMilestones || {})[c]) || 0,
    earnedLog: lg((state.totalEarnedCurrencies || {})[c]),
    conceptsLog: lg((state.concepts || {})[c]),
  }));
  // A currency this universe won't pay can never reach Milestone 1, which cuts the chain there:
  // links above it feed nothing down to Graphite, and so nothing to QE.
  const deadLink = chain.find((c) => c.index > 0 && c.milestone === 0
    && !(effectWorksIn(universe, `reward:${c.currency}`) && effectWorksIn(universe, `concept:${c.currency}`))) || null;
  const cut = deadLink ? deadLink.index : Infinity;
  const highestActive = chain.reduce((h, c) => (c.milestone > 0 || c.conceptsLog > 0 ? c.index : h), -1);
  const gap = chain.find((c) => c.index > 0 && c.index < cut && c.index <= highestActive + 1 && c.milestone === 0 && c.earnedLog > -Infinity) || null;
  const claimable = chain.filter((c) => thresholds[c.milestone] !== undefined && c.earnedLog >= thresholds[c.milestone] - 1e-9
    && effectWorksIn(universe, `concept:${c.currency}`));

  const fights = (state.availableSketches || [])
    .filter((id) => info.has(id) && !hidden.has(id) && (victories[id] || 0) < maxVictories)
    .map((id) => {
      const s = info.get(id);
      // Only currencies this universe actually pays.
      const rewards = (s.rewards || []).filter((r) => effectWorksIn(universe, `reward:${r.currency}`));
      return { id, name: s.name, rarity: s.rarity, wins: victories[id] || 0, rewards, erased: !!asFought(state, s).erasedDiv, ...estimateFight(P, asFought(state, s), universe, ta) };
    });

  // For fights you can't win: the win rate with double ATK and HP, to tell "needs more stats"
  // from "needs a specific counter".
  const P2 = { ...P, attack: (P.attack || 0) * 2, maxHp: (P.maxHp || 0) * 2 };
  for (const f of fights) if (f.verdict === 'lose') f.boosted = estimateFight(P2, asFought(state, info.get(f.id)), universe, ta).winRate;
  const quintessenceLog = lg(state.quintessence);
  const pendingLog = lg(state.pendingQuintessence);
  const lifetimeLog = lg(state.totalQuintessenceGained);
  const redrawCount = Number(state.redrawCount) || 0;
  const eff = mv.resolvedEffects || mv.permanentEffects || {};
  const softcapBaseLog = redrawCount === 0 ? Math.log10(1000 + (Number(eff.firstSoftcapAndRedrawQuintessenceBonus) || 0)) : lifetimeLog;
  const runMinutes = ((Number(state.activeTime) || 0) + (Number(state.offlineTime) || 0)) / 60;
  const skillDiscount = Number(((mv.resolvedEffects || mv.permanentEffects) || {}).skillCostMultiplier) || 0;
  // Equipped brush effects multiply (the game's brush code).
  const col = mv.collectibles || {};
  const equippedEffects = {};
  for (const br of (col.brushes || []).filter((x) => (col.equipped || []).includes(x.id))) {
    for (const [k, v] of Object.entries(br.effects || {})) equippedEffects[k] = (equippedEffects[k] || 1) * (Number(v) || 1);
  }

  return {
    state, data, now, fund, mv, universe, universes, currencies, thresholds, P, ta, maxVictories,
    victories, hidden, info, skillById, chain, gap, claimable, fights, deadLink, cut, eff, runMinutes, softcapN: softcapN(universe),
    quintessenceLog, pendingLog, lifetimeLog, redrawCount, softcapBaseLog, skillDiscount, equippedEffects,
    target: gap ? gap.currency : null,
    doubling: doublingMinutes(history, redrawCount, pendingLog, now),
    codes: secretCodeStatus(state, data, now),
  };
}

// Sort order for fights you can't win yet: highest simulated win rate, then longest survival.
const survival = (f) => (f.ttd === Infinity ? 1e9 : f.ttd);
// `boosted` is the win rate with double ATK and HP (set in buildContext for fights you lose).
const nearerFirst = (a, b) => (b.winRate - a.winRate) || ((b.boosted || 0) - (a.boosted || 0)) || (survival(b) - survival(a));

const paysCurrency = (f, c) => c && f.rewards.some((r) => r.currency === c && r.amount > 0);
const rewardText = (f) => f.rewards.map((r) => r.currency).join(', ') || 'stats only';

function bestBoosterTarget(ctx) {
  const fresh = ctx.fights.filter((f) => f.wins === 0 && f.verdict === 'win');
  const pick = fresh.find((f) => paysCurrency(f, ctx.target)) || fresh[0];
  return pick || null;
}

// ---------- progress checks for "Do now" ----------

const DEATH_WINDOW_MS = 15 * 60000;
const DEATH_REPEATS = 3;      // deaths to one sketch inside the window before it is called out
const STALL_MINUTES = 5;      // no wins for this long counts as stalled
const SLOW_DOUBLING_MIN = 10; // players' cue for "slowing down"
const BASIC_STATS = new Set(['maxHp', 'attack', 'attackSpeed', 'minDamage', 'maxDamage', 'immunities', 'vulnerability']);

// The milestone to aim at: the broken link of the Concept chain, else the nearest unclaimed one
// within about 100×.
function milestoneGoal(ctx) {
  const open = (c) => ctx.thresholds[c.milestone] !== undefined && !ctx.claimable.includes(c);
  if (ctx.gap) return open(ctx.gap) ? ctx.gap : null;
  const near = ctx.chain.filter((c) => open(c) && c.earnedLog > -Infinity)
    .map((c) => ({ c, left: ctx.thresholds[c.milestone] - c.earnedLog }))
    .filter((x) => x.left <= 2).sort((a, b) => a.left - b.left)[0];
  return near ? near.c : null;
}

// The sketch to farm for that milestone: most of the currency per second of fighting (one fight is
// 1 + Victory Lap victories, each decayed by the wins before it), among the ones whose remaining
// wins pay at least USEFUL_SHARE of what is left. Pay is the game's: multipliers, exponent, feats,
// boost and the brush the fight gets. A big base amount alone misled it: Demon Hand's Spray ×66.6
// a win looked best per second, but its whole run pays about 1M of a 3B gap.
const USEFUL_SHARE = 0.01;
function milestoneTarget(ctx) {
  const goal = milestoneGoal(ctx);
  if (!goal) return null;
  const cur = goal.currency;
  const d = Number(ctx.fund.rewardDecay) || 0;
  const perFight = 1 + Math.max(0, Number(ctx.fund.extraVictoriesPerWin) || 0);
  const decayed = (from, to) => { let t = 0; for (let k = from; k < to; k++) t += 1 / (1 + k * d); return t; };
  const need = ctx.thresholds[goal.milestone];
  const leftLog = goal.earnedLog === -Infinity ? need : goal.earnedLog >= need ? -Infinity : need + Math.log10(1 - Math.pow(10, goal.earnedLog - need));
  const payers = [];
  for (const f of ctx.fights) {
    const x = ctx.info.get(f.id);
    const winLog = x ? fightRewardLog(ctx, x, cur) : -Infinity;
    if (winLog === -Infinity) continue;
    const wins = Math.max(0, f.wins || 0);
    const rest = decayed(wins, ctx.maxVictories);
    payers.push({ f, restLog: rest > 0 ? winLog + Math.log10(rest) : -Infinity,
      rateLog: winLog + Math.log10(Math.max(1e-12, decayed(wins, Math.min(ctx.maxVictories, wins + perFight)))) - Math.log10(Math.max(1, f.ttk)) });
  }
  const share = (p) => Math.pow(10, p.restLog - leftLog);
  const open = payers.filter((p) => p.restLog > -Infinity && (p.f.verdict === 'win' || p.f.verdict === 'slow'));
  const useful = open.filter((p) => share(p) >= USEFUL_SHARE).sort((a, b) => b.rateLog - a.rateLog);
  const biggest = open.slice().sort((a, b) => b.restLog - a.restLog)[0] || null;
  const allLog = open.reduce((t, p) => addLog(t, p.restLog), -Infinity);
  const nearest = payers.filter((p) => p.f.verdict === 'close' || p.f.verdict === 'lose').map((p) => p.f).sort(nearerFirst)[0] || null;
  const left = Math.pow(10, need - goal.earnedLog);
  const pick = (p) => (p ? { ...p.f, restLog: p.restLog, share: share(p) } : null);
  return { goal, cur, best: pick(useful[0]), second: pick(useful[1]), nearest, leftLog,
    tooSmall: open.length > 0 && !useful.length, biggest: pick(biggest), allLog, allShare: Math.pow(10, allLog - leftLog),
    proven: pick(useful.find((p) => p.f.wins > 0)),
    progress: `${cur} earned this Redraw: ${fmtLog(goal.earnedLog)} of ${fmtLog(need)}${Number.isFinite(left) ? ` (${left < 10 ? left.toFixed(1) : Math.round(left)}× to go)` : ''}.` };
}
const shareText = (x) => (x >= 0.995 ? 'all' : x < 0.01 ? 'under 1%' : `${Math.round(x * 100)}%`);

// "At the current rate (generators included) about X to go", or a note that it isn't growing.
function etaText(ctx, cur, targetLog) {
  const eta = etaMinutes(ctx, cur, targetLog);
  if (eta === null) return 'Generators count toward milestones too.';
  if (eta === Infinity) return `${cur} is not growing right now.`;
  if (eta > OUT_OF_REACH_MIN) return `At the current rate (generators included) it is out of reach in this Redraw.`;
  return `At the current rate (generators included) that takes about ${fmtSecs(eta * 60)}.`;
}

function milestoneTargetItem(ctx) {
  const t = milestoneTarget(ctx);
  if (!t) return null;
  const label = `${t.cur} Milestone ${t.goal.milestone + 1}`;
  if (!t.best && t.tooSmall) {
    return { kind: 'tip', text: `No sketch you can beat pays enough ${t.cur} for ${label}.`,
      sub: `All their remaining wins together pay about ${fmtLog(t.allLog)} of the ${fmtLog(t.leftLog)} still needed (${shareText(t.allShare)}); the most is ${t.biggest.name}'s ${fmtLog(t.biggest.restLog)}. ${t.progress} ${etaText(ctx, t.cur, ctx.thresholds[t.goal.milestone])}${t.nearest ? ` ${t.nearest.name} pays ${t.cur} too once you can beat it.` : ''}` };
  }
  if (!t.best) {
    return { kind: 'tip', text: `No sketch you can beat pays ${t.cur} yet (${label}).`,
      sub: `${t.nearest ? `Nearest: ${t.nearest.name} (${t.nearest.verdict === 'close' ? `wins ${Math.round(t.nearest.winRate * 100)}%` : 'not winnable yet'}). ` : `Nothing in this Redraw pays ${t.cur}. `}${t.progress} ${etaText(ctx, t.cur, ctx.thresholds[t.goal.milestone])}` };
  }
  const f = t.best;
  const limit = Number(ctx.state.reviewAuditLimit) || 0;
  const audit = ctx.state.reviewAuditUnlocked && limit && f.wins >= limit
    ? ` Portfolio Review stops at your Review Audit of ${limit}, so raise it or fight ${f.name} by hand.` : '';
  if (f.wins === 0) {
    // Never beaten this Redraw: the estimate is all there is, and it ignores most special stats.
    const tricks = Object.keys((ctx.info.get(f.id) || {}).stats || {}).filter((k) => !BASIC_STATS.has(k)).map(camelWords);
    return { kind: 'do', text: `Try ${f.name} for ${label}.`,
      sub: `It would pay the most ${t.cur} per second (its wins pay about ${fmtLog(f.restLog)}, ${shareText(f.share)} of what is left), but you have not beaten it this Redraw. The estimate says a likely win (~${fmtSecs(f.ttk)} a fight)${tricks.length ? `, though it does not model its ${tricks.slice(0, 4).join(', ')}` : ''}. ${t.proven ? `If it goes badly, farm ${t.proven.name} instead (${t.proven.wins}/${ctx.maxVictories} wins). ` : ''}${t.progress}${t.nearest ? ` ${t.nearest.name} pays ${t.cur} too once you can beat it.` : ''}` };
  }
  return { kind: 'do', text: `Target ${f.name} for ${label}.`,
    sub: `It pays the most ${t.cur} per second of the sketches you can beat (${f.wins}/${ctx.maxVictories} wins, ~${fmtSecs(f.ttk)} a fight; its remaining wins pay about ${fmtLog(f.restLog)}, ${shareText(f.share)} of what is left). ${t.progress}${audit}${t.second ? ` Next best: ${t.second.name}.` : ''}${t.nearest ? ` ${t.nearest.name} pays ${t.cur} too once you can beat it.` : ''}` };
}

// Sketches that killed the player several times in the last few minutes.
function deathItems(ctx) {
  const tally = new Map();
  for (const d of ctx.deaths) {
    const e = tally.get(d.id) || { n: 0, first: d.t };
    e.n += d.n; e.first = Math.min(e.first, d.t);
    tally.set(d.id, e);
  }
  const items = [];
  for (const [id, e] of [...tally].sort((a, b) => b[1].n - a[1].n)) {
    if (e.n < DEATH_REPEATS || items.length >= 2) continue;
    const s = ctx.info.get(id);
    if (!s) continue;
    const wins = ctx.victories[id] || 0;
    const est = estimateFight(ctx.P, s, ctx.universe, ctx.ta);
    const tricks = Object.keys(s.stats || {}).filter((k) => !BASIC_STATS.has(k)).map(camelWords);
    const parts = [];
    const pct = Math.round(est.winRate * 100);
    if (est.winRate === 0) parts.push(`Simulated: you win 0% of fights${est.ttd !== Infinity ? ` and die in ~${fmtSecs(est.ttd)}` : ' (neither side dies within 5 min)'}.`);
    else parts.push(`Simulated: you win about ${pct}% of fights${est.verdict === 'win' ? ', so you may be unlucky or something the simulator skips is deciding it' : ''}.`);
    if (tricks.length) parts.push(`It has ${tricks.slice(0, 5).join(', ')}.`);
    parts.push(`${ctx.state.portfolioPriorityUnlocked ? 'Hide it or drop its priority' : 'Hide it'} so ${ctx.state.autoChallengeActive ? 'Auto-Challenge' : 'you'} stop${ctx.state.autoChallengeActive ? 's' : ''} losing time to it, and come back after more wins elsewhere.`);
    if (ctx.state.showdownUnlocked && typeof ctx.state.showdownCooldownStart !== 'number') parts.push('Showdown is ready: this is a good use for it.');
    const t = milestoneTarget(ctx);
    if (t && (s.rewards || []).some((r) => r.currency === t.cur && r.amount > 0)) parts.push(`It pays ${t.cur}, so it is worth coming back to.`);
    const mins = Math.max(1, Math.round((ctx.now - e.first) / 60000));
    items.push({ kind: 'do', text: `You keep dying to ${s.name}: ${e.n} deaths in the last ${mins} min${wins ? ` (${wins} wins so far)` : ''}.`, sub: parts.join(' ') });
  }
  return items;
}

// Minutes since the last win in this Redraw, as far back as the readings go (null if unknown
// or if wins are still coming).
function minutesWithoutWin(ctx) {
  const wins = Number(ctx.state.redrawVictories);
  if (!Number.isFinite(wins)) return null;
  let since = null;
  for (let i = ctx.history.length - 1; i >= 0; i--) {
    const h = ctx.history[i];
    if (h.redrawCount !== ctx.redrawCount || h.victories !== wins) break;
    since = h.t;
  }
  const mins = since === null ? 0 : (ctx.now - since) / 60000;
  return mins >= STALL_MINUTES ? mins : null;
}

function slowdownItem(ctx, redrawNow) {
  if (redrawNow && minutesWithoutWin(ctx) === null) return null; // the Redraw item already says it
  // Waiting with nothing left to beat or claim (fights maxed or out of reach) is not slowing down.
  if (!ctx.claimable.length && !ctx.fights.some((f) => f.verdict !== 'lose')) return null;
  const divisor = Boolean(((ctx.universe || {}).constraints || {}).quintessenceRedrawMinutesDivisor);
  const stalled = minutesWithoutWin(ctx);
  const growth = divisor ? null : qeGrowth(ctx);
  const slow = Boolean(growth && growth.ratio < 1);
  if (!slow && stalled === null) return null;
  const limit = Number(ctx.state.reviewAuditLimit) || 0;
  const beatable = ctx.fights.filter((f) => f.verdict === 'win');
  const steps = [];
  if (ctx.claimable.length) steps.push('claim the milestone above');
  if (stalled !== null && ctx.state.reviewAuditUnlocked && limit && beatable.length && beatable.every((f) => f.wins >= limit)) {
    steps.push(`raise Review Audit above ${limit} (every sketch you can beat has reached it)`);
  }
  const t = milestoneTarget(ctx);
  if (t && t.best) steps.push(`farm ${t.best.name} for ${t.cur} Milestone ${t.goal.milestone + 1}`);
  const skips = Math.floor(Number(ctx.state.timeSkipCharges) || 0);
  if (ctx.fund.timeSkipsUnlocked && skips >= 1) steps.push(`use a Temporal Skip (${skips} stored)`);
  const next = ctx.fights.filter((f) => f.verdict === 'close' || (f.verdict === 'lose' && f.boosted >= 0.5)).sort(nearerFirst)[0];
  if (next) steps.push(`work toward ${next.name}, the nearest sketch you can't beat yet`);
  const hold = redrawAdvice(ctx).hold;
  const last = redrawNow || hold ? '' : ' If none of that moves it and you are playing actively, a Redraw is next; going AFK, leave it running.';
  const what = [slow ? 'this run now grows QE slower than its average' : '',
    stalled !== null ? `no wins for ${Math.round(stalled)} min` : ''].filter(Boolean).join(' and ');
  return { kind: 'do', text: `You're slowing down: ${what}.`,
    sub: `${steps.length ? `In order: ${steps.join('; ')}.` : 'Nothing left to unlock in this Redraw.'}${last}` };
}

// ---------- sections ----------

function doNow(ctx) {
  const { state, fund } = ctx;
  const items = [];
  for (const c of ctx.claimable) {
    items.push({ kind: 'do', text: `Claim ${c.currency} Milestone ${c.milestone + 1} in the Conceptual Synthesizer.`,
      sub: state.conceptualBridgeUnlocked ? 'Conceptual Bridge only re-applies milestones from earlier Redraws.' : 'Milestones are not applied until you click them.' });
  }
  const fightNow = artistFightItem(ctx);
  if (fightNow) items.push(fightNow);
  items.push(...deathItems(ctx));
  const toolItem = artistToolItem(ctx);
  if (toolItem) items.push(toolItem);
  // A weak board shows in the first minutes, before any time has gone into the run.
  if (ctx.runMinutes < 20) {
    try { beatEveryRun(ctx); } catch { /* shown in Every run */ }
    if (ctx.weakStart) items.push({ kind: 'do', text: 'Weak board: set the guarantees and Redraw now.', sub: `A run with the guarantees in Plan › Run, Every run reaches ${ctx.weakStart}. This one is only just started, so little is lost.` });
  }
  const wrongBrush = wrongBrushItem(ctx);
  if (wrongBrush) items.push({ ...wrongBrush, module: 'brushes' }); // hidden with the Brushes module off
  const targetItem = milestoneTargetItem(ctx);
  if (targetItem) items.push(targetItem);
  const slowItem = slowdownItem(ctx, redrawAdvice(ctx).now);
  if (slowItem) items.push(slowItem);
  if (ctx.codes.now.length) {
    const speed = ctx.codes.now.filter((c) => c.kind === 'battleSpeedup').reduce((s, c) => s + c.minutes, 0);
    items.push({ kind: 'do', text: `Redeem ${ctx.codes.now.length} secret code${ctx.codes.now.length > 1 ? 's' : ''} in the game's Secret Codes window`,
      sub: `${ctx.codes.now.map((c) => `${c.text} (${c.reward})`).join(' · ')}${speed ? `. Speedup from codes is added in full, not capped.` : ''}` });
  }
  for (const c of ctx.codes.later.filter((x) => x.action)) {
    items.push({ kind: 'do', text: `Unlock code ${c.text} (${c.reward})`, sub: `It needs ${c.action}. Then redeem it in the Secret Codes window.` });
  }
  const brush = brushAdvice(ctx);
  if (brush) items.push({ ...brush, module: 'brushes' });
  const covered = coveredBrushItem(ctx);
  if (covered) items.push({ ...covered, module: 'brushes' });
  if (state.rewardBoosterUnlocked) {
    const allowed = 1 + (Number(fund.rewardBoosterUses) || 0);
    const used = (state.boostedSketchIds || []).length;
    if (used < allowed) {
      // The Every run picks (Scraps and guaranteed sketches worth the most, or crossing a Concept milestone),
      // the ones not boosted or beaten yet; else the first unbeaten sketch paying the target.
      try { beatEveryRun(ctx); } catch { /* falls back below */ }
      const runWins = state.sketchRunVictories || {};
      const boosted = state.boostedSketchIds || [];
      const open = (ctx.boosterPicks || []).filter((p) => !boosted.includes(p.id) && !(num(runWins[p.id]) > 0)).slice(0, allowed - used);
      const pct = fund.rewardBoosterEffect || 50;
      const t = open.length ? null : bestBoosterTarget(ctx);
      if (ctx.boosterWait) items.push({ kind: 'note', text: `Hold your Reward Booster (${allowed - used} left this Redraw).`,
        sub: `Still simulating which sketch is worth the most (${ctx.boosterWait} left, about a second a reading), and a boost can't be moved. The pick shows here when that's done.` });
      else items.push({ kind: 'do', text: `Reward Booster unused (${allowed - used} left this Redraw).`,
        sub: open.length ? `Put it on ${open.map((p) => p.name).join(' and ')} before ${open.length > 1 ? 'their' : 'its'} first win: ${open.length > 1 ? 'they are' : 'it is'} worth the most of your Scraps and guaranteed sketches (see Every run). It boosts future wins by +${pct}%.`
          : t ? `Put it on ${t.name} before its first win (pays ${rewardText(t)}). It boosts future wins by +${pct}%.`
            : 'Use it on a sketch you can beat before its first win; it only boosts future wins.' });
    }
  }
  const skips = Math.floor(Number(state.timeSkipCharges) || 0);
  const maxSkips = Number(fund.maxTimeSkips) || 0;
  if (fund.timeSkipsUnlocked && maxSkips && skips >= maxSkips) {
    items.push({ kind: 'do', text: `Temporal Skips are full (${skips}/${maxSkips}); new charges are being wasted.`,
      sub: `${ctx.gap ? `Best right after you claim ${ctx.gap.currency} Milestone 1, when the Concept chain is longest.` : 'Each skip runs the Concept chain forward; use them now.'} A skip also resets the Showdown and Meditation cooldowns, so use those first.` });
  } else if (fund.timeSkipsUnlocked && skips >= 1) {
    // useTimeSkip in the game clears both cooldown starts (patch v0.977x).
    const left = (start, ms) => (typeof start === 'number' ? Math.max(0, start + ms - ctx.now) / 60000 : 0);
    const sd = state.showdownUnlocked ? left(state.showdownCooldownStart, Math.max(0, 30 * 60000 - (Number(fund.showdownCooldownReduction) || 0) * 60000)) : 0;
    const md = state.preBattleMeditationUnlocked ? left(state.meditationCooldownStart, (Number(fund.meditationCooldownMax) || 0) * 1000) : 0;
    if (sd >= 10 && (md >= 10 || !state.preBattleMeditationUnlocked)) {
      items.push({ kind: 'tip', text: `A Temporal Skip (${skips} stored) would reset Showdown${md >= 10 ? ' and Meditation' : ''} now.`,
        sub: `Showdown has ${Math.ceil(sd)} min left${md >= 10 ? `, Meditation ${Math.ceil(md)} min` : ''}. The skip also runs ${Number(fund.timeSkipDurationMinutes) || 30} minutes of Generators and the Synthesizer.` });
    }
  }
  const speedMax = (Number(fund.maxBattleSpeedup) || 0) * 60;
  if (fund.battleSpeedupUnlocked && speedMax && (Number(state.battleSpeedupSeconds) || 0) >= speedMax - 1) {
    items.push({ kind: 'tip', text: 'Battle Speedup is full; turn it on while farming so charge is not wasted.' });
  }
  if (state.reviewAuditUnlocked && ctx.maxVictories) {
    // Wins on a sketch also pay its stat rewards, and those are what make the next sketch
    // beatable. A low audit (5) left the player too weak for Six-Fingered Hand; 20 was enough.
    const limit = Number(state.reviewAuditLimit) || 0;
    const AUDIT_FLOOR = Math.min(20, ctx.maxVictories);
    const decay = Number(fund.rewardDecay) || 0;
    const paid = (wins) => { let s = 0; for (let k = 0; k < wins; k++) s += 1 / (1 + k * decay); return s; };
    const blocked = ctx.fights.filter((f) => f.verdict === 'close' || f.verdict === 'lose');
    const freshWins = ctx.fights.filter((f) => f.verdict === 'win' && f.wins < AUDIT_FLOOR);
    const pinnacle = num((state.skillLevels || {})['fund-quintessence-max-victory']) > 0;
    if (limit && limit < AUDIT_FLOOR && blocked.length) {
      const share = Math.round(100 * paid(limit) / paid(AUDIT_FLOOR));
      items.push({ kind: 'do', text: `Raise Review Audit from ${limit} to ${AUDIT_FLOOR} or more.`,
        sub: `${blocked.length} visible sketch${blocked.length > 1 ? 'es are' : ' is'} not a safe win yet (nearest: ${[...blocked].sort(nearerFirst)[0].name}). Every win also pays a sketch's stat rewards, and ${limit} wins give only about ${share}% of what ${AUDIT_FLOOR} wins give, so a low audit leaves you too weak for the next sketches.` });
    } else if (limit > AUDIT_FLOOR && freshWins.length && !blocked.length) {
      items.push({ kind: 'tip', text: `Review Audit could come down from ${limit} to ${AUDIT_FLOOR}.`,
        sub: `Nothing visible is blocking you, and ${freshWins.length} beatable sketch${freshWins.length > 1 ? 'es have' : ' has'} fewer than ${AUDIT_FLOOR} wins, so a quicker sweep reaches them sooner. Don't go lower: the stat rewards from those wins are what beat the next sketches. Raise it again if Portfolio Review starts losing.${pinnacle ? ' With Quintessence Pinnacle, max sketches early in a run instead: each one raises the QE gained after it, not what is already pending.' : ''}` });
    } else if (limit < ctx.maxVictories && !freshWins.length && ctx.fights.some((f) => f.verdict === 'win')) {
      items.push({ kind: 'tip', text: `Every beatable sketch has ${AUDIT_FLOOR}+ wins: raise Review Audit to ${ctx.maxVictories} to squeeze them.` });
    }
  }
  const r = redrawAdvice(ctx);
  if (r.now) items.push({ kind: 'do', text: r.headline, sub: r.sub });
  if (state.popCritiqueUnlocked) {
    // Each attempt wagers 10% of the current balance; c correct answers (of 5) return the wager
    // ×(1 + c), and the profit counts as earned. Perfect runs chained on one currency add
    // 0.5, 1.25 and 2.375 × the starting balance to "earned".
    const left = POP_CRITIQUE_ATTEMPTS - (Number(state.popCritiqueAttemptsUsed) || 0);
    const goal = ctx.gap || milestoneGoal(ctx);
    if (left > 0 && goal) {
      const need = ctx.thresholds[goal.milestone];
      const shortLog = need + Math.log10(1 - Math.pow(10, Math.min(0, goal.earnedLog - need)));
      const balLog = lg((state.currencies || {})[goal.currency]);
      const k = [0.5, 1.25, 2.375].findIndex((x, i) => i < left && balLog + Math.log10(x) >= shortLog);
      if (goal.earnedLog < need && k >= 0) {
        items.push({ kind: 'tip', text: `Pop Critique could finish ${goal.currency} Milestone ${goal.milestone + 1}: ${k + 1} perfect run${k ? 's' : ''} on ${goal.currency}.`,
          sub: `You are ${fmtLog(shortLog)} short and hold ${fmtLog(balLog)}. Each attempt wagers 10% of your balance and a perfect run returns it ×6. ${left} attempt${left > 1 ? 's' : ''} left this Redraw.` });
      }
    }
  }
  if (!items.length) items.push({ kind: 'ok', text: 'Nothing urgent. Keep farming the sketches in the Fight plan.' });
  return items;
}

function milestones(ctx) {
  const items = [];
  const perks = new Set(ctx.mv.firstClearPerkIds || []);
  const permanent = (cur) => cur === 'Graphite' || ((cur === 'Wax' || cur === 'Charcoal') && perks.has('preserve-wax-charcoal-milestones'));
  if (ctx.gap) {
    items.push({ kind: 'do', text: `Next target: ${ctx.gap.currency} Milestone 1.`,
      sub: `It switches on the next link of the Concept chain (${ctx.gap.currency} Concepts feed ${ctx.currencies[ctx.gap.index - 1]} Concepts), which makes QE grow much faster through the run.` });
  }
  for (const c of ctx.chain) {
    if (c.index >= ctx.cut) continue;
    if (c.earnedLog === -Infinity && c.milestone === 0) continue;
    const next = ctx.thresholds[c.milestone];
    if (next === undefined) { items.push({ kind: 'ok', text: `${c.currency}: all milestones reached` }); continue; }
    const frac = Math.max(0, Math.min(1, c.earnedLog === -Infinity ? 0 : (next < 6 ? Math.pow(10, c.earnedLog - next) : c.earnedLog / next)));
    const ready = c.earnedLog >= next - 1e-9;
    const gain = c.milestone === 0 ? 'switches this link on' : `×${fmtLog(milestoneStepLog(c.milestone + 1))} QE gain`;
    const eta = ready ? null : etaMinutes(ctx, c.currency, next);
    items.push({
      kind: ready ? 'do' : (ctx.gap && c.currency === ctx.gap.currency ? 'focus' : 'meter'),
      text: `${c.currency}  M${c.milestone} → M${c.milestone + 1}${permanent(c.currency) ? ' (permanent)' : ''}`,
      sub: `${fmtLog(c.earnedLog)} / ${fmtLog(next)} earned this Redraw · ${gain}${ready ? ' · ready to claim' : eta === Infinity ? ' · not growing now' : eta > OUT_OF_REACH_MIN ? ' · out of reach this Redraw at the current rate' : eta ? ` · ~${fmtSecs(eta * 60)} at the current rate` : ''}${next >= 6 ? ' (bar on a log scale)' : ''}`,
      bar: frac,
    });
  }
  if (ctx.deadLink) {
    const above = ctx.chain.filter((c) => c.index > ctx.cut && (c.milestone > 0 || c.earnedLog > -Infinity)).map((c) => c.currency);
    items.push({ kind: 'skip', text: `The Concept chain stops at ${ctx.deadLink.currency} in this universe.`,
      sub: `This universe pays no ${ctx.deadLink.currency}, so its Milestone 1 can't be reached${above.length ? `, and ${above.join(', ')} milestones add nothing to QE here. Their currencies are still useful for tools and the Artist` : ''}.` });
  }
  items.push({ kind: 'note', text: 'Milestones count all currency earned in this Redraw (battles and generators), so spending never sets you back. Each step from M2 multiplies QE: M2–M4 ×1000 each, M5–M7 ×1M each.' });
  return items;
}

function redrawAdvice(ctx) {
  const { pendingLog, softcapBaseLog } = ctx;
  const n = ctx.softcapN;
  const tier = softcapTier(pendingLog, softcapBaseLog);
  const divLog = softcapDivisorLog(tier, n, Number(ctx.eff.softcapMilestonePenaltyReduction) || 0);
  const capText = tier ? `Softcap tier ${tier}: QE gain ÷${fmtLog(divLog)}${n > 1 ? ` (each tier ÷${2 * n} in this universe, not ÷2)` : ''}.` : 'Not at the softcap yet.';
  const c = (ctx.universe && ctx.universe.constraints) || {};
  const art = artistOdds(ctx);
  if (art && art.ready) {
    return { tier, now: false, hold: true, headline: `Don't Redraw: you can beat the Artist in this run (${oddsText(art.now.winRate)} a try).`,
      sub: `${art.now.winRate >= 0.9 ? 'A' : 'That is a'}${triesText(art.now.winRate, art.now.avgFight).slice(1)}; a Redraw resets your ATK and HP. ${capText}` };
  }
  if (c.quintessenceRedrawMinutesDivisor) {
    return { tier, now: false, headline: 'This universe divides Redraw QE by minutes in the Redraw.',
      sub: 'Redraw once pending QE grows slower than the square of the run time, i.e. when doubling the run time no longer quadruples pending QE.' };
  }
  const perm = permanentMilestoneInReach(ctx);
  const vs = perm ? redrawVsWait(ctx, perm) : null;
  if (vs && vs.faster === 'fresh') {
    return { tier, now: true, vs, headline: `Redraw now: a fresh run reaches ${perm.currency} Milestone ${perm.level} sooner (${fmtSecs(vs.freshSec)} vs ${fmtSecs(vs.waitSec)}).`,
      sub: `Buy ${vs.buys.join(', ')} with the banked QE right after. ${capText}` };
  }
  if (perm) {
    return { tier, now: false, hold: true, vs, headline: `Keep this Redraw going for ${perm.currency} Milestone ${perm.level} (~${fmtSecs(perm.eta * 60)} at the current rate).`,
      sub: `It is permanent and multiplies QE gain ×${fmtLog(milestoneStepLog(perm.level))} for the rest of this universe, worth far more than a Redraw now. Leaving it running overnight or AFK is fine: generators and the Synthesizer keep going offline${ctx.fund.timeSkipsUnlocked && Number(ctx.state.timeSkipCharges) >= 1 ? `, and each Temporal Skip adds ${Number(ctx.fund.timeSkipDurationMinutes) || 30} minutes of their output at once` : ''}. ${capText}` };
  }
  const tool = artistTool(ctx);
  if (tool && tool.haveLog < tool.costLog && (tool.payers.length || tool.growing || tool.unknown)) {
    return { tier, now: false, hold: true, headline: "Don't Redraw before buying the Artist tool.",
      sub: `A Redraw zeroes your ${tool.cur} (${fmtLog(tool.haveLog)} of ${fmtLog(tool.costLog)}); the unlock itself stays. ${capText}` };
  }
  if (art && art.nearHours !== null) {
    return { tier, now: false, hold: true, headline: `Keep this run going: the Artist is about ${fmtSecs(Math.max(60, art.nearHours * 3600))} away.`,
      sub: `At this Redraw's growth you reach ATK ${fmt(art.at.atk)} and HP ${fmt(art.at.hp)} by then (now ${fmt(ctx.P.attack)} and ${fmt(ctx.P.maxHp)}), which wins ${oddsText(art.target.winRate)} a try: enough on Auto Retry. ${capText}` };
  }
  const g = qeGrowth(ctx);
  if (g && g.ratio < 1) {
    return { tier, now: true, headline: 'Redraw now, if you are playing actively.',
      sub: `This run adds to lifetime QE ${g.ratio > 0 ? `${(1 / g.ratio).toFixed(1)}× slower than` : 'nothing, against'} its own average, so a fresh run would grow it faster. Going AFK or to bed? Leave it running instead: it still adds QE. ${capText}` };
  }
  if (g) {
    return { tier, now: false, headline: `Keep going: this run still grows lifetime QE ${g.ratio === Infinity ? 'fast' : `${g.ratio.toFixed(1)}× faster than its average`}.`,
      sub: `Redraw once that falls below 1×. ${capText}` };
  }
  return { tier, now: false, headline: tier ? `Softcap tier ${tier}.` : 'Not at the softcap yet.',
    sub: `${tier ? `${capText} ` : ''}Give the helper a few minutes of readings in this Redraw to judge the timing.` };
}

function redraw(ctx) {
  const { state } = ctx;
  const r = redrawAdvice(ctx);
  const items = [];
  const minutes = state.lastRedrawTime ? (ctx.now - state.lastRedrawTime) / 60000 : null;
  items.push({ kind: r.now ? 'do' : 'tip', text: r.headline, sub: r.sub });
  if (r.vs) items.push(redrawVsWaitItem(ctx, r.vs));
  const divisorUniverse = Boolean(((ctx.universe || {}).constraints || {}).quintessenceRedrawMinutesDivisor);
  if (ctx.doubling !== null && !divisorUniverse) {
    const d = ctx.doubling;
    items.push({ kind: 'note',
      text: d === Infinity ? 'Pending QE is not growing right now.' : `Pending QE doubles every ${fmtSecs(d * 60)}.`,
      sub: 'Doubling slows as a run goes on; the headline above compares this run\u2019s growth with its average instead of using a fixed time.' });
  } else if (!r.now) {
    items.push({ kind: 'note', text: 'About to go AFK or to bed? Don\'t Redraw first: a running Redraw keeps adding QE while you are away.' });
  }
  if (divisorUniverse) {
    // The divisor is (activeTime + offlineTime) / 60; skips and Battle Speedup add to neither.
    items.push({ kind: 'tip', text: 'Temporal Skips don\'t count toward the minutes divisor.',
      sub: 'It only counts real active and offline time, so a skip (and Battle Speedup) adds QE without adding minutes. Spend skips inside a run here.' });
  }
  items.push({ kind: 'note', text: `Pending ${fmtLog(ctx.pendingLog)} · banked ${fmtLog(ctx.quintessenceLog)} · softcap starts at ${fmtLog(ctx.softcapBaseLog)}`,
    sub: `${minutes !== null ? `${fmtSecs(minutes * 60)} into Redraw ${ctx.redrawCount + 1}. ` : ''}The softcap base is this universe's lifetime QE, so every push run raises the next ceiling.` });
  if (!r.now && ctx.gap && ctx.pendingLog < ctx.softcapBaseLog) {
    items.push({ kind: 'tip', text: `Don't Redraw before ${ctx.gap.currency} Milestone 1.`,
      sub: 'Without that link of the Concept chain the run stays slow; earlier runs ending here is why lifetime QE grew little.' });
  }
  const perks = new Set(ctx.mv.firstClearPerkIds || []);
  const cfg = state.autoRedrawConfig || {};
  if (perks.has('auto-redraw')) {
    if (!cfg.enabled || !cfg.softcapEnabled) items.push({ kind: 'tip', text: `Set Auto-Redraw to a softcap tier and turn it on${ctx.softcapN > 1 ? ` (tiers are ÷${2 * ctx.softcapN} each here, so pick a lower tier than at Home)` : ' (tier 10 is a common choice)'}.` });
    else items.push({ kind: 'ok', text: `Auto-Redraw is on at softcap tier ${cfg.softcapTier}.` });
  }
  if (state.archiveTargetedRedrawUnlocked !== false) {
    items.push({ kind: 'note', text: 'Right after a real Redraw, pending QE is 0, so Exploratory Redraws cost almost nothing: use them to fill Glossary rarity counts that unlock skills.' });
  }
  return items;
}

// Plain-language reasons a sketch beats you, from its scaled stats against yours.
// `rawStats` gives the enemy's stats as they are (the Artist), instead of a sketch to scale.
function blockers(ctx, f, rawStats = null) {
  const s = rawStats ? { stats: rawStats } : ctx.info.get(f.id);
  if (!s) return [];
  const E = rawStats ? { ...rawStats } : scaleEnemy(s.stats || {}, ctx.universe);
  const P = ctx.P;
  const out = [];
  const imm = new Set(Array.isArray(E.immunities) ? E.immunities : []);
  const hit = (P.attack || 0) * ((P.minDamage || 75) + (P.maxDamage || 125)) / 200;
  const wall = (E.armor || 0) - (imm.has('armorPen') ? 0 : (P.armorPen || 0));
  if (wall > 0 && wall >= hit * 0.8) out.push(`its Armor (${fmt(E.armor)}) soaks ${wall >= hit ? 'all' : 'most'} of your ~${fmt(hit)} hits${imm.has('armorPen') ? ' and it ignores Armor Pen' : `; needs about ${fmt(wall - hit * 0.5)} more Armor Pen`} or damage over time (Poison, Plague, Curse)`);
  if ((E.dodge || 0) >= 30 && (P.accuracy || 0) < 30) out.push(`it dodges ${Math.round(E.dodge)}% of your hits; Accuracy (yours ${fmt(P.accuracy || 0)}) turns dodges into ×1.5 hits`);
  if ((E.parry || 0) >= 30 && (P.accuracy || 0) < 30) out.push(`it parries ${Math.round(E.parry)}% of your hits and reflects damage; Accuracy counters it`);
  const perSec = (k) => ((E[k] || 0) / 100) * (1000 / Math.max(100, E.attackSpeed || 3000)) * ctx.ta;
  if (perSec('poisonChance') >= 0.3) out.push(`its fast hits stack Poison (~${perSec('poisonChance').toFixed(1)}/s), each stack taking 0.1% of your max HP a second, so more HP does not help: kill it faster`);
  if ((E.curseChance || 0) >= 50) out.push('its Curse hurts you by its ATK every time you attack');
  if ((E.hypnotizeChance || 0) >= 50) out.push('Hypnotize makes you hit yourself with your own ATK');
  if ((E.berserk || 100) > 150) out.push(`below 25% HP it hits ×${Math.round(E.berserk) / 100}: finish it fast`);
  if ((E.execute || 100) > 150) out.push(`below 30% of your HP its hits do ×${Math.round(E.execute) / 100}`);
  const eHit = (E.attack || 0) * ((E.maxDamage || 125) / 100) * Math.max(1, (E.critChance || 0) > 20 ? (E.critDmg || 150) / 100 : 1);
  if (eHit >= (P.maxHp || 1) * 0.5) out.push(`its hits (up to ~${fmt(eHit)}) take half or more of your ${fmt(P.maxHp)} HP`);
  if ((E.critChance || 0) >= 40 && (E.critDmg || 150) >= 300 && (P.glancingBlow || 0) < 30) out.push(`it crits ${Math.round(E.critChance)}% for ×${Math.round(E.critDmg) / 100}; Glancing Blow halves crits`);
  // Energy Wave: about chance/100 stacks per attack, a tenth spent each second as that many plain
  // hits that skip dodge, block and armor. Inspiration (+1% damage a stack, no cap on enemies)
  // makes it and every hit grow the longer the fight goes.
  if ((E.energyWaveChance || 0) >= 100) {
    const perAtk = E.energyWaveChance / 100;
    const atkPerSec = 1000 / Math.max(100, E.attackSpeed || 3000);
    out.push(`its Energy Wave (~${Math.round(perAtk)} stacks a hit) spends a tenth of its stacks each second as hits of ${fmt(E.attack || 0)} that skip Armor, dodge and block: settles near ${fmt(perAtk * atkPerSec * (E.attack || 0))}/s before Inspiration. Kill it fast, or Energy Wave immunity`);
  }
  if ((E.inspirationChance || 0) >= 100) out.push(`it gains ~${Math.round(E.inspirationChance / 100)} Inspiration a second (+1% damage each, no cap for enemies), so it hits harder every second`);
  if ((E.blockChance || 0) >= 30 && (E.blockAmount || 0) >= hit * 0.5) out.push(`it blocks ${Math.round(E.blockChance)}% of hits for ${fmt(E.blockAmount)} or more (your hits ~${fmt(hit)}), often all of a hit`);
  if ((E.regen || 0) > 0) {
    const pdps = hit * 1000 / Math.max(100, P.attackSpeed || 3000) * ctx.ta;
    if (E.regen * ctx.ta >= pdps * 0.3) out.push(`it regenerates ${fmt(E.regen)} a tick (about ${Math.round(E.regen * ctx.ta / Math.max(1, pdps) * 100)}% of your damage a second); Freeze cuts regen, and over 100 stacks turns it into damage`);
  }
  if (Array.isArray(E.vulnerability)) {
    const [stat, x] = E.vulnerability;
    const label = camelWords(String(stat).replace(/Chance$/, ''));
    out.push(`its weakness is ${label}: ×${fmt(x)} here (you have ${fmt(P[stat] || 0)}${/Chance$/.test(stat) ? '%' : ''}). ${weaknessHow(stat, x, E)}`);
  }
  return out;
}

// What a vulnerability multiplies, in the game's rules, as advice.
function weaknessHow(stat, x, E) {
  switch (stat) {
    case 'hotPotatoChance': return `Your hits pass it Hot Potato stacks; each time it attacks holding them there is a 15% chance they explode for stacks × ${fmt(x)}. One stack is ${fmt(x)} damage (its HP ${fmt(E.maxHp || 0)})`;
    case 'thornsChance': return `Your Thorns stacks hurt it by stacks × ${fmt(x)} every time it hits you`;
    case 'balloonChance': return `Balloon stacks on it grow 25% a second and pop for stacks × ${fmt(x)}`;
    case 'irradiateChance': return `Irradiate on it deals stacks × ${fmt(x)} a second instead of the square root`;
    case 'energyWaveChance': return `Your Energy Wave hits it ×${fmt(x)}`;
    case 'critDmg': return `Your crits do ×${fmt(x)} more`;
    case 'bleedChance': return `Bleed recoil on it is ×${fmt(x)}`;
    case 'burnChance': return `Burn on it does ×${fmt(x)}`;
    case 'poisonChance': return `Poison on it does ×${fmt(x)}`;
    case 'blackFlameChance': return `Black Flame on it does ×${fmt(x)}`;
    case 'frailtyChance': return `Frailty on it adds ×${fmt(x)} more damage`;
    case 'parryDmg': return `Your parries reflect ×${fmt(x)} damage`;
    default: return `Your ${camelWords(String(stat).replace(/Chance$/, ''))} stacks on it count ×${fmt(x)}`;
  }
}

// What finishes the fights you win, from the simulator's damage tally over each win's last 10 s.
const WIN_HOW = {
  Hits: 'your hits',
  Plague: 'Plague: its stacks grow 10% a tick with no cap, so it outgrows the healing in the end',
  Burn: 'Burn', Poison: 'Poison', BlackFlame: 'Black Flame', Irradiate: 'Irradiate',
  EnergyWave: 'Energy Wave, which skips dodge, block and armor',
  Freeze: 'Freeze stacks over 100 turning its regen into damage',
  HotPotato: 'Hot Potato blowing up on it (it rolls on each of its attacks: grow, pass back, or explode for stacks × its weakness)',
  Backfire: 'its own attacks backfiring (Thorns, counters, Hypnotize)',
};
function howWin(r) {
  const top = (r.winBy || [])[0];
  if (!top) return '';
  const slow = Number.isFinite(r.winMedian) && r.winMedian > 30;
  if (top.src === 'Hits' && !slow) return '';
  const what = WIN_HOW[top.src] || camelWords(top.src);
  return `Wins come from ${what}${top.share < 0.8 ? ` (${Math.round(top.share * 100)}% of wins)` : ''}${slow ? `, typically ~${fmtSecs(r.winMedian)} in: survive that long` : ''}`;
}
// Odds too small for the normal 30-fight check: about 1 in N, with the time it takes on auto-retry.
function longShotText(ctx, ls) {
  if (!ls || !ls.wins) return '';
  const n = Math.round(1 / ls.winRate);
  const hours = ls.avgFight / ls.winRate / 3600;
  const how = WIN_HOW[(ls.winBy[0] || {}).src] || 'luck';
  return `Long shot: about 1 win in ${n.toLocaleString('en-US')} fights${ls.wins < 5 ? ` (rough: ${ls.wins} wins in ${ls.runs.toLocaleString('en-US')} simulated)` : ''}, through ${how}. A fight lasts ~${fmtSecs(ls.avgFight)}, so expect ~${fmtSecs(hours * 3600)} of auto-retry per win${ctx.state.autoRetryUnlocked ? '' : ' (needs the Auto Retry tool)'}`;
}

function fightPlan(ctx) {
  const { fights, target, maxVictories } = ctx;
  if (!fights.length) return [{ kind: 'note', text: 'No sketches left under Max Victories (or none visible in the save yet).' }];
  const rank = { win: 0, slow: 1, close: 2, lose: 3 };
  const sorted = [...fights].sort((a, b) => rank[a.verdict] - rank[b.verdict]
    || (paysCurrency(b, target) - paysCurrency(a, target))
    || (a.wins - b.wins) || (a.ttk - b.ttk));
  const items = [];
  const farm = sorted.filter((f) => f.verdict === 'win');
  const close = sorted.filter((f) => f.verdict === 'close' || f.verdict === 'slow');
  const lose = sorted.filter((f) => f.verdict === 'lose');
  if (target) items.push({ kind: 'note', text: `Sketches paying ${target} come first (your next milestone currency).` });
  const unsure = (f) => (f.unknown && f.unknown.length ? ` · odds uncertain: the helper does not know ${f.unknown.map(camelWords).join(', ')} (a game update?)` : '');
  for (const f of farm.slice(0, 8)) {
    items.push({ kind: paysCurrency(f, target) ? 'focus' : 'farm', text: `${f.name}  ${f.wins}/${maxVictories}`,
      sub: `Wins ${Math.round(f.winRate * 100)}% in ~${fmtSecs(f.ttk)} · pays ${rewardText(f)}${howWin(f) ? ` · ${howWin(f)}` : ''}${unsure(f)}` });
  }
  if (farm.length > 8) items.push({ kind: 'note', text: `+${farm.length - 8} more beatable sketches.` });
  for (const f of close.slice(0, 4)) {
    items.push({ kind: 'risky', text: `${f.name}  ${f.wins}/${maxVictories}`,
      sub: `${f.verdict === 'slow' ? `Winnable but slow (~${fmtSecs(f.ttk)})` : `Wins ${Math.round(f.winRate * 100)}% of fights`} · pays ${rewardText(f)}${howWin(f) ? ` · ${howWin(f)}` : ''}${f.verdict === 'close' ? ` · ${blockers(ctx, f).join('; ') || 'luck decides it'}` : ''}${unsure(f)}` });
  }
  if (lose.length) {
    // Closest fights first: those are the next to become beatable.
    const byChance = [...lose].sort(nearerFirst);
    const names = byChance.slice(0, 12).map((f) => `${f.name}${f.vulnerable ? ' (vulnerable: boosted here)' : ''}`);
    items.push({ kind: 'skip', text: `Can't win yet (${lose.length}): hide or skip`,
      sub: `${names.join(', ')}${lose.length > 12 ? `, +${lose.length - 12} more` : ''}. Nearest to beatable first.` });
    // What stops the nearest ones, and whether more HP or ATK would be enough.
    // The three nearest, plus any with a weakness to exploit (those need a plan, not more stats).
    const detail = [...byChance.slice(0, 3), ...byChance.slice(3).filter((x) => x.vulnerable)].slice(0, 6);
    for (const f of detail) {
      const s = ctx.info.get(f.id);
      const what = blockers(ctx, f);
      const tries = [['ATK ×2', { attack: 2 }], ['HP ×2', { maxHp: 2 }], ['ATK and HP ×2', { attack: 2, maxHp: 2 }]].map(([label, m]) => {
        const P2 = { ...ctx.P };
        for (const [k, x] of Object.entries(m)) P2[k] = (P2[k] || 0) * x;
        return [label, estimateFight(P2, s, ctx.universe, ctx.ta).winRate];
      });
      const good = tries.find(([, w]) => w >= 0.5);
      const ls = f.winRate === 0 ? longShot(ctx.P, s, ctx.universe, ctx.ta, { budgetMs: 150 }) : null;
      const lsText = longShotText(ctx, ls);
      items.push({ kind: 'locked', text: `${f.name}: ${what.length ? what[0] : 'out-fought on plain stats'}`,
        sub: `${what.slice(1).join('; ')}${what.length > 1 ? '. ' : ''}${good ? `With ${good[0]} you would win about ${Math.round(good[1] * 100)}%.` : `Even ATK and HP ×2 wins only ${Math.round(tries[2][1] * 100)}%: it needs a specific counter, not raw stats.`}${lsText ? ` ${lsText}.` : ''} Pays ${rewardText(f)}.` });
    }
  }
  items.push({ kind: 'note', text: 'Odds come from replaying the game’s own combat rules 30–120 times with your stats (every combat stat, Energy Wave and Inspiration included). The Prediction check below compares them with your real fights.' });
  return items;
}

// ---- Redraw vs wait, from the game's reward and generator rules ----
// A battle win pays (amount × (1 + mult/100) × featMedal)^(1 + exponent), then flat multipliers
// (brush, universe, booster ×1.5). Wins on one sketch decay: V wins pay the sum of 1/(1 + k × decay)
// for k = 0..V-1. A scaling generator pays 0.01% of the currency's battle earnings per second, times
// generatorMultiplier × <currency>GeneratorMultiplier × timeAcceleration. Flat multipliers are the
// same in this run and a fresh one, so only the skill-driven parts are modelled.
const SCALING_GENERATOR = { Graphite: 'graphitePlusUnlocked', Wax: 'waxOverdriveUnlocked', Charcoal: 'charcoalOverdriveUnlocked',
  Coffee: 'coffeeGeneratorUnlocked', Ink: 'inkGeneratorUnlocked', Marker: 'markerGeneratorUnlocked', Acrylic: 'acrylicGeneratorUnlocked',
  Spray: 'sprayGeneratorUnlocked', Photon: 'photonOverdriveUnlocked' };

function decaySum(wins, decay) {
  let t = 0;
  for (let k = 0; k < wins; k++) t += 1 / (1 + k * decay);
  return t;
}

// Battle earnings of `cur` from this run's beaten sketches, up to a constant factor.
function battleModel(ctx, cur, m) {
  const runWins = ctx.state.sketchRunVictories || {};
  const boosted = new Set(ctx.state.boostedSketchIds || []);
  const feat = Number(ctx.fund.featMedalMultiplier) > 1 ? Number(ctx.fund.featMedalMultiplier) : 1;
  const rows = [];
  for (const id of ctx.state.availableSketches || []) {
    const s = ctx.info.get(id);
    const w = num(runWins[id]);
    const r = s && (s.rewards || []).find((x) => x.currency === cur && x.amount > 0);
    if (!r || !w) continue;
    const wins = w >= ctx.maxVictories ? m.maxVictories : w;
    const v = Math.pow(r.amount * m.mult * feat, 1 + m.exp) * decaySum(wins, m.decay) * (boosted.has(id) ? 1.5 : 1);
    rows.push({ id, name: s.name, v });
  }
  return { total: rows.reduce((a, x) => a + x.v, 0), rows };
}

// Skills that raise battle earnings of `cur`, bought greedily (best gain per QE) with the QE a
// Redraw would bank. Returns the gain factor and what to buy.
function freshRunSkills(ctx, cur) {
  const k = curKey(cur);
  const base = { mult: 1 + num(ctx.fund[`${k}RewardMultiplier`]) / 100, exp: num(ctx.fund[`${k}RewardExponent`]),
    decay: Number(ctx.fund.rewardDecay) || 1, maxVictories: ctx.maxVictories };
  const byName = (n) => (ctx.data.skills || []).find((s) => s.name === n);
  const cands = [
    [byName(`${cur} Mastery`), (m) => ({ ...m, mult: m.mult + 0.1 })],
    [byName(`${cur} Resonance`), (m) => ({ ...m, exp: m.exp + 0.01 })],
    [ctx.skillById.get('fund-1'), (m) => ({ ...m, decay: Math.max(0, m.decay - 0.01) })],
    [ctx.skillById.get('fund-less-decay'), (m) => ({ ...m, decay: Math.max(0, m.decay - 0.001) })],
    [ctx.skillById.get('fund-early-max-victories'), (m) => ({ ...m, maxVictories: m.maxVictories + 10 })],
  ].filter(([s]) => s).map(([s, f]) => ({ s, f, st: skillState(ctx, s.id), bought: 0 }))
    .filter((c) => c.st && !c.st.locked);
  const budgetLog = addLog(ctx.quintessenceLog, ctx.pendingLog);
  if (budgetLog === -Infinity) return null;
  const b0 = battleModel(ctx, cur, base).total;
  if (!(b0 > 0)) return null;
  let m = base, cur0 = b0, left = 1; // QE left, as a fraction of the budget
  for (let guard = 0; guard < 200; guard++) {
    let best = null;
    for (const c of cands) {
      const lvl = c.st.level + c.bought;
      if (c.s.maxLevel > 0 && lvl >= c.s.maxLevel) continue;
      const cost = Math.pow(10, c.st.costLog + c.bought * c.s.costMultLog10 - budgetLog);
      if (cost > left) continue;
      const gain = battleModel(ctx, cur, c.f(m)).total / cur0;
      const score = Math.log(gain) / cost;
      if (gain > 1.0005 && (!best || score > best.score)) best = { c, cost, gain, score };
    }
    if (!best) break;
    left -= best.cost;
    best.c.bought++;
    m = best.c.f(m);
    cur0 *= best.gain;
  }
  const buys = cands.filter((c) => c.bought).map((c) => `${c.s.name}${c.bought > 1 ? ` ×${c.bought}` : ''}`);
  const shares = battleModel(ctx, cur, base).rows.sort((a, b) => b.v - a.v).slice(0, 3).map((r) => `${r.name} ${Math.round((100 * r.v) / b0)}%`);
  return { gain: cur0 / b0, buys, shares };
}

// Hours to a permanent milestone: keep this run vs Redraw now and buy the skills above.
function redrawVsWait(ctx, perm) {
  const cur = perm.currency;
  if (!ctx.state[SCALING_GENERATOR[cur]]) return null;
  const B = num((ctx.state.totalBattleEarnedCurrencies || {})[cur]);
  const E = num((ctx.state.totalEarnedCurrencies || {})[cur]);
  const target = Math.pow(10, ctx.thresholds[perm.level - 1]);
  if (!(B > 0) || !(target > E)) return null;
  const g = 1e-4 * (Number(ctx.fund.generatorMultiplier) || 1) * (Number(ctx.fund[`${curKey(cur)}GeneratorMultiplier`]) || 1) * ctx.ta;
  const waitSec = perm.eta * 60;
  // Run time before battle earnings were effectively complete, from how much the generator has made.
  const runSec = ctx.state.lastRedrawTime ? (ctx.now - ctx.state.lastRedrawTime) / 1000 : ctx.runMinutes * 60;
  const ramp = Math.max(0, runSec - Math.max(0, E - B) / (g * B));
  const plan = freshRunSkills(ctx, cur);
  if (!plan) return null;
  const freshSec = ramp + Math.max(0, target / (plan.gain * B) - 1) / g;
  return { cur, level: perm.level, waitSec, freshSec, ...plan, faster: freshSec < waitSec * 0.9 ? 'fresh' : 'wait' };
}

function redrawVsWaitItem(ctx, r) {
  if (!r) return null;
  const skips = Math.floor(Number(ctx.state.timeSkipCharges) || 0);
  // A skip adds the generators' current per-second output × its duration (Time Acceleration is
  // already in that rate, so it does not lengthen the skip).
  const skipSec = skips * (Number(ctx.fund.timeSkipDurationMinutes) || 30) * 60;
  const both = skips && ctx.fund.timeSkipsUnlocked ? ` Your ${skips} Temporal Skip${skips > 1 ? 's' : ''} cut ${fmtSecs(skipSec)} from either (${fmtSecs(Math.max(0, r.waitSec - skipSec))} vs ${fmtSecs(Math.max(0, r.freshSec - skipSec))}).` : '';
  const buy = r.buys.length ? `buying ${r.buys.join(', ')} with the Redraw's QE (${r.cur} battle earnings ×${r.gain.toFixed(2)})` : `no ${r.cur} skill is affordable with the Redraw's QE`;
  return { kind: r.faster === 'fresh' ? 'do' : 'note',
    text: `Redraw vs wait for ${r.cur} Milestone ${r.level}: ${r.faster === 'fresh' ? 'a fresh Redraw' : 'waiting'} is faster (${fmtSecs(r.waitSec)} waiting, ${fmtSecs(r.freshSec)} fresh).`,
    sub: `Fresh run: ${buy}, drawing the same sketches and re-beating them as fast as this run. Most ${r.cur} came from ${r.shares.join(', ')}; a run without them is slower. Brush, booster and universe multipliers count the same both ways. The ${r.cur} Generator makes 0.01%/s of battle ${r.cur}, so the rate stays flat once your fights are maxed.${both}` };
}

// ---- ATK and HP nodes vs what the nearest unbeaten sketches need ----
const STAT_NODE_RE = /^\+(\d+(?:\.\d+)?)% (HP|ATK)$/;

function statNodeCheck(ctx) {
  const nodes = (ctx.data.skills || []).map((s) => {
    const m = STAT_NODE_RE.exec(s.description || '');
    return m ? { s, pct: Number(m[1]), stat: m[2] === 'HP' ? 'maxHp' : 'attack', st: skillState(ctx, s.id), bought: 0 } : null;
  }).filter((x) => x && x.st && !x.st.locked && !x.st.maxed);
  if (!nodes.length) return null;
  const pct = { maxHp: 0, attack: 0 };
  for (const n of nodes) pct[n.stat] += n.st.level * n.pct;
  const add = { maxHp: 0, attack: 0 };
  const budgetLog = addLog(ctx.quintessenceLog, ctx.pendingLog);
  let left = 1;
  for (let guard = 0; guard < 200; guard++) {
    let best = null;
    for (const n of nodes) {
      if (n.s.maxLevel > 0 && n.st.level + n.bought >= n.s.maxLevel) continue;
      const cost = Math.pow(10, n.st.costLog + n.bought * n.s.costMultLog10 - budgetLog);
      if (cost <= left && (!best || cost < best.cost)) best = { n, cost };
    }
    if (!best) break;
    left -= best.cost;
    best.n.bought++;
    add[best.n.stat] += best.n.pct;
  }
  const x = (k) => (100 + pct[k] + add[k]) / (100 + pct[k]);
  const atkX = x('attack'), hpX = x('maxHp');
  const lose = ctx.fights.filter((f) => f.verdict === 'lose').sort(nearerFirst).slice(0, 3);
  if (!lose.length) return { atkX, hpX, lose: [] };
  const sim = (f, a, h) => estimateFight({ ...ctx.P, attack: (ctx.P.attack || 0) * a, maxHp: (ctx.P.maxHp || 0) * h }, ctx.info.get(f.id), ctx.universe, ctx.ta).winRate;
  const LADDER = [1.25, 1.5, 2, 3, 5, 10, 30, 100];
  const rows = lose.map((f) => ({ f, unlocks: sim(f, atkX, hpX) >= 0.5, need: LADDER.find((k) => sim(f, k, k) >= 0.9) || null }));
  return { atkX, hpX, rows, buys: nodes.filter((n) => n.bought).map((n) => `${n.s.name}${n.bought > 1 ? ` ×${n.bought}` : ''}`) };
}

function statNodeItem(ctx) {
  const c = statNodeCheck(ctx);
  if (!c || !c.rows || !c.rows.length) return null;
  const gain = `ATK ×${c.atkX.toFixed(2)}, HP ×${c.hpX.toFixed(2)}`;
  const opened = c.rows.filter((r) => r.unlocks);
  if (opened.length) {
    return { kind: 'do', text: `ATK and HP nodes first: ${c.buys.join(', ')} would make ${opened.map((r) => r.f.name).join(', ')} beatable.`,
      sub: `A Redraw's QE buys about ${gain}. New sketches mean new rewards and Glossary progress.` };
  }
  const near = c.rows.map((r) => `${r.f.name} ${r.need ? `×${r.need}` : 'more than ×100'}`).join(', ');
  return { kind: 'skip', text: `ATK and HP nodes won't open new sketches here yet (a Redraw buys ${gain}).`,
    sub: `The nearest unbeaten sketches need ATK and HP both about: ${near}. Each node level costs 60–1000× the last, so put QE into rewards and QE instead, and look for counters (see Fight plan). In a new universe sketches start closer to your power, and stat nodes come first again.` };
}

// Whether a currency's rewards still matter in this universe beyond Shop stats.
function currencyPurpose(ctx, cur) {
  const tool = artistTool(ctx);
  if (tool && tool.cur === cur && tool.haveLog < tool.costLog) return `${cur} pays for this universe's Artist tool`;
  const c = ctx.chain.find((x) => x.currency === cur);
  if (!c || c.index >= ctx.cut) return null;
  const perm = permanentMilestoneInReach(ctx);
  // Holding the run for this milestone means it is done by the next Redraw (unless a Redraw now is faster).
  const vs = perm && perm.currency === cur ? redrawVsWait(ctx, perm) : null;
  const level = c.milestone + (perm && perm.currency === cur && !(vs && vs.faster === 'fresh') ? 1 : 0);
  const thr = ctx.thresholds[level];
  if (thr === undefined) return null;
  // A milestone counts if this run's earning rate reaches it within PERMANENT_WAIT_MIN.
  if (c.earnedLog >= thr) return null;
  const gen = generatorPerMin(ctx, cur);
  const measured = earnedRateLog(ctx, cur);
  const perMin = Math.max(gen, measured === null || measured === -Infinity ? 0 : Math.pow(10, measured));
  if (!(perMin > 0)) return null;
  const minutes = (Math.pow(10, thr) - Math.pow(10, c.earnedLog)) / perMin;
  if (minutes > PERMANENT_WAIT_MIN) return null;
  return `${cur} Milestone ${level + 1} is about ${fmtSecs(minutes * 60)} away at the current rate`;
}

const SKILL_PLAN = [
  { id: 'fund-1', why: (ctx) => `−0.01 Decay Factor (now ${num(ctx.fund.rewardDecay).toFixed(3)}): the k-th win on a sketch pays 1/(1 + k × decay).` },
  { resonance: true }, // reward skills for the currencies that matter in this universe, cheapest first
  { id: 'fund-less-decay', cap: 1, why: 'Buy one level only: it is the gate to Quintessence Pinnacle.' },
  { id: 'fund-quintessence-max-victory', why: 'Multiplies QE per maxed sketch.', pinnacle: true },
  { id: 'fund-early-max-victories', why: '+10 Max Victories: more full-value wins per sketch.' },
  { id: 'fund-buy-all', why: 'Buys the whole tree at once.', preserveNote: true },
  { id: 'stats-armor-pen', why: 'Flat Armor Pen for armored sketches; cheap ×2 levels.' },
];

function skillState(ctx, id) {
  const s = ctx.skillById.get(id);
  if (!s || s.baseCostLog10 === null || s.costMultLog10 === null) return null;
  const levels = ctx.state.skillLevels || {};
  const level = num(levels[id]);
  const costLog = s.baseCostLog10 + level * s.costMultLog10 - Math.log10(1 + ctx.skillDiscount);
  let locked = null;
  if (s.parentId && !(num(levels[s.parentId]) > 0)) {
    const p = ctx.skillById.get(s.parentId);
    locked = `needs ${p ? p.name : s.parentId}`;
  } else if (s.rarityLock) {
    const have = Number((ctx.state.glossaryRarityCounts || {})[s.rarityLock.rarity]) || 0;
    if (have < s.rarityLock.count) locked = `needs ${s.rarityLock.count} ${s.rarityLock.rarity} in Glossary (have ${have})`;
  }
  if (!locked && s.sketchLockId && !(ctx.state.glossaryUnlocks || []).includes(s.sketchLockId)) {
    const sk = ctx.info.get(s.sketchLockId);
    locked = `needs ${sk ? sk.name : s.sketchLockId} in Glossary`;
  }
  return { skill: s, level, costLog, maxed: s.maxLevel > 0 && level >= s.maxLevel, locked };
}

function skills(ctx) {
  const items = [];
  const bank = ctx.quintessenceLog;
  const afterRedraw = addLog(bank, ctx.pendingLog);
  const preserved = new Set((ctx.universe && ctx.universe.preservedSkills) || []);
  let shown = 0;
  // Reward skills (Resonance: +0.01 exponent, about ×reward^0.01 a level; Mastery: +10%) only for
  // currencies this universe pays that still have a job here: the Artist tool, or a milestone
  // within reach. Others only buy Shop stats.
  const stat = statNodeItem(ctx);
  if (stat) items.push(stat);
  const idle = [];
  const resonances = ctx.currencies
    .filter((c) => effectWorksIn(ctx.universe, `reward:${c}`))
    .flatMap((c) => {
      const purpose = currencyPurpose(ctx, c);
      const list = [[`${c} Resonance`, `${c} reward exponent (now +${num(ctx.fund[`${curKey(c)}RewardExponent`]).toFixed(2)}); exponents beat multipliers`],
        [`${c} Mastery`, `+10% ${c} rewards (now +${num(ctx.fund[`${curKey(c)}RewardMultiplier`])}%)`]]
        .map(([n, why]) => ({ skill: (ctx.data.skills || []).find((x) => x.name === n), why }))
        .filter((x) => x.skill)
        .map((x) => ({ id: x.skill.id, why: `${x.why}. ${purpose || ''}`.trim(), st: skillState(ctx, x.skill.id) }))
        .filter((x) => x.st && !x.st.maxed);
      if (!purpose) { if (list.length && ctx.chain.some((x) => x.currency === c && x.milestone > 0)) idle.push(c); return []; }
      return list;
    })
    .sort((a, b) => a.st.costLog - b.st.costLog);
  const plans = SKILL_PLAN.flatMap((p) => (p.resonance ? resonances : [p]));
  for (const plan of plans) {
    const st = skillState(ctx, plan.id);
    if (!st || st.maxed || (plan.cap && st.level >= plan.cap)) continue;
    if (plan.cheapOnly && st.costLog > afterRedraw - 1) continue;
    let when, kind;
    if (st.locked) { when = `Locked: ${st.locked}`; kind = 'locked'; }
    else if (st.costLog <= bank) { when = 'Affordable now'; kind = 'do'; }
    else if (st.costLog <= afterRedraw) { when = 'Affordable after a Redraw'; kind = 'focus'; }
    else { when = 'Later'; kind = 'meter'; }
    let why = typeof plan.why === 'function' ? plan.why(ctx) : plan.why;
    if (plan.pinnacle) {
      const maxed = Number(ctx.state.maxedSketchesThisRedraw) || 0;
      why += ` With ${maxed} maxed sketches: ×${Math.pow(1 + (ctx.maxVictories + 100) / 1e4, maxed).toFixed(2)}.`;
    }
    if (plan.preserveNote && preserved.has(plan.id)) why += ' Clearing this universe keeps it through reincarnation, so own it before you leave.';
    items.push({ kind, text: `${st.skill.name}  (lv ${st.level} → ${st.level + 1})`, sub: `${fmtLog(st.costLog)} QE · ${when}. ${why}` });
    if (++shown >= 8) break;
  }
  if (idle.length) {
    items.push({ kind: 'skip', text: `Skip ${idle.join(', ')} Mastery and Resonance for now`,
      sub: `None of ${idle.length > 1 ? 'them reaches its' : 'it reaches its'} next milestone within ${PERMANENT_WAIT_MIN / 60} h at this run's rate (or the Concept chain is cut below ${idle.length > 1 ? 'them' : 'it'}), and ${idle.length > 1 ? 'they don’t' : 'it doesn’t'} pay for the Artist tool, so extra rewards only buy Shop stats.` });
  }
  items.push({ kind: 'skip', text: 'Usually not worth it',
    sub: 'Essence Refinement (+10% QE stacks onto a large bonus you already have), Concept Refinement skills (+1% each, ×4 cost), Shop cost cuts, extra Less Decay Please levels, second levels of reward multipliers.' });
  return items;
}

const CHANCE_STATS = new Set(['critChance', 'dodge', 'parry', 'counter', 'glancingBlow', 'blockChance', 'accuracy', 'lifesteal', 'execute']);
const NEEDS = { critDmg: ['critChance', 10, 'crit chance'], parryDmg: ['parry', 0.01, 'parry'], blockAmount: ['blockChance', 1, 'block chance'] };

function shop(ctx) {
  const { state, P } = ctx;
  const enabled = state.autoBuyEnabled || {};
  const keep = [], none = [], tiny = [], needs = [];
  for (const u of ctx.data.shopUpgrades || []) {
    if (!enabled[u.id]) continue;
    const level = Number((state.shopLevels || {})[u.id]) || 0;
    const value = P[u.stat] || 0;
    const label = `${camelWords(u.stat)} (${u.currency})`;
    const need = NEEDS[u.stat];
    if (!effectWorksIn(ctx.universe, `reward:${u.currency}`)) continue; // can't be bought here anyway
    if (u.stat === 'maxHp' || u.stat === 'attack') { keep.push(label); continue; }
    if (need && (P[need[0]] || 0) < need[1]) { needs.push(`${label}: ${need[2]} is ${fmt(P[need[0]] || 0)}`); continue; }
    if (value <= 0) { none.push(label); continue; }
    const gain = value * u.perLevel / (1 + u.perLevel * level);
    if ((CHANCE_STATS.has(u.stat) && gain < 0.25) || (u.stat === 'armor' && gain < 1)) tiny.push(`${label} +${gain.toFixed(2)}`);
    else keep.push(label);
  }
  const items = [];
  if (none.length + tiny.length + needs.length) {
    items.push({ kind: 'do', text: `Turn auto-buy off for ${none.length + tiny.length + needs.length} upgrades`,
      sub: 'They spend currency on stats that barely change your fights:' });
  }
  if (none.length) items.push({ kind: 'skip', text: "Stats you don't have", sub: none.join(', ') });
  if (tiny.length) items.push({ kind: 'skip', text: 'Next level adds almost nothing', sub: tiny.join(', ') });
  if (needs.length) items.push({ kind: 'skip', text: 'Need another stat first', sub: needs.join(', ') });
  if (keep.length) items.push({ kind: 'ok', text: 'Keep auto-buy on', sub: keep.join(', ') });
  items.push({ kind: 'note', text: 'Shop upgrades multiply a stat you already have, so they are only worth it on stats you have a lot of. HP and ATK come first; tools beat stat upgrades.' });
  return items;
}

// Each universe rule as the game's own Multiverse screen words it (its English locale), so the
// helper and the game agree. A rule added by a game update is still listed, from its name, so a
// universe is never shown as having "no special rules" when it has one the helper doesn't know.
const xN = (v) => `×${Number(Number(v).toPrecision(3))}`;
const listOf = (v) => (Array.isArray(v) ? v.map((x) => pretty(x).replace(/^\w/, (c) => c.toUpperCase())).join('/') : String(v));
const RULE_TEXT = {
  brushPresetLimit: (v) => `Only the first ${v} Brush preset slots can be used.`,
  brushChangesDisabled: () => 'No modifications to Brushes or Brush presets, including Advanced Settings.',
  cardBonusPower: (v) => `Bonuses from Cards ^${v}.`,
  preserveCoffeeMilestonesOnRedraw: () => 'Coffee concept milestones persist across Redraws.',
  glossaryMultiplierDisabled: () => 'Glossary Mult is disabled.',
  enemyBuffStatMultiplier: (v) => `Sketches Buffs ${xN(v)}.`,
  enemyDebuffStatMultiplier: (v) => `Sketches Debuffs ${xN(v)}.`,
  enemyUtilityStatMultiplier: (v) => `Sketches Utilities ${xN(v)}.`,
  enemyOffenseStatMultiplier: (v) => `Sketches Offense ${xN(v)}.`,
  enemyDefenseStatMultiplier: (v) => `Sketches Defense ${xN(v)}.`,
  enemyChanceStatMultiplier: (v) => `Sketches Chance ${xN(v)}.`,
  scrapRarityChance: (v) => `Scrap rarity chance is fixed at ${v}%.`,
  rarityOddsMultiplier: (v) => `All rarity odds ${xN(v)}.`,
  maxRedraws: (v) => `Limited to ${v} Redraws.`,
  softcapTierPenaltyMultiplier: (v) => `Every Softcap Tier penalty is ${xN(v)} stronger.`,
  allRewardMultiplier: (v) => `All stat and currency rewards ${xN(v)}.`,
  currencyRewardMultiplier: (v) => `Currency rewards ${xN(v)}.`,
  currencyRewardOnly: (v) => `Only ${listOf(v)} currency rewards can be earned.`,
  currencyRewardDisabled: (v) => `${listOf(v)} currency rewards are disabled.`,
  statRewardMultiplier: (v) => `Stat rewards ${xN(v)}.`,
  conceptCurrencyOnly: (v) => `Only ${listOf(v)} Concept is available.`,
  quintessenceGlossaryPower: (v) => `QE production × Glossary Mult ^ ${v}.`,
  statUpgradesDisabled: () => 'Cannot purchase Stat Upgrades.',
  disabledRarities: (v) => `No ${listOf(v)} Sketches.`,
  featMedalBaseMultiplier: (v) => `Feat Medal Base ${xN(v)}.`,
  guaranteedSketchSlotDivisor: (v) => `1/${v} Guaranteed Sketch slots (rounded up).`,
  guaranteedSketchSlotMultiplier: (v) => `Guaranteed Sketch skill slots ${xN(v)}.`,
  removeZeroVictorySketchOnFirstVictory: () => "Each sketch's first victory removes a zero-victory sketch of the same or lower rarity from the redraw.",
  resetVulnerableStatBaseOnVictory: () => 'Defeating a sketch with a vulnerability resets your corresponding stat to its default.',
  glossaryMultiplierPerRedraw: (v) => `Each Redraw multiplies Glossary Mult by ${v}.`,
  resetImmuneStatBasesOnVictory: () => 'Defeating a sketch with immunities resets your corresponding stats to their defaults.',
  creativePivotHigherRarityChance: (v) => (Number(v) >= 1 ? 'Creative Pivot swaps to the next rarity.' : `Creative Pivot has a ${Math.round(Number(v) * 100)}% chance to swap into the next rarity.`),
  potentialQuintessenceCapSeconds: (v) => `Potential Quintessence stops increasing after ${Math.round(Number(v) / 60)} minutes in each Redraw (online + offline).`,
  sketchLossRewardPenalty: () => "Defeat subtracts the absolute value of that Sketch's rewards; fleeing subtracts half. Currencies cannot go negative; stats cannot fall below base.",
  randomPendingQuintessencePayout: () => 'Each Redraw grants a random 1-100% of Pending Quintessence.',
  quintessenceRedrawMinutesDivisor: () => 'Pending Quintessence is divided by minutes spent in the current Redraw (online + offline).',
  maxPurchasedTools: (v) => `Unlock at most ${v} Tools per Redraw. Unlabeled Thing does not count.`,
  disableFreeTools: () => 'Skills do not provide Free Tools.',
  retireMaxedSketches: () => 'Gallery Retirement: a Sketch retires from future Redraws after reaching maximum victories, until reincarnation.',
  spendAllCurrencies: () => 'Each purchase subtracts the cost from every currency.',
  repeatVictoryRewardMultiplier: (v) => `A Sketch's first victory batch grants normal rewards; later victories grant ${Number((Number(v) * 100).toPrecision(3))}% stat and currency rewards.`,
};
// What a rule means for the helper's own advice, where the helper does something about it.
const RULE_HELP = {
  removeZeroVictorySketchOnFirstVictory: { sub: 'The Kill plan orders your first wins so the removals land on junk.', link: { page: 'run', section: 'Kill plan', label: 'Kill plan' } },
  brushPresetLimit: { sub: 'The preset advice only uses those slots.', link: { page: 'presets', label: 'Presets' } },
};
// [{ key, text, sub, link }] for a universe: its rules, then its enemy stat multipliers.
function universeRules(u) {
  const c = { ...(u.constraints || {}) };
  const out = [];
  const add = (key, text) => out.push({ key, text, ...(RULE_HELP[key] || {}) });
  // Read together, as the game shows them.
  if (c.vulnerableSketchHealthMultiplier !== undefined || c.vulnerableSketchAttackMultiplier !== undefined) {
    add('vulnerableSketches', `Sketches with vulnerabilities have ${xN(c.vulnerableSketchHealthMultiplier ?? 1)} HP, ${xN(c.vulnerableSketchAttackMultiplier ?? 1)} ATK, and ${xN(c.vulnerabilityEffectMultiplier ?? 1)} vulnerability magnitude.`);
    delete c.vulnerableSketchHealthMultiplier; delete c.vulnerableSketchAttackMultiplier; delete c.vulnerabilityEffectMultiplier;
  }
  if (c.startWithCreativePivot) {
    add('startWithCreativePivot', c.creativePivotBonusUses ? `Start each Redraw with Creative Pivot and +${c.creativePivotBonusUses} uses.` : 'Start each Redraw with Creative Pivot.');
    delete c.startWithCreativePivot; delete c.creativePivotBonusUses;
  }
  for (const [k, v] of Object.entries(c)) {
    if (v === false || v === null || v === undefined) continue;
    add(k, RULE_TEXT[k] ? RULE_TEXT[k](v) : `${camelWords(k)}${v === true ? '' : `: ${listOf(v)}`}.`);
  }
  if (Number(u.enemyHealthMultiplier) && Number(u.enemyHealthMultiplier) !== 1) add('enemyHealthMultiplier', `Sketches HP ${xN(u.enemyHealthMultiplier)}.`);
  if (Number(u.enemyAttackMultiplier) && Number(u.enemyAttackMultiplier) !== 1) add('enemyAttackMultiplier', `Sketches ATK ${xN(u.enemyAttackMultiplier)}.`);
  return out;
}

const NEXT_UNIVERSES = ['mv-easy-2', 'mv-easy-5', 'mv-medium-1', 'mv-medium-2', 'mv-medium-3', 'mv-medium-4', 'mv-hard-1', 'mv-hard-2', 'mv-hard-3'];

// What players call a universe: PR3 for mv-easy-3 (PR-9ØŁ2), PA1 for mv-medium-1, Home.
function universeShortName(u) {
  const n = /^mv-[a-z]+-(\d+)$/.exec(u.id);
  return n ? `${u.typeCode.split('-')[0]}${n[1]}` : DIFFICULTY_NAME[u.difficulty] || '';
}
function universeLabel(u) { return `${u.typeCode} (${DIFFICULTY_NAME[u.difficulty] || u.difficulty})`; }

// Permanent effects a universe's first clear gives (`firstClear.effects`).
const FIRST_CLEAR_EFFECT_TEXT = {
  quintessenceFirstClearDoublings: (v) => `QE ×${Number(Math.pow(2, v).toFixed(2))} in every universe`,
  originalUniverseQuintessenceMultiplier: (v) => `QE ×${v} in Home`,
  brushDoublePlusChance: (v) => `+${Math.round(v * 100)}% chance of ++ brushes`,
  timeAccelerationBonus: (v) => `+${v} time acceleration`,
  battleSpeedupRateBonus: (v) => `+${Math.round(v * 100)}% Battle Speedup rate`,
  baseLookaheadBonus: (v) => `+${v} lookahead`,
  originalPendingQuintessenceConversion: (v) => `${v * 100}% of pending QE carried to Home`,
};

function firstClearText(ctx, u) {
  const effects = Object.entries(u.firstClearEffects || {}).map(([k, v]) => (FIRST_CLEAR_EFFECT_TEXT[k] ? FIRST_CLEAR_EFFECT_TEXT[k](v) : null)).filter(Boolean);
  const perks = [...effects, ...u.firstClearPerks.map(pretty)];
  const kept = u.preservedSkills.map((id) => (ctx.skillById.get(id) || {}).name || pretty(id));
  return [perks.length ? `perks: ${perks.join(', ')}` : '', kept.length ? `keeps skills: ${kept.join(', ')}` : ''].filter(Boolean).join(' · ');
}

// ---------- brushes ----------
// Equipped brush effects multiply: a battle reward of currency X is × the equipped reward:X
// values, Concept production of X × concept:X, and QE × qe (the game's `js` and reward code).
// Brushes marked To Be Recycled cannot be equipped.

const usableBrushes = (ctx) => (((ctx.mv.collectibles || {}).brushes) || []).filter((b) => !b.toBeRecycled);

// The owned brush with the highest value for one effect key, or null.
function bestBrushFor(brushes, key) {
  let best = null;
  for (const b of brushes) {
    const v = Number((b.effects || {})[key]) || 0;
    if (v > 0 && (!best || v > best.value)) best = { brush: b, value: v };
  }
  return best;
}

// Whether an effect key pays off under a universe's currency rules.
function effectWorksIn(u, key) {
  if (key === 'qe') return true;
  const [kind, cur] = key.split(':');
  const c = (u && u.constraints) || {};
  const rewardOk = !(c.currencyRewardDisabled || []).includes(cur) && (!c.currencyRewardOnly || c.currencyRewardOnly.includes(cur));
  // A Concept boost only helps if that currency can be earned there (milestones need it).
  return kind === 'reward' ? rewardOk : rewardOk && (!c.conceptCurrencyOnly || c.conceptCurrencyOnly.includes(cur));
}

// Which brush effects raise QE here. The Concept chain is linear (Charcoal Concepts make Wax
// Concepts, Wax make Graphite, Graphite make QE), so a concept:X boost on a running link
// multiplies QE gain just like a qe boost does.
function qeKeys(ctx) {
  return ['qe', ...ctx.chain.filter((c) => c.index > 0 && c.index < ctx.cut && c.milestone > 0).map((c) => `concept:${c.currency}`)];
}
const qeValue = (b, keys) => keys.reduce((m, k) => m * (Number((b.effects || {})[k]) || 1), 1);

// ---- When to swap QE brushes ----
// The Concept chain is a row of integrators: Charcoal Concepts add Wax Concepts, Wax add Graphite,
// Graphite add QE (the game's `ks`). A concept:X brush multiplies only what link X adds from now
// on; the stock already built below it is untouched, and new output needs time to outweigh it.
// Extra output of link i for one minute now is worth Π g_j (j ≤ i) × R^i / i! QE-boost-minutes by
// a Redraw R minutes away, where g_j is link j's unboosted output per minute as a share of the
// stock it feeds. So the top link pays most early in a run and a qe brush near the end.
function conceptGrowth(ctx) {
  const h = (ctx.history || []).filter((x) => x.redrawCount === ctx.redrawCount && x.concepts);
  const latest = h[h.length - 1];
  if (!latest) return null;
  // Oldest reading in the last 15 minutes with the same brushes and no Temporal Skip since.
  let base = null;
  for (let i = h.length - 2; i >= 0; i--) {
    const x = h[i];
    if (x.brushKey !== latest.brushKey || h[i + 1].skips < x.skips - 0.01 || latest.t - x.t > 15 * 60000) break;
    base = x;
  }
  if (!base || latest.t - base.t < 180000) return null;
  const minutes = (latest.t - base.t) / 60000;
  const links = [];
  for (let j = 1; j < ctx.cut && j < ctx.chain.length; j++) {
    const fed = ctx.chain[j - 1], link = ctx.chain[j];
    if (!(fed.milestone > 0) || !(link.milestone > 0)) break;
    const a = base.concepts[fed.currency], b = latest.concepts[fed.currency];
    if (!(b > a)) break;
    const gainLog = b + Math.log10(1 - Math.pow(10, a - b));
    const eq = ctx.equippedEffects[`concept:${link.currency}`] || 1;
    links.push({ currency: link.currency, gLog: gainLog - Math.log10(minutes) - b - Math.log10(eq) });
  }
  return links.length ? links : null;
}

// QE gained over the next stretch per minute of wearing brush `b`, in units of "QE brush ×2".
function brushValue(b, links, R) {
  const e = b.effects || {};
  let v = (Number(e.qe) || 1) - 1;
  let wLog = 0, fact = 1;
  links.forEach((l, i) => {
    fact *= i + 1;
    wLog += l.gLog;
    const m = Number(e[`concept:${l.currency}`]) || 1;
    if (m > 1) v += (m - 1) * Math.pow(10, Math.min(300, wLog + (i + 1) * Math.log10(Math.max(R, 1e-6)) - Math.log10(fact)));
  });
  return v;
}

function brushTimingItem(ctx, brushes, equipped, tail) {
  const links = conceptGrowth(ctx);
  if (!links) return null;
  const keys = ['qe', ...links.map((l) => `concept:${l.currency}`)];
  const cands = brushes.filter((b) => keys.some((k) => Number((b.effects || {})[k]) > 1));
  if (cands.length < 2) return null;
  const keyText = (b) => Object.entries(b.effects || {}).filter(([k]) => keys.includes(k)).map(([k, v]) => effectText(k, v)).join(' + ');
  const perm = permanentMilestoneInReach(ctx);
  if (perm && perm.currency === 'Graphite') {
    // Holding for a Graphite milestone: QE made before it is tiny next to the ×1000 rate after,
    // so what counts is the Graphite Concepts built by then. Extra output of link i now adds
    // Π g_j × T^(i-1)/(i-1)! Graphite Concepts per Graphite Concept at T minutes from now.
    const conceptCands = cands.filter((b) => links.some((l) => Number((b.effects || {})[`concept:${l.currency}`]) > 1));
    if (conceptCands.length) {
      const stockValue = (b, T) => {
        let v = 0, wLog = 0, fact = 1;
        links.forEach((l, i) => {
          if (i > 0) fact *= i;
          wLog += l.gLog;
          const m = Number((b.effects || {})[`concept:${l.currency}`]) || 1;
          if (m > 1) v += (m - 1) * Math.pow(10, Math.min(300, wLog + i * Math.log10(Math.max(T, 1e-6)) - Math.log10(fact)));
        });
        return v;
      };
      const bestAt = (T) => conceptCands.reduce((m, b) => (stockValue(b, T) > stockValue(m, T) ? b : m), conceptCands[0]);
      const pick = bestAt(perm.eta);
      const segs = [];
      for (let k = 76; k >= 0; k--) {
        const T = Math.pow(10, k / 20);
        const b = bestAt(T);
        if (!segs.length || segs[segs.length - 1].b !== b) segs.push({ b, from: T });
      }
      const plan = segs.map((sg, i) => (segs.length === 1 ? keyText(sg.b)
        : i === 0 ? `${keyText(sg.b)} while more than ${fmtSecs(segs[1].from * 60)} remain` : `then ${keyText(sg.b)}`)).join(', ');
      const wearing = equipped.includes(pick);
      return { kind: wearing ? 'ok' : 'do',
        text: wearing ? `Right brush until ${perm.currency} Milestone ${perm.level} (~${fmtSecs(perm.eta * 60)}): ${keyText(pick)}.` : `Swap to ${keyText(pick)} until ${perm.currency} Milestone ${perm.level} (~${fmtSecs(perm.eta * 60)}).`,
        sub: `Milestone ${perm.level} multiplies QE ×${fmtLog(milestoneStepLog(perm.level))} from then on, so a QE brush now adds almost nothing; what pays is the Graphite Concepts built by then. Plan at your current Concept totals: ${plan}. A Concept brush only multiplies what its link adds from now on, and that takes time to trickle down past the Concepts already built, which is why the higher link stops paying first. After the milestone this switches to a plan for your Redraw, ending on a QE brush.${tail}` };
    }
  }
  const best = (R) => cands.reduce((m, b) => (brushValue(b, links, R) > brushValue(m, links, R) ? b : m), cands[0]);
  // Segments of "minutes before your Redraw" with the same best brush, from far to near.
  const segs = [];
  for (let k = 76; k >= 0; k--) {
    const R = Math.pow(10, k / 20); // 72 h down to 1 min
    const b = best(R);
    if (!segs.length || segs[segs.length - 1].b !== b) segs.push({ b, from: R });
    segs[segs.length - 1].to = R;
  }
  const R = perm ? perm.eta : redrawAdvice(ctx).now ? 5 : Math.max(60, ctx.runMinutes);
  const pick = best(R);
  const sched = segs.map((s, i) => {
    const when = segs.length === 1 ? 'the whole run' : i === 0 ? `more than ${fmtSecs(segs[1].from * 60)} before your Redraw`
      : i === segs.length - 1 ? `the last ${fmtSecs(s.from * 60)}` : `${fmtSecs(segs[i + 1].from * 60)}–${fmtSecs(s.from * 60)} before`;
    return `${when}: ${keyText(s.b)}`;
  }).join('; ');
  const wearing = equipped.includes(pick);
  const horizon = perm ? `Redraw right after ${perm.currency} Milestone ${perm.level} (~${fmtSecs(R * 60)})` : `a Redraw in about ${fmtSecs(R * 60)}`;
  return { kind: wearing ? 'ok' : 'do',
    text: wearing ? `Your brush is right for now (${keyText(pick)}), assuming ${horizon}.` : `Swap to ${keyText(pick)} now, assuming ${horizon}.`,
    sub: `Swap plan at your current Concept totals: ${sched}. A Concept brush only multiplies what its link adds from now on, and that takes time to trickle down past the Concepts already built, so higher links pay early and a QE brush pays at the end.${tail}` };
}

// ---- QE plan to your reset ----
// Which brush (or pair, with the second hand) to wear when, to have the most pending QE at the
// reset time you set on the Brush tab. brushplan.js simulates the Concept chain with the game's
// own formulas from the save, so it needs no readings first.

// Minutes until the reset, and how it was chosen.
function resetHorizon(ctx) {
  const r = ctx.reset;
  const sinceRedraw = ctx.state.lastRedrawTime ? (ctx.now - ctx.state.lastRedrawTime) / 60000 : ctx.runMinutes;
  if (r && Number(r.minutes) > 0) {
    if (r.mode === 'run') {
      return { minutes: Number(r.minutes) - sinceRedraw, set: true, label: `${fmtSecs(Number(r.minutes) * 60)} into each run` };
    }
    return { minutes: Number(r.minutes) - (ctx.now - (Number(r.setAt) || ctx.now)) / 60000, set: true, label: 'the time you set' };
  }
  const perm = permanentMilestoneInReach(ctx);
  if (perm) return { minutes: perm.eta, set: false, label: `right after ${perm.currency} Milestone ${perm.level}` };
  return { minutes: redrawAdvice(ctx).now ? 5 : Math.max(60, ctx.runMinutes), set: false, label: 'a guess' };
}

// Milestones the plan counts on: every level already earned (claim them now), then the next one
// if it should come before the reset at the current earning rate. Milestones come from currency
// earned in battles and generators, so the brushes on this plan don't move them.
function milestoneEvents(ctx, minutes) {
  const out = [];
  for (const c of ctx.chain) {
    if (c.index >= ctx.cut) continue;
    let level = c.milestone;
    while (ctx.thresholds[level] !== undefined && c.earnedLog >= ctx.thresholds[level] - 1e-9) level++;
    if (level > c.milestone) out.push({ currency: c.currency, level, atMin: 0 });
    const thr = ctx.thresholds[level];
    if (thr === undefined) continue;
    const eta = etaMinutes(ctx, c.currency, thr);
    if (eta !== null && eta > 0 && eta < minutes) out.push({ currency: c.currency, level: level + 1, atMin: eta });
  }
  return out;
}

// A clock time; with the weekday when it is most of a day away.
const clockAt = (now, min) => {
  const at = new Date(now + min * 60000);
  const t = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return min > 18 * 60 ? `${at.toLocaleDateString([], { weekday: 'short' })} ${t}` : t;
};

// The softcap goal: the shortest time to a pending QE at the start of softcap tier `tier`, and the
// brush plan that gets there. The plan with the most QE at a horizon is also the fastest way to a
// QE target, so this searches over the horizon: the first one whose best plan reaches the target.
const SOFTCAP_SEARCH_MAX_MIN = 14 * 24 * 60;
function softcapGoal(ctx, tier, solve) {
  const targetLog = tierStartLog(ctx.softcapBaseLog, tier);
  if (!(ctx.softcapBaseLog > -Infinity)) return { none: true };
  if (ctx.pendingLog >= targetLog) return { reached: true, targetLog };
  const ok = (p) => p && p.planEndLog >= targetLog;
  let lo = 0, hi = 5, plan = solve(hi);
  if (!plan) return { none: true };
  while (!ok(plan) && hi < SOFTCAP_SEARCH_MAX_MIN) { lo = hi; hi = Math.min(SOFTCAP_SEARCH_MAX_MIN, hi * 2); plan = solve(hi); }
  if (!ok(plan)) return { unreachable: true, plan, targetLog, minutes: hi };
  for (let guard = 0; guard < 20 && hi - lo > Math.max(1, hi * 0.01); guard++) {
    const mid = (lo + hi) / 2;
    const p = solve(mid);
    if (ok(p)) { hi = mid; plan = p; } else lo = mid;
  }
  return { plan, targetLog, minutes: hi };
}

// Minutes for a timer: always up to the next whole one, never under 1.
const wholeMinutes = (min) => Math.max(1, Math.ceil(min - 1e-6));

// One row per swap: "Wax Concept - Equip in 26 Minutes - 8:26 AM - 8:38 AM". The game's preset
// timers (Advanced Brush Settings) take whole minutes, all count from the moment they are started,
// and each preset holds one, so every row's minutes are from now and a brush that comes back later
// gets another preset holding it when there is one. They only run while Auto is on, and closing
// the game drops them (they are not saved).
// The first row is what to wear now (a to-do when it isn't on). `purpose(seg)` names the Concept.
function swapSchedule(ctx, segments, purpose) {
  const col = ctx.mv.collectibles || {};
  const limit = Number(((ctx.universe || {}).constraints || {}).brushPresetLimit) || Infinity;
  const presets = (col.presets || []).slice(0, limit);
  const equipped = col.equipped || [];
  const same = (a, b) => a.length === b.length && a.every((id) => b.includes(id));
  const triggers = (p) => (p.battleCurrencies || []).length + (p.milestoneCurrencies || []).length;
  const timed = new Set(); // presets whose timer an earlier row already uses
  // Always rounded up to the timers' whole minutes: 1 to 60 seconds is 1 minute, 61 is 2. Of swaps
  // that land on the same minute only the last is kept. When rounding up puts the last swap at the
  // end of the plan or past it, that brush still gets a minute.
  const last = segments.length - 1;
  const at = segments.map((s, i) => (i ? wholeMinutes(s.fromMin) : 0));
  const endMin = Math.max(segments[last].toMin, last ? at[last] + 1 : 0);
  const kept = segments.map((seg, i) => ({ seg, at: at[i], end: endMin })).filter((x, i) => i === last || at[i] < at[i + 1])
    .filter((x, i, list) => !i || !same(x.seg.ids, list[i - 1].seg.ids));
  kept.forEach((x, i) => { if (i) kept[i - 1].end = x.at; });
  const rows = kept.map(({ seg, at: from, end }, i) => {
    const holding = presets.map((p, k) => ({ p, k })).filter((x) => x.p && x.p.brushIds && same(x.p.brushIds, seg.ids));
    // One you load by hand (no battle or milestone trigger) first: that is the Concept preset, not
    // the reward preset that happens to hold the same brush.
    const free = holding.filter((x) => !timed.has(x.k)).sort((a, b) => triggers(a.p) - triggers(b.p) || a.k - b.k)[0];
    const pick = free || holding[0];
    if (i && free) timed.add(free.k);
    const timer = i ? `Equip in ${from} Minute${from === 1 ? '' : 's'}` : same(seg.ids, equipped) ? 'Equipped Now' : 'Equip Now';
    const where = pick ? `Preset ${pick.k + 1}${pick.p.name ? ` “${pick.p.name}”` : ''}${free ? '' : ' (timer used above: set this one after that swap)'}` : 'Not in a preset yet';
    return { kind: i ? 'step' : same(seg.ids, equipped) ? 'ok' : 'do', mark: timer,
      text: `${purpose(seg)} - ${timer} - ${`${clockAt(ctx.now, from)} - ${clockAt(ctx.now, end)}`.replace(/\s/g, '\u00a0')}`, sub: `${where} · ${seg.names.join(' + ')}` };
  });
  if (rows.length > 1 && (ctx.mv.firstClearPerkIds || []).includes('advanced-brush-settings')) {
    rows.push(col.brushAutoDisabled
      ? { kind: 'tip', text: 'Turn brush Auto on first: timers won’t start while it’s off.' }
      : { kind: 'note', text: 'Set all the timers now. Keep Auto on and the game open.' });
  }
  return { rows, endMin };
}

function qePlan(ctx) {
  const col = ctx.mv.collectibles || {};
  const all = col.brushes || [];
  if (!ctx.universe) return [];
  const items = [];
  const hands = (ctx.mv.firstClearPerkIds || []).includes('second-brush-slot') ? 2 : 1;
  const brushes = all.map((b, i) => ({ id: b.id, name: matrixBrushName(b, i), effects: b.effects || {}, bad: b.toBeRecycled })).filter((b) => !b.bad);
  const solve = (m) => planBrushes({ state: ctx.state, currencies: ctx.currencies, universe: ctx.universe, brushes, hands, equippedIds: col.equipped || [], minutes: m, milestoneEvents: milestoneEvents(ctx, m) });
  const noQe = { kind: 'skip', text: 'No QE to plan for yet.', sub: 'Pending QE comes from Graphite Concepts once Graphite reaches Milestone 1.' };
  // Goal: a softcap tier (the fastest way there), or a reset time (the most QE by then).
  const goalTier = ctx.reset && ctx.reset.mode === 'softcap' ? Math.max(1, Math.round(Number(ctx.reset.softcap) || 20)) : null;
  let h, plan, minutes;
  if (goalTier) {
    const nowTier = softcapTier(ctx.pendingLog, ctx.softcapBaseLog);
    const tierNow = nowTier ? `You're at softcap ${nowTier}` : "You're not at the softcap yet";
    const g = softcapGoal(ctx, goalTier, solve);
    if (g.none) { items.push(noQe); return items; }
    if (g.reached) {
      items.push({ kind: 'ok', text: `You're at softcap ${nowTier}, past your goal of ${goalTier}.`,
        sub: `Redraw when you're ready, or raise the goal above.` });
      return items;
    }
    if (g.unreachable) {
      const reach = g.plan ? softcapTier(g.plan.planEndLog, ctx.softcapBaseLog) : nowTier;
      items.push({ kind: 'note', text: `Softcap ${goalTier} is out of reach for now: not within two weeks.`,
        sub: `${tierNow}. ${reach ? `The best brush plan gets to about softcap ${reach} in that time.` : 'No brush plan reaches the softcap in that time.'} Lower the goal above, or reach more Concept Milestones (Plan › Run).` });
      return items;
    }
    plan = g.plan;
    minutes = g.minutes;
    h = { minutes, set: true, label: `softcap ${goalTier}`, tier: goalTier, nowTier };
  } else {
    h = resetHorizon(ctx);
    if (h.set && h.minutes <= 0) {
      items.push({ kind: 'note', text: ctx.reset.mode === 'run' ? `This run is past your reset time (${h.label}).` : 'Your reset time has passed.',
        sub: ctx.reset.mode === 'run' ? 'The plan starts again after your next Redraw.' : 'Press Start above to count down again.' });
      return items;
    }
    minutes = Math.max(1, h.minutes);
    plan = solve(minutes);
  }
  if (!plan) { items.push(noQe); return items; }
  ctx.qePlan = plan;
  if (plan.brushesLocked) items.push({ kind: 'skip', text: 'Brushes can’t be changed in this universe.' });
  else {
    // Named by what each brush is worn for: its strongest effect that feeds QE here, not every
    // effect it has ("Wax Concept", "QE Gain").
    const keys = qeKeys(ctx);
    const best = (b) => keys.reduce((m, k) => { const v = Number(((b || {}).effects || {})[k]) || 1; return v > m.v ? { k, v } : m; }, { k: null, v: 1 }).k;
    const purpose = (seg) => [...new Set(seg.ids.map((id) => best(brushes.find((b) => b.id === id))).filter(Boolean))]
      .map((k) => (k === 'qe' ? 'QE Gain' : `${k.split(':')[1]} Concept`)).join(' + ') || seg.names.join(' + ') || 'No brush';
    const swaps = swapSchedule(ctx, plan.segments, purpose);
    items.push(...swaps.rows);
    // A softcap goal moments away ends when the last (rounded up) row does.
    if (h.tier) minutes = Math.max(minutes, swaps.endMin);
  }
  // Milestones the times count on.
  const claim = plan.milestones.filter((e) => e.atMin === 0).map((e) => `${e.currency} M${e.level}`);
  const later = plan.milestones.filter((e) => e.atMin > 0).map((e) => `${e.currency} M${e.level} at ~${clockAt(ctx.now, e.atMin)}`);
  const counts = `${claim.length ? ` Claim ${claim.join(', ')} now: the plan counts on it.` : ''}${later.length ? ` Counts on reaching ${later.join(', ')}.` : ''}`;
  if (h.tier) {
    items.push({ kind: 'meter', text: `Softcap ${h.tier} in ${minutes < 90 ? `${wholeMinutes(minutes)} min` : fmtSecs(minutes * 60)}, at about ${clockAt(ctx.now, minutes)}: ~${fmtLog(plan.planEndLog)} QE`,
      sub: `${h.nowTier ? `Softcap ${h.nowTier}` : 'Below the softcap'} now, with ${fmtLog(ctx.pendingLog)} QE pending.${counts}`,
      bar: Math.max(0, Math.min(1, h.nowTier / h.tier)) });
    return items;
  }
  const gain = plan.planEndLog > plan.pendingNowLog ? plan.planEndLog + Math.log10(1 - Math.pow(10, plan.pendingNowLog - plan.planEndLog)) : -Infinity;
  items.push({ kind: 'meter', text: `+${fmtLog(gain)} QE by your reset at ${clockAt(ctx.now, minutes)}`,
    sub: `${fmtLog(plan.planEndLog)} pending then.${h.set ? '' : ' Set your reset time above.'}${counts}` });
  return items;
}

// Brushes another brush fully covers: every effect it has, the other has at least as strong.
// With the second hand (Ambidextrous) a brush is only spare once two others cover it, since
// both hands can then hold something at least as good. Equipped and Locked brushes are skipped.
function coveredBrushes(ctx) {
  const col = ctx.mv.collectibles || {};
  const usable = (col.brushes || []).map((b, i) => ({ b, i })).filter((x) => !x.b.toBeRecycled);
  const hands = (ctx.mv.firstClearPerkIds || []).includes('second-brush-slot') ? 2 : 1;
  const equipped = new Set(col.equipped || []);
  const covers = (o, x) => {
    const fx = Object.entries(x.b.effects || {});
    const of = o.b.effects || {};
    if (!fx.every(([k, v]) => (Number(of[k]) || 0) >= Number(v))) return false;
    // Identical brushes: the later one is the spare.
    return fx.some(([k, v]) => (Number(of[k]) || 0) > Number(v)) || Object.keys(of).length > fx.length || o.i < x.i;
  };
  const name = (x) => matrixBrushName(x.b, x.i);
  return usable.filter((x) => !equipped.has(x.b.id) && !x.b.locked).map((x) => {
    const by = usable.filter((o) => o !== x && covers(o, x));
    return by.length >= hands ? { name: name(x), what: Object.entries(x.b.effects || {}).map(([k, v]) => `${effectName(k)} ×${v}`).join(', '), by: by.slice(0, hands).map(name) } : null;
  }).filter(Boolean);
}

function coveredBrushItem(ctx) {
  const list = coveredBrushes(ctx);
  if (!list.length) return null;
  const many = list.length > 1;
  return { kind: 'do', text: `Recycle ${list.length} brush${many ? 'es' : ''} another brush fully covers`,
    sub: `${list.map((c) => `${c.name} (${c.what}): covered by ${c.by.join(' and ')}`).join('; ')}. Every effect on ${many ? 'them' : 'it'} is matched or beaten by a brush you keep, so ${many ? 'they' : 'it'} will never be the better one to wear.` };
}

// What to have equipped. While the Artist tool's currency can still be earned this Redraw, the
// best brush for that currency; otherwise the brush that multiplies QE most.
function brushAdvice(ctx) {
  const { mv, universe } = ctx;
  const col = mv.collectibles || {};
  const brushes = usableBrushes(ctx);
  if (!brushes.length || !universe) return null;
  const equipped = brushes.filter((b) => (col.equipped || []).includes(b.id));
  const eqText = equipped.map(brushText).join(' + ') || 'nothing';
  // Effects on the equipped brush that do nothing in this universe.
  const dead = equipped.flatMap((b) => Object.entries(b.effects || {})).filter(([k]) => {
    if (!effectWorksIn(universe, k)) return true;
    const [kind, cur] = k.split(':');
    return kind === 'concept' && ctx.chain.find((c) => c.currency === cur)?.index > ctx.cut;
  }).map(([k, v]) => effectText(k, v));
  const deadText = dead.length ? ` Your ${dead.join(', ')} does nothing here (${ctx.deadLink ? `the Concept chain stops at ${ctx.deadLink.currency}` : 'this universe does not pay it'}).` : '';
  const tool = artistTool(ctx);
  if (tool && (tool.payers.length || tool.growing || tool.unknown)) {
    const keys = [`reward:${tool.cur}`, `concept:${tool.cur}`].filter((k) => effectWorksIn(universe, k));
    const picks = keys.map((k) => ({ key: k, best: bestBrushFor(brushes, k) })).filter((p) => p.best);
    if (!picks.length || picks.some((p) => equipped.includes(p.best.brush))) return null;
    return { kind: 'tip', text: `Brush for the Artist tool's ${tool.cur}: ${effectText(picks[0].key, picks[0].best.value)}`,
      sub: `${picks.map((p) => `best ${effectText(p.key, p.best.value)} (Tier ${ROMAN[p.best.brush.tier]}: ${brushText(p.best.brush)})`).join('; ')}. You have ${eqText} equipped. Reward brushes multiply battle rewards of that currency; Concept brushes its Concept production.${deadText}` };
  }
  const toolNext = tool ? ` When the next Redraw starts, switch to your best ${tool.cur} brush until the Artist tool is bought.` : '';
  // The QE plan section says which brush to wear and when; here only what it doesn't cover.
  if (ctx.qePlan) {
    const notes = `${deadText}${toolNext}`.trim();
    return notes ? { kind: 'tip', text: 'Brush notes', sub: notes } : { kind: 'ok', text: 'See the QE plan above for which brush to wear and when.' };
  }
  const timed = brushTimingItem(ctx, brushes, equipped, `${deadText}${toolNext}`);
  if (timed) return timed;
  const keys = qeKeys(ctx);
  const ranked = brushes.map((b) => ({ b, v: qeValue(b, keys) })).filter((x) => x.v > 1).sort((a, b) => b.v - a.v);
  const best = ranked[0];
  const nowV = equipped.reduce((m, b) => m * qeValue(b, keys), 1);
  const toolNote = tool ? ` When the next Redraw starts, switch to your best ${tool.cur} brush until the Artist tool is bought.` : '';
  const waitNote = ' Which brush pays most depends on how long until your Redraw: the swap plan (Charcoal → Wax → QE brush) appears after 3 minutes of readings with one brush and no Temporal Skip.';
  // No Concept readings yet: the right brush depends on timing, so do not call any one the best.
  if (conceptGrowth(ctx) === null && ranked.length > 1) {
    return { kind: 'note', text: 'Working out when to swap brushes…',
      sub: `It needs 3 minutes of readings with one brush on and no Temporal Skip. Higher-link Concept brushes (Charcoal) pay early in a run, lower ones (Wax) later, and a QE brush at the very end.${deadText}${toolNote}` };
  }
  if (!best || nowV >= best.v) return { kind: 'note', text: `Your brush has the biggest QE multiplier here (×${nowV}).`, sub: `${deadText.trim()}${toolNote}${waitNote}`.trim() };
  const relevant = Object.entries(best.b.effects || {}).filter(([k]) => keys.includes(k)).map(([k, v]) => effectText(k, v));
  return { kind: 'do', text: `Equip ${brushText(best.b)} for QE (×${best.v} vs ×${nowV} now).`,
    sub: `QE comes from the Concept chain, so ${relevant.join(' and ')} raises QE gain. You have ${eqText} equipped.${deadText}${toolNote}${waitNote}` };
}

// The player's strongest brush effects that work in a universe, one per effect.
function brushFit(ctx, u) {
  const brushes = usableBrushes(ctx);
  if (!brushes.length) return '';
  const c = u.constraints || {};
  const keys = [...new Set(brushes.flatMap((b) => Object.keys(b.effects || {})))].filter((k) => effectWorksIn(u, k));
  const useful = keys.map((k) => ({ k, v: bestBrushFor(brushes, k).value })).sort((a, b) => b.v - a.v).slice(0, 6).map(({ k, v }) => effectText(k, v));
  const limits = [c.currencyRewardOnly ? `only ${c.currencyRewardOnly.join('/')} rewards` : '', c.conceptCurrencyOnly ? `only ${c.conceptCurrencyOnly.join('/')} Concepts` : '',
    (c.currencyRewardDisabled || []).length ? `no ${c.currencyRewardDisabled.join('/')} rewards` : ''].filter(Boolean).join(', ');
  return `${limits ? `${limits}; ` : ''}your best brushes there: ${useful.length ? useful.join(', ') : 'none'}`;
}

// The next brush reward. A brush drops the first time you beat a universe's Artist in a visit
// (processCombatRewards). It is rolled when you reincarnate, from the destination's difficulty,
// and kept in pendingBrushes; on load the game already moves any effect that difficulty does
// not offer, so what the save holds is exactly what will drop.
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI'];
// Tier I–VI odds in % by difficulty (`et` in the game).
const BRUSH_TIER_ODDS = {
  original: [85, 14, 0.99, 0.01, 0, 0], easy: [85, 14, 0.99, 0.01, 0, 0], medium: [20, 55, 24.5, 0.475, 0.025, 0],
  hard: [0, 30, 45, 24, 0.975, 0.025], brutal: [0, 0, 20, 60, 19, 1],
};
const effectText = (k, v) => (k === 'qe' ? `QE ×${v}` : `${k.split(':')[1]} ${k.split(':')[0]} ×${v}`);
const brushText = (b) => Object.entries(b.effects || {}).map(([k, v]) => effectText(k, v)).join(', ');

// Tier odds for a brush rolled on arrival in a universe of this difficulty (`Ca` in the game).
// Home moves from its own odds toward Farfield's as the Home Artist difficulty rises: toward
// Parallax up to 1000, Orthogonal by 1e5, Farfield from 1e8 (log scale above 1000).
// Tiers above the starting table's highest are counted in that highest tier (`ls`).
function brushTierOdds(difficulty, homeDifficulty = 0) {
  const O = BRUSH_TIER_ODDS;
  const lerp = (from, to, f) => {
    let top = from.length - 1;
    while (top > 0 && from[top] === 0) top--;
    let extra = 0;
    const out = from.map((v, i) => { const x = v + (to[i] - v) * f; if (i <= top) return x; extra += x; return 0; });
    out[top] += extra;
    return out;
  };
  const t = Number(homeDifficulty) || 0;
  if (difficulty !== 'original' || t <= 0) return O[difficulty] || O.original;
  if (t >= 1e8) return O.brutal;
  if (t >= 1e5) return lerp(O.hard, O.brutal, Math.log10(t / 1e5) / 3);
  if (t >= 1e3) return lerp(O.medium, O.hard, Math.log10(t / 1e3) / 2);
  return lerp(O.original, O.medium, t / 1e3);
}
const fmtPct = (p) => `${Number(p.toPrecision(3))}%`;

// The Brush tab's tier chances: one line per difficulty, just the % per tier.
function brushTierChances(ctx) {
  const home = Number(ctx.mv.homeArtistDifficulty) || 0;
  return ['original', 'easy', 'medium', 'hard', 'brutal'].map((d) => {
    const odds = brushTierOdds(d, home).map((p, i) => (p > 0 ? `${ROMAN[i + 1]} ${fmtPct(p)}` : '')).filter(Boolean);
    const here = ctx.universe && ctx.universe.difficulty === d;
    return { kind: here ? 'focus' : 'note', text: `${DIFFICULTY_NAME[d]}${d === 'original' && home > 0 ? ` (Artist difficulty ${home})` : ''}`, sub: odds.join(' · ') };
  });
}

// Every brush effect key, in the game's order (`Pt`): rewards, QE, then Concepts from Wax up.
const ALL_CURRENCIES = ['Graphite', 'Wax', 'Charcoal', 'Coffee', 'Ink', 'Marker', 'Acrylic', 'Spray', 'Photon', 'Gold Leaf'];
const BRUSH_KEYS = ['qe', ...ALL_CURRENCIES.map((c) => `reward:${c}`), ...ALL_CURRENCIES.slice(1).map((c) => `concept:${c}`)];
// Value range of one effect by tier I–VI (`je` in the game).
const BRUSH_TIER_RANGE = [[5, 25], [10, 100], [25, 250], [100, 1e3], [500, 1e4], [2500, 1e5]];

// The Matrix tab, in the game's own words: every brush effect with the best value you own, what
// you wear, and what the pending brush brings; then each brush. `toBeRecycled` brushes sit in
// the Recycler staging area and cannot be equipped until returned to Inventory.
const EFFECT_GROUPS = [['QE', ['qe']], ['Battle Rewards', ALL_CURRENCIES.map((c) => `reward:${c}`)],
  ['Concept production', ALL_CURRENCIES.slice(1).map((c) => `concept:${c}`)]];
const effectName = (k) => (k === 'qe' ? 'QE gain' : k.startsWith('reward:') ? `${k.slice(7)} rewards` : `${k.slice(8)} Concept production`);
const SECRET_BRUSH_NAMES = { 'secret-bad-santa': 'Bad Santa', 'secret-good-santa': 'Good Santa', 'secret-epic-santa': 'Epic Santa', 'secret-starter': 'Starter Brush' };

function matrixBrushName(b, i) {
  const secret = Object.keys(SECRET_BRUSH_NAMES).find((p) => String(b.id).startsWith(p));
  return secret ? SECRET_BRUSH_NAMES[secret] : `Brush #${i + 1}`;
}

// ---------- Presets tab ----------
// One Brush preset per effect, to copy into the game by hand: battle rewards from the highest
// currency down (the game loads the first preset in the row that matches a sketch, so the scarce
// currency has to come first), then QE, then Concepts (the game's order). Each holds the best brush for that effect (the best
// two with the second hand; effects in one hand multiply). Rows say whether the preset already
// in that slot of the game is as good, so after a new brush only the changed slots need redoing.
const PRESET_ABBR = { Graphite: 'GRA', Wax: 'WAX', Charcoal: 'CHA', Coffee: 'COF', Ink: 'INK', Marker: 'MAR',
  Acrylic: 'ACR', Spray: 'SPR', Photon: 'PHO', 'Gold Leaf': 'GL' };
const PRESET_KEYS = [...ALL_CURRENCIES.slice().reverse().map((c) => `reward:${c}`), 'qe', ...ALL_CURRENCIES.slice(1).map((c) => `concept:${c}`)];
const presetName = (key) => (key === 'qe' ? 'QE' : key.startsWith('concept:') ? `C-${PRESET_ABBR[key.slice(8)]}` : PRESET_ABBR[key.slice(7)]);

function presetPlan(ctx) {
  const col = ctx.mv.collectibles || {};
  const all = (col.brushes || []).map((b, i) => ({ b, i, name: matrixBrushName(b, i) }));
  const usable = all.filter((x) => !x.b.toBeRecycled);
  const byId = new Map(all.map((x) => [x.b.id, x]));
  const hands = (ctx.mv.firstClearPerkIds || []).includes('second-brush-slot') ? 2 : 1;
  const current = col.presets || [];
  const val = (x, key) => Number((x.b.effects || {})[key]) || 0;
  const desc = (x) => `${x.name}: Tier ${ROMAN[x.b.tier] || x.b.tier}${'+'.repeat((x.b.bonusEffects || []).length)} · ${brushText(x.b)}`;
  return PRESET_KEYS.map((key, n) => {
    const picks = usable.filter((x) => val(x, key) > 0).sort((a, b) => val(b, key) - val(a, key)).slice(0, hands);
    const total = picks.reduce((m, x) => m * val(x, key), 1);
    const have = current[n];
    const haveBrushes = ((have && have.brushIds) || []).map((id) => byId.get(id)).filter(Boolean);
    const haveTotal = haveBrushes.filter((x) => !x.b.toBeRecycled && val(x, key) > 0).reduce((m, x) => m * val(x, key), 1);
    const haveText = haveBrushes.length ? haveBrushes.map(desc).join(' + ') : 'no brush';
    const matches = picks.length ? haveBrushes.length > 0 && haveTotal >= total - 1e-9 : !haveBrushes.length;
    // A reward preset also has to load by itself for its currency; one that is right but sits in
    // another slot only needs moving.
    const cur = key.startsWith('reward:') ? key.slice(7) : null;
    const right = (p) => {
      if (!p || !picks.length) return false;
      const got = (p.brushIds || []).map((id) => byId.get(id)).filter((x) => x && !x.b.toBeRecycled && val(x, key) > 0);
      return got.length > 0 && got.reduce((m, x) => m * val(x, key), 1) >= total - 1e-9 && (!cur || !autoBrushOn(ctx) || (p.battleCurrencies || []).includes(cur));
    };
    const ok = matches && (!picks.length || right(have));
    const at = ok ? -1 : current.findIndex((p) => right(p) && (!cur || (p.battleCurrencies || []).includes(cur)));
    return { slot: n + 1, key, name: presetName(key), label: effectName(key), picks, total, have, haveText, matches: ok, at, cur, desc };
  });
}

function presetItems(ctx, from, to) {
  const limit = Number(((ctx.universe || {}).constraints || {}).brushPresetLimit) || 0;
  const wrong = from === 0 ? wrongBrushItem(ctx) : null;
  const head = from === 0 ? [...(wrong ? [wrong] : []), { kind: 'note', text: 'One preset per effect, best brush in each',
    sub: `Shift+1 to Shift+0 load presets 1–10. The game allows up to 25 preset slots. Green rows already match the preset in that slot; the rest need changing. The reward presets go from the highest currency down on purpose: when a sketch pays several currencies, the game loads the first preset in the row that matches, and the highest currency is the one you are short of.${limit ? ` This universe only lets you use the first ${limit} presets.` : ''}` }] : [];
  return [...head, ...presetPlan(ctx).slice(from, to).map((p) => {
    const hotkey = p.slot <= 10 ? ` (Shift+${p.slot % 10})` : '';
    if (!p.picks.length) {
      const keep = `Keep slot ${p.slot} as an empty preset named ${p.name}, so the slots after it stay put.`;
      return { kind: 'skip', text: `${p.slot}. ${p.name}${hotkey}: no brush has ${p.label} yet`,
        sub: !p.have ? `Add preset slot ${p.slot}. ${keep}` : p.matches ? `✓ Your preset ${p.slot} is empty. ${keep}` : `Your preset ${p.slot} (${p.have.name}) has ${p.haveText}. ${keep}` };
    }
    const brushes = p.picks.map(p.desc).join(' + ');
    const trigger = p.cur && autoBrushOn(ctx) ? ` Set it to load for ${p.cur} battles.` : '';
    const status = p.at >= 0 ? `Move your preset ${p.at + 1} (${((ctx.mv.collectibles || {}).presets || [])[p.at].name || p.name}) here.`
      : p.matches ? `✓ Your preset ${p.slot}${p.have && p.have.name ? ` (${p.have.name})` : ''} already has this.`
      : p.have ? `Change preset ${p.slot}${p.have.name ? ` (${p.have.name})` : ''}: it has ${p.haveText}.${trigger}`
        : `Add preset slot ${p.slot}.${trigger}`;
    return { kind: p.matches ? 'have' : 'do', text: `${p.slot}. ${p.name}${hotkey}: ${p.label} ×${Number(p.total.toPrecision(4))}`, sub: `${brushes}. ${status}` };
  })];
}

// ---- Brushes you can recycle ----
// The Brush Recycler keeps 0.01% of a brush's base effects (not its + bonus effects) as a
// permanent bonus (`Ai` in the game). It refuses equipped, Locked and Santa brushes.
// A brush no preset uses is spare. "Safe" when brushes you keep match or beat every effect on
// it (two of them with the second hand); otherwise its mix of effects is unique, so it is only
// "probably" spare, and never while the QE plan on the Brush tab wears it.
const recycleBonus = (b) => Object.entries(b.effects || {}).filter(([k]) => !(b.bonusEffects || []).includes(k));

function recycleItems(ctx) {
  const col = ctx.mv.collectibles || {};
  const all = (col.brushes || []).map((b, i) => ({ b, i, name: matrixBrushName(b, i) }));
  const usable = all.filter((x) => !x.b.toBeRecycled);
  if (!usable.length) return [];
  const hands = (ctx.mv.firstClearPerkIds || []).includes('second-brush-slot') ? 2 : 1;
  const inPreset = new Set(presetPlan(ctx).flatMap((p) => p.picks.map((x) => x.b.id)));
  const inPlan = new Set(((ctx.qePlan && ctx.qePlan.segments) || []).flatMap((s) => s.ids));
  const equipped = new Set(col.equipped || []);
  const keep = usable.filter((x) => inPreset.has(x.b.id) || inPlan.has(x.b.id));
  const val = (x, k) => Number((x.b.effects || {})[k]) || 0;
  const coveredBy = (x) => keep.filter((o) => o !== x && Object.keys(x.b.effects || {}).every((k) => val(o, k) >= val(x, k)));
  const pct = (v) => `+${Number((v / 100).toPrecision(3))}%`;
  const spare = usable.filter((x) => !inPreset.has(x.b.id) && !inPlan.has(x.b.id) && x.b.santa === undefined);
  const items = [];
  const rows = spare.map((x) => {
    const by = coveredBy(x);
    const safe = by.length >= hands;
    const blocked = equipped.has(x.b.id) ? ' Unequip it first.' : x.b.locked ? ' Unlock it first.' : '';
    const bonus = recycleBonus(x.b).map(([k, v]) => `${effectName(k)} ${pct(v)}`).join(', ');
    const why = safe ? `Covered by ${by.slice(0, hands).map((o) => o.name).join(' and ')}: every effect matched or beaten.`
      : 'Not your best for any effect, but no brush you keep beats its whole mix, so check you don’t want it for a combination.';
    return { safe, blocked, item: { kind: blocked ? 'skip' : safe ? 'do' : 'risky',
      text: `${x.name}${blocked ? '' : safe ? ': safe to recycle' : ': probably spare'}`,
      sub: `Tier ${ROMAN[x.b.tier] || x.b.tier}${'+'.repeat((x.b.bonusEffects || []).length)} · ${brushText(x.b)}. ${why}${bonus ? ` Recycling adds ${bonus} permanently.` : ' Recycling adds nothing (only + effects).'}${blocked}` } };
  });
  rows.sort((a, b) => (a.blocked ? 1 : 0) - (b.blocked ? 1 : 0) || (b.safe ? 1 : 0) - (a.safe ? 1 : 0));
  const safeN = rows.filter((r) => r.safe && !r.blocked).length;
  const queued = all.length - usable.length;
  if (!rows.length) {
    items.push({ kind: 'ok', text: 'No spare brushes: every brush is in a preset above or in your QE plan.',
      sub: queued ? `${queued} brush${queued > 1 ? 'es are' : ' is'} already marked to recycle.` : undefined });
    return items;
  }
  items.push({ kind: 'note', text: `${rows.length} brush${rows.length > 1 ? 'es' : ''} no preset needs${safeN ? `, ${safeN} safe to recycle` : ''}`,
    sub: `The Brush Recycler keeps 0.01% of a brush’s base effects as a permanent bonus (not its + effects). Brushes in a preset above or in the QE plan (Brushes › Advice) are kept.${queued ? ` ${queued} more already marked to recycle.` : ''}` });
  for (const r of rows) items.push(r.item);
  return items;
}

function brushMatrix(ctx) {
  const col = ctx.mv.collectibles || {};
  const all = col.brushes || [];
  const pend = col.pendingBrushes || [];
  if (!all.length && !pend.length) return null;
  const cut = new Set(ctx.chain.filter((c) => c.index >= ctx.cut).map((c) => c.currency));
  const works = (key) => key === 'qe' || (effectWorksIn(ctx.universe, key) && !(key.startsWith('concept:') && cut.has(key.slice(8))));
  const nameOf = matrixBrushName;
  const equippedIds = new Set(col.equipped || []);
  const brushes = all.map((b, i) => ({ b, name: nameOf(b, i), tier: ROMAN[b.tier] || String(b.tier || ''), plus: '+'.repeat((b.bonusEffects || []).length),
    equipped: equippedIds.has(b.id), staged: Boolean(b.toBeRecycled), locked: Boolean(b.locked) }));
  const usable = brushes.filter((x) => !x.staged);
  const bestOf = (key) => usable.reduce((m, x) => {
    const v = Number((x.b.effects || {})[key]) || 0;
    return v > 0 && (!m || v > m.value) ? { value: v, name: x.name, tier: x.tier } : m;
  }, null);
  const worn = ctx.equippedEffects || {};
  const next = pend[0] ? pend[0].effects || {} : {};
  const groups = EFFECT_GROUPS.map(([title, keys]) => ({ title, rows: keys.map((key) => {
    const best = bestOf(key);
    const n = Number(next[key]) || null;
    return { key, label: key === 'qe' ? 'QE gain' : key.split(':')[1], works: works(key), best,
      worn: Number(worn[key]) > 1 ? Number(worn[key]) : null, next: n, upgrade: n !== null && !(best && best.value >= n) };
  }) }));
  const rows = groups.flatMap((g) => g.rows);
  return {
    universe: ctx.universe ? ctx.universe.typeCode : '',
    groups,
    counts: { owned: rows.filter((r) => r.best).length, total: rows.length, missing: rows.filter((r) => !r.best).map((r) => effectName(r.key)) },
    brushes: brushes.map((x) => ({ name: x.name, tier: x.tier, plus: x.plus, equipped: x.equipped, staged: x.staged, locked: x.locked,
      effects: Object.entries(x.b.effects || {}).map(([k, v]) => ({ label: effectName(k), value: v, works: works(k), best: !x.staged && bestOf(k)?.value === v })) })),
    pending: pend.map((b) => ({ tier: ROMAN[b.tier] || String(b.tier || ''), plus: '+'.repeat((b.bonusEffects || []).length),
      effects: Object.entries(b.effects || {}).map(([k, v]) => ({ label: effectName(k), value: v, works: works(k), upgrade: !(bestOf(k)?.value >= v) })) })),
    ranges: BRUSH_TIER_RANGE.map(([lo, hi], i) => ({ tier: ROMAN[i + 1], lo, hi })),
  };
}

function nextBrush(ctx) {
  const { mv, universe } = ctx;
  const col = mv.collectibles || {};
  const pending = col.pendingBrushes || [];
  const owned = usableBrushes(ctx);
  const eff = mv.resolvedEffects || mv.permanentEffects || {};
  const plusChance = 0.05 + Math.min(0.45, Number(eff.brushPlusChanceBonus) || 0);
  const doubleChance = Math.min(1, Number(eff.brushDoublePlusChance) || 0);
  const chances = `Bonus (+) effect chance on a roll: ${Math.round(plusChance * 1000) / 10}%${doubleChance ? `, then ++ ${Math.round(doubleChance * 100)}%` : ''}. Repeat clears of PR-9ØŁ2 raise it (toward 50%).`;
  if (!pending.length) {
    const why = mv.currentUniverseArtistDefeated ? 'You already took this universe\'s brush.' : 'None is rolled for this visit.';
    return [{ kind: 'note', text: 'No brush is waiting.',
      sub: `${why} The next one is rolled when you reincarnate, from the destination's difficulty (see Brush tier chances). ${chances}` }];
  }
  const items = pending.map((b, i) => {
    const plus = '+'.repeat((b.bonusEffects || []).length);
    const vs = Object.entries(b.effects || {}).map(([k, v]) => {
      const best = bestBrushFor(owned, k);
      return best ? `${effectText(k, v)} vs your best ×${best.value}${v > best.value ? ' (upgrade)' : ''}` : `${effectText(k, v)} (you have none)`;
    });
    const upgrades = Object.entries(b.effects || {}).filter(([k, v]) => !(bestBrushFor(owned, k)?.value >= v)).length;
    return { kind: upgrades ? 'tip' : 'note',
      text: `${pending.length > 1 ? `Choice ${i + 1}: ` : 'Next brush: '}Tier ${ROMAN[b.tier] || b.tier}${plus} · ${brushText(b)}`,
      sub: `${vs.join('; ')}.` };
  });
  const when = mv.currentUniverseArtistDefeated ? 'It is awarded on your next Artist win here.'
    : `It drops the first time you beat this universe's Artist${universe && universe.artistTool && !mv.currentUniverseArtistUnlocked ? ` (unlock it with the tool: ${fmtLog((artistTool(ctx) || {}).costLog ?? universe.artistTool.costLog10)} ${universe.artistTool.currency})` : ''}.`;
  items.push({ kind: 'note', text: when, sub: `${pending.length > 1 ? 'You pick one of these, and cannot reincarnate until you do. ' : ''}New brushes are not equipped for you. ${chances}` });
  return items;
}

// Feat medals: an earned medal multiplies currency rewards by 1 + (featBase − 1)/10, an enhanced
// one by featBase (applied before the reward exponent). The n-th enhancement costs
// 10 × base^(n(n−1)/2) × 0.99^stacks of your largest currency, and only in Home
// (getMedalCost / purchaseMedal in the game's store). Medals the game enhances by itself (the
// `autoPurchase` ones) sit in the save's purchasedMedals too, but don't count toward the price.
const autoMedals = (ctx) => new Set((ctx.data.feats || []).filter((f) => f.auto).map((f) => f.id));
function medalAdvice(ctx, enhanced, unenhanced) {
  if (!unenhanced.length) return null;
  const { state, mv, universe } = ctx;
  const featBase = Number((state.fundamentals || {}).featBase) || 1.1;
  const eff = mv.resolvedEffects || {};
  const base = Math.max(1.075, 1.1 - Math.max(0, Number(eff.featMedalCostBaseReduction) || 0));
  const discountLog = Math.floor(Math.max(0, Number(eff.featMedalCostReductionStacks) || 0)) * Math.log10(0.99);
  const costLog = (n) => 1 + (n * (n - 1) / 2) * Math.log10(base) + discountLog;
  const n = enhanced.length + 1;
  const richest = Object.entries(state.currencies || {}).map(([c, v]) => [c, lg(v)]).sort((a, b) => b[1] - a[1])[0] || ['', -Infinity];
  let affordable = 0;
  while (affordable < unenhanced.length && costLog(n + affordable) <= richest[1]) affordable++;
  const gainEach = featBase / (1 + (featBase - 1) / 10);
  const allGain = Math.pow(gainEach, unenhanced.length);
  const home = universe && universe.difficulty === 'original';
  const pct = (x) => `${((x - 1) * 100).toFixed(x < 1.1 ? 1 : 0)}%`;
  return { kind: home && affordable ? 'do' : 'note',
    text: `${unenhanced.length} feat medal${unenhanced.length > 1 ? 's' : ''} earned but not enhanced`,
    sub: `Enhancing all of them would add ${pct(allGain)} to currency rewards (each one ${pct(gainEach)}, before the reward exponent). The next costs ${fmtLog(costLog(n))} of your largest currency and each after costs more (the ${unenhanced.length}th: ${fmtLog(costLog(n + unenhanced.length - 1))}). `
      + (home ? (affordable ? `You are Home with ${fmtLog(richest[1])} ${richest[0]}: enhance ${affordable} now.` : `You are Home but have only ${fmtLog(richest[1])} ${richest[0]}.`)
        : `Only possible in Home (00-0000); plan it for when a Home run's currencies get that high.`) };
}

// ---------- Uni Skills tab ----------
// When you reincarnate, the game keeps every skill named by a cleared universe (its
// firstClear.preservedSkills) at the higher of its current level and the level already kept
// (multiverse.preservedSkillLevels). A skill you never bought has no level to keep.
function skillLevelText(level, max) { return max > 0 ? `lv ${level}/${max}` : `lv ${level}`; }

// Every skill bought, and every leveled one at its max rank.
function skillsComplete(ctx, ids) {
  return ids.length > 0 && keptSkillRows(ctx, ids).every((r) => r.level > 0 && !(r.s.maxLevel > 1 && r.level < r.s.maxLevel));
}

// One row per skill: purchased or not, and what reincarnating would keep.
function keptSkillRows(ctx, ids) {
  const levels = ctx.state.skillLevels || {};
  const kept = ctx.mv.preservedSkillLevels || {};
  return ids.map((id) => {
    const s = ctx.skillById.get(id) || { id, name: pretty(id), description: '', maxLevel: 0 };
    return { s, level: num(levels[id]), kept: num(kept[id]), st: skillState(ctx, id) };
  });
}

// The cost of a skill's next level and whether you can pay it.
function skillCostText(ctx, st) {
  const when = st.locked ? `Locked: ${st.locked}`
    : st.costLog <= ctx.quintessenceLog ? 'Affordable now'
      : st.costLog <= addLog(ctx.quintessenceLog, ctx.pendingLog) ? 'Affordable after a Redraw' : 'Not affordable yet';
  return `${fmtLog(st.costLog)} QE · ${when}`;
}

function keptSkillItem(ctx, r) {
  const max = r.s.maxLevel || 0;
  const desc = (r.s.description || '').trim();
  const parts = desc ? [/[.!?]$/.test(desc) ? desc : `${desc}.`] : [];
  if (r.level > 0) {
    const room = max > 0 && r.level < max ? ` More levels are kept too (max ${max}).` : '';
    parts.push(r.kept >= r.level ? `Already kept at lv ${r.kept}.${room}`
      : r.kept > 0 ? `Kept level goes from ${r.kept} to ${r.level} when you reincarnate.${room}`
        : `Kept at lv ${r.level} when you reincarnate.${room}`);
    if (r.st && !r.st.maxed && max !== 1) parts.push(`Next rank (lv ${r.level + 1}): ${skillCostText(ctx, r.st)}.`);
    const partial = max > 1 && r.level < max; // bought, but more ranks left to buy
    return { kind: partial ? 'partial' : 'have', text: `${partial ? '' : '✓ '}${r.s.name}  (${skillLevelText(r.level, max)})`, sub: parts.join(' ') };
  }
  if (r.kept > 0) parts.push(`Already kept at lv ${r.kept}.`);
  if (r.st) parts.push(`${skillCostText(ctx, r.st)}.`);
  return { kind: r.kept > 0 ? 'skip' : 'missing', text: `✗ ${r.s.name}  (not purchased)`, sub: parts.join(' ') };
}

function uniSkills(ctx) {
  const { mv, universe } = ctx;
  if (!universe) return [{ kind: 'note', text: 'Could not tell which universe you are in.' }];
  const ids = universe.preservedSkills || [];
  if (!ids.length) return [{ kind: 'note', text: `${universeLabel(universe)} keeps no skills.` }];
  const rows = keptSkillRows(ctx, ids);
  const cleared = (mv.completedUniverseIds || []).includes(universe.id);
  return [{
    kind: 'note',
    text: `${universeLabel(universe)}: ${rows.filter((r) => r.level > 0).length} of ${rows.length} purchased`,
    sub: cleared
      ? 'Cleared. When you reincarnate, each skill below is kept at the highest level you have when you leave.'
      : mv.currentUniverseArtistDefeated
        ? 'Artist beaten. When you reincarnate, each purchased skill below is kept at its level then.'
        : 'Beat the Artist here, then reincarnate: each purchased skill below is kept at its level then. Unpurchased ones are not kept.',
  }, ...rows.map((r) => keptSkillItem(ctx, r))];
}

// ---- Universe records ----
// The game's own records (pastUniverseStatistics), the same ones its Steam leaderboards use:
// Earliest Victory = lowest lifetime QE (totalQuintessenceGained, pending not included) when the
// Artist fell; Fastest = active plus offline time in the universe until the Artist fell (the
// record is written when you reincarnate); Highest QE = lifetime plus pending QE.
const fmtDur = (s) => {
  const m = Math.max(0, Math.round(s / 60));
  return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${(m / 1440).toFixed(1)} days`;
};
const mantLog = (v) => (v && typeof v === 'object' && Number(v.mantissa) > 0 ? Math.log10(Number(v.mantissa)) + Number(v.exponent) : lg(v));

function universeRecordsFor(ctx, id) {
  const past = ctx.state.pastUniverseStatistics || {};
  const ranksAll = ctx.state.lastCheckedSteamLeaderboardRanks || {};
  const ranks = Object.values(ranksAll)[0] || {};
  const key = id.replace(/-/g, '_');
  const rank = (board) => (Number(ranks[`rd_${board}_${key}_v2`]) > 0 ? ` (global #${ranks[`rd_${board}_${key}_v2`]})` : '');
  const fastest = Number((past.fastestUniverseTimes || {})[id]);
  return {
    clears: Number((ctx.mv.totalClearsByUniverse || {})[id]) || 0,
    earliestLog: mantLog((past.lowestVictoryQuintessenceByUniverse || {})[id]),
    fastest: fastest > 0 ? fastest : null,
    highestLog: lg((past.highestQuintessenceByUniverse || {})[id]),
    rank,
  };
}

function recordsHere(ctx) {
  const { mv, state, universe } = ctx;
  if (!universe || !mv.isUnlocked) return [];
  const r = universeRecordsFor(ctx, universe.id);
  const beaten = Boolean(mv.currentUniverseArtistDefeated);
  const items = [];
  if (r.earliestLog === -Infinity && !r.fastest) {
    items.push({ kind: 'note', text: `No records in ${universeLabel(universe)} yet`, sub: 'Your first clear here sets your Earliest Victory and Fastest times; repeat clears try to beat them.' });
    return items;
  }
  items.push({ kind: 'note', text: `${universeLabel(universe)}: cleared ${r.clears} time${r.clears === 1 ? '' : 's'}`,
    sub: 'Lower lifetime QE at the Artist win is an earlier victory; less time in the universe is a faster one. Each is its own Steam leaderboard.' });
  // Earliest Victory.
  const lifeLog = lg(state.totalQuintessenceGained);
  const withPending = addLog(lifeLog, lg(state.pendingQuintessence));
  if (r.earliestLog > -Infinity) {
    const target = `Earliest Victory to beat: ${fmtLog(r.earliestLog)} lifetime QE${r.rank('earliest_victory')}`;
    let kind, sub;
    if (beaten) { kind = 'note'; sub = 'You have beaten this run’s Artist; the record keeps your lowest win.'; }
    else if (lifeLog >= r.earliestLog) { kind = 'skip'; sub = `Out of reach this run: your lifetime QE is ${fmtLog(lifeLog)}. Next time here, beat the Artist before your lifetime QE passes ${fmtLog(r.earliestLog)}.`; }
    else if (withPending >= r.earliestLog) { kind = 'risky'; sub = `You are at ${fmtLog(lifeLog)}, but your next Redraw adds ${fmtLog(lg(state.pendingQuintessence))} pending and puts you past it. Beat the Artist before Redrawing.`; }
    else { kind = 'do'; sub = `You are at ${fmtLog(lifeLog)} lifetime QE (×${fmtLog(r.earliestLog - lifeLog)} headroom). Pending QE doesn’t count until you Redraw, so beat the Artist before your lifetime QE passes ${fmtLog(r.earliestLog)}.`; }
    items.push({ kind, text: target, sub });
  }
  // Fastest clear.
  if (r.fastest) {
    const stats = mv.currentUniverseStats || {};
    const elapsed = beaten && Number(mv.currentUniverseClearTime) > 0 ? Number(mv.currentUniverseClearTime)
      : (Number(stats.activeTime) || 0) + (Number(stats.offlineTime) || 0) + (Number(state.activeTime) || 0) + (Number(state.offlineTime) || 0);
    const target = `Fastest clear to beat: ${fmtDur(r.fastest)}${r.rank('fastest')}`;
    const left = r.fastest - elapsed;
    if (beaten) {
      items.push({ kind: elapsed < r.fastest ? 'ok' : 'note', text: target,
        sub: elapsed < r.fastest ? `This clear took ${fmtDur(elapsed)}: a new record, saved when you reincarnate.` : `This clear took ${fmtDur(elapsed)}.` });
    } else if (left <= 0) {
      items.push({ kind: 'skip', text: target, sub: `Out of reach this run: ${fmtDur(elapsed)} in this universe so far.` });
    } else {
      items.push({ kind: 'meter', text: target, bar: Math.max(0, Math.min(1, elapsed / r.fastest)),
        sub: `${fmtDur(elapsed)} in so far: beat the Artist within ${fmtDur(left)} (by about ${clockAt(ctx.now, left / 60)}).` });
    }
  }
  // Highest QE.
  if (r.highestLog > -Infinity) {
    items.push({ kind: withPending > r.highestLog ? 'ok' : 'note', text: `Highest QE here: ${fmtLog(r.highestLog)}${r.rank('highest_qe')}`,
      sub: withPending > r.highestLog ? `This run is past it at ${fmtLog(withPending)} (lifetime plus pending).` : `This run: ${fmtLog(withPending)} (lifetime plus pending).` });
  }
  return items;
}

// The Universe records table: every universe you have QE in, in the game's order. Each row has your
// highest QE, the lowest lifetime QE you beat the Artist at, and your ATK and HP when he died (from
// the helper's own log, see artistkills.js): that earliest win's if it was logged, else the latest.
function universeRecords(ctx) {
  return ctx.universes.map((u) => {
    const r = universeRecordsFor(ctx, u.id);
    const here = Boolean(ctx.universe && ctx.universe.id === u.id);
    // The game files a run's QE when you reincarnate; this run may already be past the record.
    const live = here ? addLog(lg(ctx.state.totalQuintessenceGained), lg(ctx.state.pendingQuintessence)) : -Infinity;
    const highest = Math.max(r.highestLog, live);
    if (highest === -Infinity && r.earliestLog === -Infinity) return null;
    const kills = ctx.kills.filter((k) => k.universe === u.id).sort((a, b) => a.t - b.t);
    const first = kills.find((k) => Math.abs(k.qeLog - r.earliestLog) < 1e-6);
    const k = first || kills[kills.length - 1];
    return {
      name: u.typeCode, short: universeShortName(u), clears: r.clears, here,
      highest: highest > -Infinity ? fmtLog(highest) : null,
      highestNote: live > r.highestLog ? 'this run' : r.rank('highest_qe').replace(/^ \(global (.*)\)$/, '$1'),
      earliest: r.earliestLog > -Infinity ? fmtLog(r.earliestLog) : null,
      earliestNote: r.rank('earliest_victory').replace(/^ \(global (.*)\)$/, '$1'),
      kill: k ? { atk: fmtLog(k.atkLog), hp: fmtLog(k.hpLog), note: [k.approx ? 'approx.' : '', first ? '' : 'latest win'].filter(Boolean).join(', ') } : null,
    };
  }).filter(Boolean);
}

// Cleared universes other than this one, in the game's universe order. Their skills are kept
// whenever you reincarnate, from any universe, so buying them anywhere counts.
function clearedUniverses(ctx) {
  const done = new Set(ctx.mv.completedUniverseIds || []);
  return ctx.universes.filter((u) => done.has(u.id) && (!ctx.universe || u.id !== ctx.universe.id) && (u.preservedSkills || []).length);
}

// The cheapest ranks still to buy among the skills this universe and the cleared ones keep, and how
// far your QE is from each. A skill two universes keep is listed once.
const NEXT_RANKS_SHOWN = 5;
function nextKeptRanks(ctx) {
  const from = new Map(); // skill id -> labels of the universes that keep it
  for (const u of [...(ctx.universe ? [ctx.universe] : []), ...clearedUniverses(ctx)]) {
    for (const id of u.preservedSkills || []) from.set(id, [...(from.get(id) || []), universeLabel(u)]);
  }
  const rows = keptSkillRows(ctx, [...from.keys()]).filter((r) => r.st && !r.st.maxed).sort((a, b) => a.st.costLog - b.st.costLog);
  if (!rows.length) return [];
  const bank = ctx.quintessenceLog;
  const after = addLog(bank, ctx.pendingLog);
  return [{ kind: 'note', text: `You have ${fmtLog(bank)} QE${ctx.pendingLog > -Infinity ? `, ${fmtLog(after)} after a Redraw` : ''}`,
    sub: `${rows.length} kept skill${rows.length > 1 ? 's have' : ' has'} ranks left to buy${rows.length > NEXT_RANKS_SHOWN ? `; the ${NEXT_RANKS_SHOWN} cheapest are below` : ''}. Bars are on a log scale, with pending QE counted.` },
  ...rows.slice(0, NEXT_RANKS_SHOWN).map((r) => {
    const cost = r.st.costLog;
    const text = `${r.s.name} ${skillLevelText(r.level + 1, r.s.maxLevel || 0)}: ${fmtLog(cost)} QE`;
    const keeps = `Kept from ${from.get(r.s.id).join(' and ')}.`;
    if (r.st.locked) return { kind: 'locked', text, sub: `Locked: ${r.st.locked}. ${keeps}` };
    if (cost <= bank) return { kind: 'do', text, sub: `Affordable now. ${keeps}`, bar: 1 };
    if (cost <= after) return { kind: 'meter', text, sub: `Affordable after a Redraw. ${keeps}`, bar: 1 };
    const share = Math.pow(10, after - cost);
    const gap = share >= 0.01 ? `${Math.floor(share * 100)}% of the cost after a Redraw` : `×${fmtLog(cost - after)} short, even after a Redraw`;
    return { kind: 'meter', text, sub: `${gap[0].toUpperCase()}${gap.slice(1)}. ${keeps}`, bar: Math.max(0, Math.min(1, after / cost)) };
  })];
}

function clearedUniverseSkills(ctx, u) {
  const rows = keptSkillRows(ctx, u.preservedSkills);
  const bought = rows.filter((r) => r.level > 0).length;
  const partial = rows.filter((r) => r.level > 0 && r.s.maxLevel > 1 && r.level < r.s.maxLevel);
  const ranks = partial.length ? `${partial.length} not at max rank` : '';
  return [{ kind: 'note', text: `${bought} of ${rows.length} purchased${ranks ? ` · ${ranks}` : ''}`,
    sub: bought < rows.length || partial.length
      ? `You cleared this universe, so skills and ranks you buy in any universe are kept from your next reincarnation.${partial.length ? ` More ranks to buy: ${partial.map((r) => `${r.s.name} (${r.level}/${r.s.maxLevel})`).join(', ')}.` : ''}`
      : 'All purchased at max rank.' },
  ...rows.map((r) => keptSkillItem(ctx, r))];
}

// What clearing this universe takes, and how much of it is done: the Requirements as a checklist
// (Now and Progress). Built from the same readings as the Goal tab.
function clearChecklist(ctx) {
  const { mv, universe: u, state } = ctx;
  if (!u || !mv.isUnlocked) return [];
  const items = [];
  if ((mv.completedUniverseIds || []).includes(u.id)) items.push({ kind: 'have', text: 'Cleared before', sub: 'Its first-clear rewards are already yours; a clear now counts for records and kept skill levels.' });
  if (u.artistTool) {
    if (mv.currentUniverseArtistUnlocked || mv.currentUniverseArtistDefeated) items.push({ kind: 'have', text: 'Artist unlocked' });
    else {
      const have = lg((state.currencies || {})[u.artistTool.currency]);
      const cost = (artistTool(ctx) || {}).costLog ?? u.artistTool.costLog10;
      items.push({ kind: 'meter', text: `Unlock the Artist: Unlabeled Thing, ${fmtLog(cost)} ${u.artistTool.currency}`, sub: `You have ${fmtLog(have)} ${u.artistTool.currency} (bar on a log scale).`, bar: Math.max(0, Math.min(1, have / cost)) });
    }
  }
  if (mv.currentUniverseArtistDefeated) items.push({ kind: 'have', text: 'Artist beaten', sub: 'Reincarnate when you are ready; level the kept skills below first.' });
  else if (mv.currentUniverseArtistUnlocked) {
    const a = artistOdds(ctx);
    const odds = a ? oddsText(a.now.winRate) : null;
    items.push({ kind: a && a.ready ? 'do' : 'partial', text: a ? `Beat the Artist: ${odds} a try now${a.ready ? ', fight it' : ''}` : 'Beat the Artist',
      sub: a && !a.ready && a.at ? `Worth fighting from ATK ${fmt(a.at.atk)} and HP ${fmt(a.at.hp)} (you have ${fmt(ctx.P.attack)} and ${fmt(ctx.P.maxHp)}).` : '' });
  } else items.push({ kind: 'missing', text: 'Beat the Artist', sub: 'Unlock it first.' });
  const ids = u.preservedSkills || [];
  if (ids.length) {
    const rows = keptSkillRows(ctx, ids);
    const maxed = rows.filter((r) => r.level > 0 && !(r.s.maxLevel > 1 && r.level < r.s.maxLevel));
    const unbought = rows.filter((r) => !(r.level > 0)).map((r) => r.s.name);
    const low = rows.filter((r) => r.level > 0 && r.s.maxLevel > 1 && r.level < r.s.maxLevel).map((r) => `${r.s.name} ${r.level}/${r.s.maxLevel}`);
    items.push({ kind: maxed.length === rows.length ? 'have' : 'partial', text: `Kept skills: ${maxed.length} of ${rows.length} maxed`,
      sub: maxed.length === rows.length ? 'All at max rank, so reincarnating keeps them in full.' : `${[unbought.length ? `not bought: ${unbought.join(', ')}` : '', low.length ? `not maxed: ${low.join(', ')}` : ''].filter(Boolean).join('; ')}. Reincarnating keeps each at the level you have then.`,
      bar: maxed.length / rows.length });
  }
  return items;
}

// The Goal tab's "This universe": its rules (the requirements a plan has to work within), the
// Artist tool, what the first clear gives, player tips and the QE exponent.
function universeHere(ctx) {
  const { mv, state, universe } = ctx;
  if (!mv.isUnlocked) return [{ kind: 'note', text: 'Multiverse not unlocked yet: defeat the Artist first.' }];
  const items = [];
  const completed = new Set(mv.completedUniverseIds || []);
  if (universe) {
    const c = universe.constraints || {};
    const rules = universeRules(universe);
    items.push({ kind: 'note', text: `${universeLabel(universe)}: ${rules.length ? `${rules.length} special rule${rules.length === 1 ? '' : 's'}` : 'no special rules'}`,
      sub: rules.length ? 'In the game\'s own words. Every plan here works within them.' : 'The game\'s usual rules apply.' });
    for (const r of rules) items.push({ kind: 'rule', text: r.text, sub: r.sub, link: r.link });
    // The Artist (its tool, then the fight) is in "Clear this universe" and the Clear checklist.
    if (!completed.has(universe.id)) {
      const t = firstClearText(ctx, universe);
      if (t) items.push({ kind: 'tip', text: 'First clear here gives', sub: `${t}${universe.preservedSkills.length ? '. Kept skills keep the highest level you reach before reincarnating, so level them up before you leave.' : ''}` });
    }
    if (universe.id === PR5_ID && completed.has(universe.id)) items.push(...pr5Speedrun(ctx));
    for (const tip of COMMUNITY_TIPS[universe.id] || []) items.push({ kind: 'farm', text: 'Player tip', sub: tip });
    const exp = Math.floor(addLog(ctx.lifetimeLog, ctx.pendingLog));
    if (exp > 0) {
      items.push({ kind: 'tip', text: `This universe's QE exponent: e${exp}`,
        sub: `Repeat rewards use floor(log10(lifetime + pending QE)); many grow with its square, some linearly. The next step, e${exp + 1}, needs ${fmtLog(exp + 1)} QE in total (now ${fmtLog(addLog(ctx.lifetimeLog, ctx.pendingLog))}). Pending QE counts${c.quintessenceRedrawMinutesDivisor ? ', without the minutes divisor' : ''}, so there is no need to Redraw before reincarnating.` });
    }
  }
  return items;
}

// PR5 repeat clears, from the Discord's speedrun reports (20–30 minutes; a 27-minute record before
// PR1, with a Temporal Skip): quick runs that each earn Wax concept M1, swap to QE and skip, then
// one deep run for the Artist. Each step names your own presets and checks what this save has.
// Wax milestones reset at every Redraw until PR1's preserve-wax-charcoal-milestones perk; with it,
// players skip straight to the QE runs.
const PR5_ID = 'mv-easy-5';
const PR5_READY_QE_LOG = Math.log10(5e7); // players: 50–200M QE to spend beats the Artist "in a decent fashion"
const PR5_READY_ATK = 3000; // and "if you can get like 3k attack you're ready"
function pr5Speedrun(ctx) {
  const { mv, state, fund } = ctx;
  const col = mv.collectibles || {};
  const usable = usableBrushes(ctx);
  const limit = Number(((ctx.universe || {}).constraints || {}).brushPresetLimit) || Infinity;
  const presets = (col.presets || []).slice(0, limit);
  // The strongest preset for an effect; on a tie, the one Auto loads for that currency's fights.
  const bestPreset = (key) => presets.reduce((m, p, i) => {
    if (!p || p.brushIds == null) return m;
    const v = Number(presetEffects(p, usable)[key]) || 1;
    const auto = (p.battleCurrencies || []).includes(key.split(':')[1]);
    return v > 1 && (!m || v > m.v || (v === m.v && auto && !m.auto)) ? { i, v, auto, name: p.name || `preset ${i + 1}` } : m;
  }, null);
  const x = (v) => `×${Number(v.toPrecision(3))}`;
  const named = (b, what) => (b ? `${b.name} (preset ${b.i + 1}, ${what} ${x(b.v)})` : null);
  const waxR = bestPreset('reward:Wax');
  const waxC = bestPreset('concept:Wax');
  const qe = bestPreset('qe');
  const perks = new Set(mv.firstClearPerkIds || []);
  const keepsWax = perks.has('preserve-wax-charcoal-milestones');
  const waxM = (ctx.chain.find((c) => c.currency === 'Wax') || {}).milestone || 0;
  const hasAuto = perks.has('advanced-brush-settings');
  const skips = fund.timeSkipsUnlocked ? Math.floor(Number(state.timeSkipCharges) || 0) : 0;
  const skipMin = Number(fund.timeSkipDurationMinutes) || 30;
  const atk = Number(ctx.P.attack) || 0;
  const items = [{ kind: 'note', text: 'PR5 speedrun (repeat clear)',
    sub: `Players report 20–30 minutes: a few quick runs for QE, then one deep run for the Artist (${fmt(Number((ctx.universe.artistStats || {}).maxHp) || 0)} HP, ${fmt(Number((ctx.universe.artistStats || {}).attack) || 0)} ATK). From the KuzziGames Discord.` }];

  // 1. Wax concept M1 each quick run, unless PR1's perk keeps it.
  if (keepsWax && waxM >= 1) {
    items.push({ kind: 'have', text: '1. Wax concept M1: kept across Redraws', sub: 'PR1\'s perk keeps it, so each quick run goes straight to step 2.' });
  } else {
    const fpd = ctx.fights.find((f) => f.id === 'fountain_pen_duelist');
    const board = fpd ? `Fountain Pen Duelist is on this board (${Math.round(fpd.winRate * 100)}% a fight).` : 'Fountain Pen Duelist is not on this board: Redraw for it.';
    items.push({ kind: waxM >= 1 ? 'have' : 'tip', text: `1. Each quick run: Wax concept M1 first${waxM >= 1 ? ' (done this run)' : ''}`,
      sub: `Wear ${named(waxR, 'Wax reward') || 'your best Wax reward brush'}. Boost Perspective Block, kill the first rough sketches, then turn Auto-Challenge off and fight Fountain Pen Duelist (Wax 50 a win); one fight is usually enough. Danger Noodle 2–3 times also works.${waxM >= 1 ? '' : ` ${board}`}${keepsWax ? '' : ' Wax milestones reset at every Redraw until you clear PR-Ȧ7Ø9 (PR1); after that this step goes away.'}` });
  }

  // 2. Concept, then QE, a Temporal Skip and a Redraw; 2–3 times.
  const pend = (col.pendingBrushes || []).find((b) => Number((b.effects || {}).qe) > (qe ? qe.v : 1));
  const swap = [waxC ? `${named(waxC, 'Wax concept')} for about 30 seconds` : null, `then ${named(qe, 'QE') || 'your best QE brush'}`].filter(Boolean).join(', ');
  items.push({ kind: waxM >= 1 || keepsWax ? 'tip' : 'farm', text: '2. Then swap brushes, Temporal Skip, Redraw (2–3 times)',
    sub: `Wear ${swap}, use a Temporal Skip right after putting on the QE brush (${skipMin} minutes at once), then Redraw. Fight Clockwork Heart while it runs.${hasAuto ? ' Turn Auto off for the swap: the QE preset pays no battle currency, so Auto would replace it at the next fight.' : ''} ${skips ? `You have ${skips} Temporal Skip${skips === 1 ? '' : 's'}.` : 'No Temporal Skips charged: wait about 30 seconds on QE instead.'}${pend ? ` Your waiting brush has QE ×${pend.effects.qe} (vs ${qe ? x(qe.v) : '×1'}): keep it and put it in the QE preset first.` : ''}` });

  // 3. The deep run.
  const ready = atk >= PR5_READY_ATK ? 'you have the ATK' : ctx.quintessenceLog >= PR5_READY_QE_LOG ? 'you have the QE' : '';
  items.push({ kind: ready ? 'tip' : 'farm', text: `3. Final run once you have 50–200M QE or about 3K ATK${ready ? ` (${ready})` : ''}`,
    sub: `Spend the QE on ATK and HP, go deep with Portfolio Review 5, kill Rorschach Bat and boost Six-Fingered Hand, then fight the Artist after Off-Center Portrait. Now: ${fmtLog(ctx.quintessenceLog)} QE to spend, ${fmt(atk)} ATK. "Clear this universe" has your real odds.` });
  return items;
}

// The Progress tab's "Multiverse": medals, which tier unlocks next, the next universes, codes for
// later and the universes to hold off on.
function multiverseNext(ctx) {
  const { mv, state, universe } = ctx;
  if (!mv.isUnlocked) return [];
  const items = [];
  const completed = new Set(mv.completedUniverseIds || []);
  const unlocked = new Set(mv.unlockedUniverseIds || []);
  const medals = new Set(state.purchasedMedals || []);
  const auto = autoMedals(ctx);
  const enhanced = [...medals].filter((m) => !auto.has(m));
  const unenhanced = (state.achievedMedals || []).filter((m) => !medals.has(m) && !auto.has(m));
  const medalItem = medalAdvice(ctx, enhanced, unenhanced);
  if (medalItem) items.push(medalItem);
  const done = (difficulty) => [...completed].filter((id) => (ctx.universes.find((u) => u.id === id) || {}).difficulty === difficulty).length;
  for (const [tier, [prev, need]] of Object.entries(GATE)) {
    const have = done(prev);
    if (have < need) { items.push({ kind: 'note', text: `${DIFFICULTY_NAME[tier]} universes unlock after ${need} different ${DIFFICULTY_NAME[prev]} clears (you have ${have}).` }); break; }
  }
  const nextUp = NEXT_UNIVERSES.map((id) => ctx.universes.find((u) => u.id === id))
    .filter((u) => u && !completed.has(u.id) && (!universe || u.id !== universe.id)).slice(0, 3);
  for (const u of nextUp) {
    const tip = (COMMUNITY_TIPS[u.id] || [])[0];
    items.push({ kind: unlocked.has(u.id) ? 'farm' : 'locked', text: `Next: ${universeLabel(u)}${unlocked.has(u.id) ? '' : ' (locked)'}`,
      sub: [firstClearText(ctx, u), brushFit(ctx, u), tip ? `Players: ${tip}` : ''].filter(Boolean).join(' · ') });
  }
  const laterCodes = ctx.codes.later.filter((c) => !c.action); // the rest are in Do now
  if (laterCodes.length) {
    items.push({ kind: 'note', text: 'Secret codes for later', sub: laterCodes.map((c) => `${c.text} (${c.reward}) ${c.wait}`).join(' · ') });
  }
  const warn = [];
  const m5 = ctx.universes.find((u) => u.id === 'mv-medium-5');
  if (m5 && unlocked.has(m5.id) && !completed.has(m5.id)) warn.push(`${m5.typeCode}: at most ${m5.constraints.maxRedraws || 20} Redraws; wait until you have cleared an Orthogonal universe`);
  const e1 = ctx.universes.find((u) => u.id === 'mv-easy-1');
  if (e1 && unlocked.has(e1.id) && !completed.has(e1.id) && enhanced.length < 50) warn.push(`${e1.typeCode}: the game warns about it below 50 enhanced medals (you have ${enhanced.length}; automatic medals don't count)`);
  if (warn.length) items.push({ kind: 'skip', text: 'Hold off on', sub: warn.join(' · ') });
  return items;
}

function principles() {
  return [
    { kind: 'note', text: 'Concept Milestones come first. They are reached from currency earned in the current Redraw, and each one switches on more of the Concept chain.' },
    { kind: 'note', text: 'Redraw when a run grows lifetime QE slower than its own average (Plan › Redraw tracks this). Softcap strength differs by universe: each tier is ÷2 at Home but ÷6 in some Parallax universes. Redrawing before the Concept chain is running wastes the run.' },
    { kind: 'note', text: 'Reward exponents beat reward multipliers: a reward is (base × multiplier) raised to (1 + exponent).' },
    { kind: 'note', text: 'Repeat wins decay (1 / (1 + wins × decay)). Spread wins across many sketches and lower Decay Factor.' },
    { kind: 'note', text: "Spend Quintessence on exponents and decay as soon as you can afford them; don't hoard it." },
    { kind: 'note', text: 'Tools beat stat upgrades. Among stats, HP and ATK first; percent upgrades only help stats you already have.' },
    { kind: 'note', text: 'After the Artist dies, push QE before reincarnating if the next power of ten is close: many repeat rewards grow with the square of the QE exponent (some linearly), and the exponent only rises when lifetime + pending QE crosses a power of ten.' },
    { kind: 'note', text: 'Generators and the Synthesizer keep working offline; Battle Speedup and Temporal Skips charge over time, so never let them sit full.' },
    ...COMMUNITY_GENERAL.map((t) => ({ kind: 'farm', text: 'Player tip', sub: t })),
  ];
}

// Feats that just need doing now (a Gallery line-up, or progress already at the target), for the
// alert at the bottom of the window. Cheap enough to run with the cooldown poll.
function featAlerts(state, data, now = Date.now()) {
  try {
    const ctx = buildContext(state, data, now, []);
    return feats.featsNow(ctx).filter((i) => i.kind === 'do' && i.feat).map((i) => ({ id: i.feat, title: i.text, sub: i.sub }));
  } catch {
    return [];
  }
}

// ---------- Beat this universe ----------
// The chain to a clear: buy the Artist tool (a currency amount), then beat the Artist. Built
// from the game's rules: the fight simulator for what each fight needs, the reward formula for
// what each win pays, and measured growth of your ATK and HP for how long it takes.

// Power of ten of what one victory pays in `cur` against sketch `s` (`Ca`/`$g` in the game):
// (amount × (1 + mult/100) × feat medals)^(1 + exponent), then the brush and universe multipliers
// and the booster. Decay comes on top: victory k pays 1/(1 + k × decay) of this.
function rewardLog(ctx, s, cur) {
  const r = (s.rewards || []).find((x) => x.currency === cur && x.amount > 0);
  if (!r || !effectWorksIn(ctx.universe, `reward:${cur}`)) return -Infinity;
  const k = curKey(cur);
  const add = 1 + num(ctx.fund[`${k}RewardMultiplier`]) / 100;
  const exp = num(ctx.fund[`${k}RewardExponent`]);
  const feat = Number(ctx.fund.featMedalMultiplier) > 1 ? Number(ctx.fund.featMedalMultiplier) : 1;
  let l = Math.log10(r.amount) + (add > 1 ? Math.log10(add) : 0) + Math.log10(feat);
  if (exp > 0 && l > 0) l *= 1 + exp;
  const c = (ctx.universe && ctx.universe.constraints) || {};
  l += Math.log10((Number(c.currencyRewardMultiplier) || 1) * (Number(c.allRewardMultiplier) || 1));
  l += Math.log10(Number(ctx.equippedEffects[`reward:${cur}`]) || 1);
  if ((ctx.state.boostedSketchIds || []).includes(s.id)) l += Math.log10(1 + (Number(ctx.fund.rewardBoosterEffect) || 50) / 100);
  return l;
}

// Victories needed from `from` on for a sketch paying 10^perLog a victory (with decay) to pay
// 10^needLog, or Infinity if even Max Victories is not enough.
function victoriesFor(ctx, perLog, needLog, from) {
  const d = Number(ctx.fund.rewardDecay) || 1;
  const target = Math.pow(10, needLog - perLog);
  let sum = 0;
  for (let k = from; k < ctx.maxVictories; k++) { sum += 1 / (1 + k * d); if (sum >= target) return k - from + 1; }
  return Infinity;
}

// Smallest ATK and HP multiples that win a fight at least 90% of the time (or null), searched on
// a grid. `fightWith(P)` returns the win rate with player stats P.
const MULTS = [1, 2, 3, 5, 10, 20, 30, 50, 100, 200, 500, 1000, 3000, 10000];
function statsNeeded(P, fightWith) {
  let best = null;
  for (const h of [1, 2, 3, 5, 10, 30, 100, 300]) {
    for (const a of MULTS) {
      if (best && Math.log10(a) + Math.log10(h) >= best.cost) break;
      const w = fightWith({ ...P, attack: (P.attack || 0) * a, maxHp: (P.maxHp || 0) * h });
      if (w >= 0.9) { best = { atk: a, hp: h, winRate: w, cost: Math.log10(a) + Math.log10(h) }; break; }
    }
  }
  return best;
}

// Your ATK and HP growth per hour in this Redraw, from the main process's readings.
function statGrowth(ctx) {
  const base = (ctx.history || []).filter((h) => h.redrawCount === ctx.redrawCount && ctx.now - h.t >= 600000 && h.atkLog !== undefined)
    .sort((a, b) => a.t - b.t)[0];
  if (!base) return null;
  const hours = (ctx.now - base.t) / 3600000;
  return { atk: (lg(ctx.P.attack) - base.atkLog) / hours, hp: (lg(ctx.P.maxHp) - base.hpLog) / hours, hours };
}

// The cheapest ATK and HP multiples at which the Artist is worth retrying: about 2% a try with Auto
// Retry (it costs nothing but time), 10% without. Long-run odds, since a few % needs many fights.
// Memoized per stat level, as it takes a few seconds.
const artistGoal = (ctx) => (ctx.state.autoRetryUnlocked ? 0.02 : 0.1);
// A little under the goal still counts: the odds are counted from simulated fights, and the advice
// must not flip on that noise.
const NEAR_GOAL = 0.75;
const retryMemos = new Map();
let lastTarget = null; // the target given last, as ATK and HP
let retryMemo = { key: null, value: null }; // the last one asked for, for meditationPick's memo
function retryTarget(ctx, sk, u, P = ctx.P) {
  const goal = artistGoal(ctx);
  // Every stat in the key, not just ATK and HP: your best run and your stats now can share those
  // and differ in the rest, and a target found for one means nothing for the other.
  const sig = Object.keys(P).filter((k) => typeof P[k] === 'number').sort().map((k) => `${k}:${Number(P[k].toPrecision(3))}`).join(',');
  const key = [u.id, JSON.stringify(sk.stats), Math.round(lg(P.attack) * 20), Math.round(lg(P.maxHp) * 20), goal, sig].join('|');
  if (retryMemos.has(key)) { retryMemo = { key, value: retryMemos.get(key) }; return retryMemo.value; }
  let best = null;
  const atk0 = num(P.attack), hp0 = num(P.maxHp);
  const tryAt = (a, h) => {
    const Q = { ...P, attack: atk0 * a, maxHp: hp0 * h };
    // Fixed fight counts, not a time limit, so the answer is the same on every reading.
    const quick = longShot(Q, sk, u, ctx.ta, { budgetMs: 1e9, maxRuns: 150, raw: true });
    return !quick.wins || quick.winRate > goal * 4 ? quick : longShot(Q, sk, u, ctx.ta, { budgetMs: 1e9, maxRuns: 3000, raw: true });
  };
  // ATK in fixed steps (×1.12) that don't depend on your stats: the target stays put as you grow
  // towards it.
  const STEP = 0.05;
  const first = Math.floor(lg(atk0) / STEP) + 1;
  const mult = (i) => (i === 0 ? 1 : Math.pow(10, (first + i - 1) * STEP) / atk0);
  for (const h of [1, 1.5, 2, 3, 5, 10]) {
    let lo = 0, hi = 30, hit = null;
    if (best) while (hi >= 0 && Math.log10(mult(hi)) + Math.log10(h) >= best.cost) hi--;
    if (hi < 0) break;
    const top = tryAt(mult(hi), h);
    if (top.winRate < goal * NEAR_GOAL) continue;
    hit = { i: hi, r: top };
    while (lo < hit.i) {
      const mid = (lo + hit.i) >> 1;
      const r = tryAt(mult(mid), h);
      if (r.winRate >= goal * NEAR_GOAL) hit = { i: mid, r }; else lo = mid + 1;
    }
    best = { atk: mult(hit.i), hp: h, winRate: hit.r.winRate, avgFight: hit.r.avgFight, cost: Math.log10(mult(hit.i)) + Math.log10(h), goal };
  }
  // Near a step's edge a small change in your other stats would move the target back and forth: the
  // last one stays while it still wins about as often and nothing much cheaper does.
  const was = lastTarget && lastTarget.u === u.id && lastTarget.goal === goal ? lastTarget : null;
  if (best && was) {
    const a = Math.max(1, was.atk / atk0), h = Math.max(1, was.hp / hp0), cost = Math.log10(a) + Math.log10(h);
    if (Math.abs(cost - best.cost) > 1e-6 && Math.abs(cost - best.cost) < STEP * 1.5) {
      const w = tryAt(a, h);
      if (w.winRate >= goal * 0.5) best = { atk: a, hp: h, winRate: w.winRate, avgFight: w.avgFight, cost, goal };
    }
  }
  if (best) lastTarget = { u: u.id, goal, atk: atk0 * best.atk, hp: hp0 * best.hp };
  if (retryMemos.size > 4) retryMemos.delete(retryMemos.keys().next().value);
  retryMemos.set(key, best);
  retryMemo = { key, value: best };
  return best;
}

// The Artist fight as it stands: your odds now, and the ATK and HP it takes to be worth retrying
// (`retryTarget`, from your best run's stats). A lost try costs seconds and a Redraw costs hours, so
// from `goal` on the advice is to fight and keep the run. Null when there is no Artist left here.
// The stats the Artist target is worked out on: one run's own, never a mix. The game's best-run
// record keeps each stat's best across all runs, so it pairs this run's ATK and HP with another
// run's Haste, Frailty or Leap, and a target from it said 11% a try where you won none. So: this
// run once it is a real run (its other stats are what you would fight with), before that the last
// real run here (a fresh run's stats are all still low), and the record only with neither.
function artistStats(ctx) {
  if (ctx.runMinutes >= REAL_RUN_MIN) return { P: ctx.P, from: 'run', label: 'this run' };
  const last = runShares.last;
  if (last && ctx.universe && last.universe === ctx.universe.id && last.P && num(last.P.attack) > 0) {
    // Only its numbers are kept: a stat it had at 0 is 0, the rest (immunities) come from now.
    const P = Object.fromEntries(Object.entries(ctx.P).filter(([, v]) => typeof v !== 'number'));
    return { P: { ...P, ...last.P }, from: 'last', label: 'your last full run' };
  }
  return { P: planStats(ctx), from: 'best', label: 'your best run' };
}
function artistOdds(ctx) {
  if (ctx.artistOdds !== undefined) return ctx.artistOdds;
  ctx.artistOdds = null;
  const u = ctx.universe;
  if (!u || !u.artistStats || ctx.mv.currentUniverseArtistDefeated) return null;
  const homeLevel = ctx.state.gameMode === 'standard' ? Number(ctx.mv.homeArtistDifficulty) || 0 : 0;
  const sk = { id: `artist:${u.id}`, stats: artistAt(u.artistStats, homeLevel) };
  const goal = artistGoal(ctx);
  const src = artistStats(ctx);
  const PP = src.P;
  const target = retryTarget(ctx, sk, u, PP);
  // A quick look first; the long count only when there is something to count.
  let now = longShot(ctx.P, sk, u, ctx.ta, { budgetMs: 1e9, maxRuns: 200, raw: true });
  if (now.wins && now.winRate < 0.5) now = longShot(ctx.P, sk, u, ctx.ta, { budgetMs: 1e9, maxRuns: 2000, raw: true });
  const enough = now.winRate >= goal * NEAR_GOAL;
  const at = target ? { atk: num(PP.attack) * target.atk, hp: num(PP.maxHp) * target.hp } : null;
  const unlocked = !!ctx.mv.currentUniverseArtistUnlocked;
  const atk = num(ctx.P.attack), hp = num(ctx.P.maxHp);
  // Half way there in ATK and HP, and growing to it within 4 hours: near enough to keep the run.
  let nearHours = null;
  const g = at && atk >= at.atk / 2 && hp >= at.hp / 2 ? statGrowth(ctx) : null;
  if (g) {
    const h = Math.max(at.atk > atk ? (g.atk > 0 ? Math.log10(at.atk / atk) / g.atk : Infinity) : 0, at.hp > hp ? (g.hp > 0 ? Math.log10(at.hp / hp) / g.hp : Infinity) : 0);
    if (h <= 4) nearHours = h;
  }
  ctx.artistOdds = { sk, goal, PP, from: src.from, label: src.label, target, at, now, unlocked, enough, ready: unlocked && enough, nearHours: unlocked ? nearHours : null };
  return ctx.artistOdds;
}
const oddsText = (w) => (w >= 0.995 ? '100%' : w >= 0.1 ? `${Math.round(w * 100)}%` : w >= 0.001 ? `${(w * 100).toFixed(1)}%` : w > 0 ? 'under 0.1%' : '0%');
// How long a win takes on average at `w` a try.
const triesText = (w, sec) => { const n = Math.ceil(1 / w); return w >= 0.9 ? `a fight lasts ~${fmtSecs(sec)}` : `about ${n} tries, ~${fmtSecs(n * sec)} on average`; };

function artistFightItem(ctx) {
  const a = artistOdds(ctx);
  if (!a || !a.ready) return null;
  return { kind: 'do', text: `Fight the Artist now: ${oddsText(a.now.winRate)} a try.`,
    sub: `${a.now.winRate >= 0.9 ? 'A' : 'That is a'}${triesText(a.now.winRate, a.now.avgFight).slice(1)}${ctx.state.autoRetryUnlocked && a.now.winRate < 0.9 ? ', so leave it on Auto Retry' : ''}.${a.now.winRate < 0.5 ? ' Bad luck can take three times that. A lost try costs only time.' : ''} Don't Redraw first: that resets your ATK and HP.` };
}

// Meditation (`openMeditation` in the game) buffs your own stats, picked at random from the stats
// of the sketch you meditate on: 1 of them, 2 with Prime on anything above Scrap, 3 with the
// Framed unlock on a Frame and up. It can never buff ATK, HP, attack speed or damage range
// (`Ke` in the game); some need the Offense or Defense meditation unlock; decay-immune stats are
// out. The buffs last until you meditate again. A gold result is +15%, teal +10% (plus bonuses).
const MED_NEVER = new Set(['maxHp', 'attack', 'attackSpeed', 'minDamage', 'maxDamage', 'immunities', 'vulnerability']);
const MED_DEFENSE = new Set(['opacity', 'absorb', 'blockChance', 'glancingBlow']);
const MED_OFFENSE = new Set(['accuracy', 'critChance', 'woundChance', 'counter']);
function meditatable(ctx, stat) {
  const row = (ctx.data.statTable || []).find((r) => r.key === stat);
  if (!row || MED_NEVER.has(stat)) return false;
  if (MED_DEFENSE.has(stat)) return num(ctx.fund.meditationDefenseUnlocked) > 0;
  if (MED_OFFENSE.has(stat)) return num(ctx.fund.meditationOffenseUnlocked) > 0;
  return !row.decayImmune;
}
function meditationPicks(ctx, rarity) {
  let l = 1;
  if (rarity !== 'scrap' && num(ctx.fund.meditationPrimeUnlocked)) l = 2;
  if (['framed', 'opus', 'masterpiece'].includes(rarity) && num(ctx.fund.meditationFramedUnlocked)) l = 3;
  if ((rarity === 'opus' || rarity === 'masterpiece') && num(ctx.fund.meditationOpusUnlocked)) l = 4;
  if (rarity === 'masterpiece' && num(ctx.fund.meditationMasterpieceUnlocked)) l = 5;
  return l;
}
// Which sketch in this run to meditate on before Artist tries: the one most likely to land the
// stats that raise your odds at the fight target. Memoized with the retry target.
let medMemo = { key: null, value: null };
// What a gold result on each stat is worth at the fight target: every meditatable stat any sketch
// here has, 1,500 fights each, a little per reading. During a run your ATK and HP (and so the target)
// move every few minutes, faster than a full set can be measured; throwing the set away on each move
// meant the pick never showed. So a move keeps the measured gains (stale, re-measured oldest first)
// and only stats never measured hold the pick back.
let medGain = { key: null, base: 0, gain: {}, at: {}, fine: new Set(), rev: 0 };
// P: the stats the retry target was found at; with any other stats the target means nothing
// (your stats now, early in a run, at that ATK multiple can win 0%, and every gain reads 0).
function meditationPick(ctx, sk, u, fightAt, P = ctx.P) {
  if (!ctx.state.preBattleMeditationUnlocked || !fightAt) return null;
  // Measured where a buff visibly moves the odds (1 win in 10 or more), like the sketch scores; at a
  // 2% target every gain is lost in the noise and nothing gets recommended.
  const retry = scoringTarget(ctx, sk, u, P, fightAt);
  const gold = 1 + (15 + num(ctx.fund.meditationGoldZoneBonus)) / 100;
  const P0 = { ...P, attack: (P.attack || 0) * retry.atk, maxHp: (P.maxHp || 0) * retry.hp };
  const opts = { budgetMs: 1e9, maxRuns: 1500, raw: true };
  const gkey = [u.id, retry.atk, retry.hp, Math.round(lg(P.attack) * 20), Math.round(lg(P.maxHp) * 20), gold].join('|');
  const fineOpts = { ...opts, maxRuns: 6000 };
  if (medGain.key !== gkey) {
    // Same universe: keep what was measured (each gain is against its own base), re-measure later.
    const keep = medGain.key && medGain.key.split('|')[0] === String(u.id);
    medGain = { key: gkey, base: longShot(P0, sk, u, ctx.ta, fineOpts).winRate, gain: keep ? medGain.gain : {}, at: keep ? medGain.at : {}, fine: new Set(), rev: medGain.rev + 1 };
  }
  const base = medGain.base;
  // Only sketches you can still open Meditation on: in this run's list, not hidden, not maxed.
  const won = ctx.state.sketchVictories || {};
  const sketches = (ctx.state.availableSketches || [])
    .filter((id) => !ctx.hidden.has(id) && (won[id] || 0) < ctx.maxVictories)
    .map((id) => ctx.info.get(id)).filter(Boolean);
  const stats = [...new Set(sketches.flatMap((x) => Object.keys(x.stats || {})))].filter((k) => meditatable(ctx, k) && (P[k] || 0) > 0);
  const t0 = Date.now();
  const gain = medGain.gain;
  const measure = (k, o) => {
    gain[k] = Math.max(0, longShot({ ...P0, [k]: P0[k] * gold }, sk, u, ctx.ta, o).winRate - base);
    medGain.at[k] = gkey;
    medGain.rev++;
  };
  // First every stat never measured, then the ones measured at an earlier target, then the ones that
  // look useful again with more fights, so their order is not down to luck.
  for (const k of stats) {
    if (k in gain) continue;
    if (Date.now() - t0 > 600) break;
    measure(k, opts);
  }
  const unmeasured = stats.filter((k) => !(k in gain)).length;
  if (!unmeasured) {
    for (const k of stats.filter((s) => medGain.at[s] !== gkey)) {
      if (Date.now() - t0 > 600) break;
      measure(k, opts);
    }
    for (const k of stats.filter((s) => medGain.at[s] === gkey && gain[s] >= 0.01 && !medGain.fine.has(s))) {
      if (Date.now() - t0 > 600) break;
      measure(k, fineOpts);
      medGain.fine.add(k);
    }
  }
  const key = [gkey, sketches.map((x) => x.id).join(','), medGain.rev].join('|');
  if (medMemo.key === key) return medMemo.value;
  let best = null;
  for (const x of sketches) {
    const pool = Object.keys(x.stats || {}).filter((k) => meditatable(ctx, k));
    if (!pool.length) continue;
    const p = Math.min(1, meditationPicks(ctx, x.rarity) / pool.length);
    const ev = pool.reduce((acc, k) => acc + (gain[k] || 0) * p, 0);
    if (!best || ev > best.ev) best = { id: x.id, name: x.name, pool, p, ev };
  }
  const top = Object.entries(gain).sort((a, b) => b[1] - a[1]).filter(([, g]) => g > 0.002);
  const value = best && best.ev > 0.002 ? { ...best, base, gain, top, gold, unmeasured } : (top.length || unmeasured ? { base, gain, top, gold, unmeasured } : null);
  medMemo = { key, value };
  return value;
}

// Heavy (many simulations), so worked out at most every 3 minutes per universe and Redraw.
let planMemo = { key: null, at: 0, value: null };
function universeNeeds(ctx) {
  const u = ctx.universe;
  const key = `${u.id}|${ctx.redrawCount}|${(ctx.state.availableSketches || []).length}`;
  if (planMemo.key === key && ctx.now - planMemo.at < 180000) return planMemo.value;
  const homeLevel = ctx.state.gameMode === 'standard' ? Number(ctx.mv.homeArtistDifficulty) || 0 : 0;
  const quick = { runs: 30 };
  // Sketches still paying the tool currency, with what one victory pays and what beating them takes.
  const tool = artistTool(ctx);
  const payers = [];
  if (tool) {
    for (const id of ctx.state.availableSketches || []) {
      const s = ctx.info.get(id);
      if (!s) continue;
      const wins = (ctx.state.sketchRunVictories || {})[id] || 0;
      const perLog = rewardLog(ctx, s, tool.cur);
      if (perLog === -Infinity || wins >= ctx.maxVictories) continue;
      const f = ctx.fights.find((x) => x.id === id);
      const est = f || estimateFight(ctx.P, s, u, ctx.ta);
      const row = { id, name: s.name, perLog, wins, winRate: est.winRate, ttk: est.ttk, hidden: ctx.hidden.has(id) };
      if (est.winRate < 0.9) row.need = statsNeeded(ctx.P, (P) => simulate(P, s, u, ctx.ta, quick).winRate);
      row.sketch = s;
      payers.push(row);
    }
    payers.sort((a, b) => b.perLog - a.perLog);
    // The best payer you can't beat yet may still fall to luck (Mega Pan to Hot Potato).
    const top = payers.find((p) => p.winRate < 0.05);
    if (top) top.long = longShot(ctx.P, top.sketch, u, ctx.ta, { budgetMs: 800, maxRuns: 20000 });
  }
  const value = { tool, payers, homeLevel };
  planMemo = { key, at: ctx.now, value };
  return value;
}

const mx = (x) => (x < 10 ? Number(x.toFixed(1)) : Math.round(x));
const multText = (n) => (n.atk > 1 ? `ATK ×${mx(n.atk)}` : '') + (n.atk > 1 && n.hp > 1 ? ' and ' : '') + (n.hp > 1 ? `HP ×${mx(n.hp)}` : '');

// The Artist target as multiples of your stats now.
function toArtist(ctx, a) {
  const atk = Math.max(1, a.at.atk / Math.max(1, num(ctx.P.attack))), hp = Math.max(1, a.at.hp / Math.max(1, num(ctx.P.maxHp)));
  return { atk, hp, cost: Math.log10(atk) + Math.log10(hp) };
}

function universePlan(ctx) {
  const u = ctx.universe;
  if (!u) return [];
  if (ctx.mv.currentUniverseArtistDefeated) return [{ kind: 'ok', text: `You have beaten the Artist in ${universeLabel(u)}.`, sub: 'See Multiverse below for where to go next.' }];
  if (!u.artistTool && !u.artistStats) return [];
  const need = universeNeeds(ctx);
  const items = [];
  const growth = statGrowth(ctx);
  const hoursFor = (n) => {
    if (!growth || !n) return null;
    const ha = n.atk > 1 ? (growth.atk > 0 ? Math.log10(n.atk) / growth.atk : Infinity) : 0;
    const hh = n.hp > 1 ? (growth.hp > 0 ? Math.log10(n.hp) / growth.hp : Infinity) : 0;
    return Math.max(ha, hh);
  };
  const etaText = (n) => {
    const h = hoursFor(n);
    if (h === null) return 'growth rate not measured yet (needs 10 minutes of readings)';
    if (h === Infinity) return 'your ATK/HP are not growing in this Redraw right now';
    return `about ${fmtSecs(h * 3600)} at this Redraw's growth (ATK ×${Math.pow(10, growth.atk).toFixed(2)}/h, HP ×${Math.pow(10, growth.hp).toFixed(2)}/h)`;
  };
  const t = need.tool;
  const unlocked = !!ctx.mv.currentUniverseArtistUnlocked;
  items.push({ kind: 'note', text: `Clear ${universeLabel(u)}: ${unlocked ? 'the Artist is unlocked, beat it' : `buy the Artist tool${t ? ` (${fmtLog(t.costLog)} ${t.cur})` : ''}, then beat the Artist`}.`,
    sub: 'Worked out from the game\'s fight and reward rules with your current stats. Steps in order:' });

  // Step 1: the tool.
  let step = 1;
  if (!unlocked && t) {
    const gapLog = t.haveLog >= t.costLog ? -Infinity : t.costLog + Math.log10(1 - Math.pow(10, t.haveLog - t.costLog));
    if (gapLog === -Infinity) {
      items.push({ kind: 'do', text: `${step++}. Buy the Artist tool now (${fmtLog(t.haveLog)} of ${fmtLog(t.costLog)} ${t.cur}).`, sub: 'The unlock stays through Redraws.' });
    } else {
      // With the best brush you own for this currency's rewards on (rewardLog counts the equipped one).
      const key = `reward:${t.cur}`;
      const bb = bestBrushFor(usableBrushes(ctx), key);
      const onNow = Number(ctx.equippedEffects[key]) || 1;
      const brushAdj = bb && bb.value > onNow ? Math.log10(bb.value / onNow) : 0;
      const per = (p) => p.perLog + brushAdj;
      // What each source pays in all, up to Max Victories (decay included).
      const d = Number(ctx.fund.rewardDecay) || 1;
      const restLog = (p) => per(p) + Math.log10(Math.max(1e-12, decaySum(ctx.maxVictories, d) - decaySum(p.wins, d)));
      const sumLog = (list) => list.reduce((acc, p) => addLog(acc, restLog(p)), -Infinity);
      const ready = need.payers.filter((p) => p.winRate >= 0.9).sort((a, b) => restLog(b) - restLog(a));
      const later = need.payers.filter((p) => p.winRate < 0.9).sort((a, b) => restLog(b) - restLog(a));
      const readyLog = sumLog(ready), allLog = sumLog(need.payers);
      const vics = (p) => victoriesFor(ctx, per(p), gapLog, p.wins);
      let verdict;
      if (readyLog >= gapLog) {
        const p = ready.find((x) => vics(x) !== Infinity) || ready[0];
        verdict = vics(p) !== Infinity ? `Farm ${p.name}: ~${vics(p)} victories cover it.` : `Farm ${ready.slice(0, 3).map((x) => x.name).join(', ')}: together they cover it.`;
      } else if (allLog >= gapLog) {
        const p = later.find((x) => vics(x) !== Infinity);
        verdict = p ? `What you can beat now pays ~${fmtLog(readyLog)}; beat ${p.name} and ~${vics(p)} of its victories cover it.` : `What you can beat now pays ~${fmtLog(readyLog)}; with the sketches you cannot beat yet it is ~${fmtLog(allLog)}, enough.`;
      } else {
        verdict = `Every ${t.cur} sketch here together pays ~${fmtLog(allLog)}, short of ${fmtLog(gapLog)}: each victory has to pay more, or the rest must come from outside battles.`;
      }
      // A lucky win on a big payer can beat waiting for stats.
      const lucky = later.find((p) => p.long && p.long.wins && vics(p) !== Infinity);
      if (lucky) {
        const luckH = lucky.long.avgFight / lucky.long.winRate / 3600 * vics(lucky);
        const statH = hoursFor(lucky.need);
        if (statH === null || luckH < statH) {
          verdict += ` Fastest now: leave ${lucky.name} on auto-retry${ctx.state.autoRetryUnlocked ? '' : ' (buy the Auto Retry tool)'}. About 1 fight in ${Math.round(1 / lucky.long.winRate).toLocaleString('en-US')} is a win, ~${fmtSecs(luckH * 3600)} for the ${vics(lucky) === 1 ? 'one win' : `${vics(lucky)} wins`} that cover${vics(lucky) === 1 ? 's' : ''} it${statH !== null && Number.isFinite(statH) ? `, against ~${fmtSecs(statH * 3600)} to outgrow it` : ''}; your stats keep growing meanwhile, which raises the odds.`;
        }
      }
      const brushLine = brushAdj > 0 ? ` These amounts assume you equip your best ${t.cur} reward brush (×${fmt(bb.value)}${onNow > 1 ? `; ×${fmt(onNow)} is on now` : '; none is on now'}): do that before farming.` : '';
      items.push({ kind: 'do', text: `${step++}. Get ${fmtLog(gapLog)} more ${t.cur} for the Artist tool (have ${fmtLog(t.haveLog)} of ${fmtLog(t.costLog)}).`,
        sub: `${verdict}${brushLine} Spend no ${t.cur} until you buy it; the unlock survives a Redraw, the currency does not.` });
      for (const p of ready.slice(0, 2)) {
        items.push({ kind: 'farm', text: `${p.name}${p.hidden ? ' (hidden: unhide it)' : ''}: wins ${Math.round(p.winRate * 100)}%`,
          sub: `~${fmtLog(per(p))} ${t.cur} a victory, ~${fmtLog(restLog(p))} to Max Victories (${p.wins}/${ctx.maxVictories} now).` });
      }
      for (const p of later.slice(0, 2)) {
        items.push({ kind: 'locked', text: `${p.name}: pays ~${fmtLog(per(p))} ${t.cur} a victory, you win ${Math.round(p.winRate * 100)}%`,
          sub: `~${fmtLog(restLog(p))} to Max Victories. ${p.need ? `Needs ${multText(p.need)} to win 90%: ${etaText(p.need)}.` : 'Even ATK ×10000 is not enough: it needs a specific counter.'}${p.long && p.long.wins ? ` ${longShotText(ctx, p.long)}.` : ''}` });
      }
      // The reward exponent skill: +0.01 a level raises every victory's pay by 10^(0.01 × base).
      const best = [...need.payers].sort((a, b) => restLog(b) - restLog(a))[0];
      const resSkill = (ctx.data.skills || []).find((k) => k.name === `${t.cur} Resonance`);
      const rs = resSkill && skillState(ctx, resSkill.id);
      if (best && rs && !rs.maxed && !rs.locked && restLog(best) < gapLog) {
        const sk = ctx.info.get(best.id);
        const r = (sk.rewards || []).find((x) => x.currency === t.cur);
        const k = curKey(t.cur);
        const baseLog = Math.log10(r.amount) + Math.log10(Math.max(1, 1 + num(ctx.fund[`${k}RewardMultiplier`]) / 100)) + Math.log10(Math.max(1, Number(ctx.fund.featMedalMultiplier) || 1));
        const step1 = 0.01 * baseLog;
        const n = Math.ceil((gapLog - restLog(best)) / step1);
        const left = resSkill.maxLevel > 0 ? resSkill.maxLevel - rs.level : Infinity;
        if (step1 > 0 && n <= left) {
          const m = resSkill.costMultLog10;
          const costLog = rs.costLog + (n - 1) * m + (m > 0 ? Math.log10((1 - Math.pow(10, -m * n)) / (1 - Math.pow(10, -m))) : Math.log10(n));
          items.push({ kind: 'tip', text: `${resSkill.name} (lv ${rs.level}/${resSkill.maxLevel}): ×${Math.pow(10, step1).toFixed(2)} a level on ${best.name}'s ${t.cur}`,
            sub: `${n} more level${n === 1 ? '' : 's'} (~${fmtLog(costLog)} QE; you have ${fmtLog(ctx.quintessenceLog)}${costLog > ctx.quintessenceLog ? ', not affordable yet' : ''}) let ${best.name} alone pay for the tool.` });
        }
      }
      const gen = (ctx.data.tools || []).find((x) => x.type === 'GENERATOR' && x.unlockKey === `${curKey(t.cur)}GeneratorUnlocked`);
      if (gen && !ctx.state[gen.unlockKey] && readyLog < gapLog) {
        const have = lg((ctx.state.currencies || {})[gen.currency]);
        items.push({ kind: 'tip', text: `${t.cur} generator tool: ${fmtLog(gen.costLog10)} ${gen.currency} (you have ${fmtLog(have)})`,
          sub: `Makes 0.01%/s of the ${t.cur} you have won in battle this Redraw.` });
      }
    }
  }
  // Step 2: the Artist fight.
  const a = artistOdds(ctx);
  const best = a && a.at ? `ATK ${fmt(a.at.atk)} and HP ${fmt(a.at.hp)}` : null;
  if (a) {
    const why = blockers(ctx, { id: '__artist', stats: a.sk.stats }, a.sk.stats);
    if (a.now.winRate >= 0.9) {
      items.push({ kind: 'ok', text: `${step++}. The Artist: you would win ${oddsText(a.now.winRate)} now${need.homeLevel ? ` (difficulty ${need.homeLevel})` : ''}.`, sub: `Fight lasts ~${fmtSecs(a.now.avgFight)}.` });
    } else {
      const beats = why.length ? ` What beats you: ${why.slice(0, 3).join('; ')}.` : '';
      if (a.enough) {
        items.push({ kind: a.unlocked ? 'do' : 'ok', text: `${step++}. The Artist: ${oddsText(a.now.winRate)} a try now, which is enough.${a.unlocked ? ' Fight it.' : ''}`,
          sub: `That is ${triesText(a.now.winRate, a.now.avgFight)}${ctx.state.autoRetryUnlocked ? ' with Auto Retry' : ''}. A lost try costs only time.${beats}` });
      } else {
        items.push({ kind: 'locked', text: `${step++}. The Artist: ${oddsText(a.now.winRate)} a try now; ${best ? `fight it from ${best}` : 'even ATK ×30 and HP ×10 of your best run is not enough'}.`,
          sub: `${best ? `That wins about ${oddsText(a.target.winRate)} a try, enough${ctx.state.autoRetryUnlocked ? ' on Auto Retry' : ''}: ${triesText(a.target.winRate, a.target.avgFight)}. ${a.from === 'run' ? `You have ATK ${fmt(ctx.P.attack)} and HP ${fmt(ctx.P.maxHp)} now, so it takes ${multText(a.target)} of that, with this run's other stats as they are` : `You have ATK ${fmt(ctx.P.attack)} and HP ${fmt(ctx.P.maxHp)} now; ${a.label} here had ${fmt(a.PP.attack)} and ${fmt(a.PP.maxHp)}${a.target.atk > 1 || a.target.hp > 1 ? `, so it takes ${multText(a.target)} of that` : ''}`}.` : 'It needs a specific counter.'}${beats}` });
      }
      const md = a.target ? meditationPick(ctx, a.sk, u, a.target, a.PP) : null;
      if (md && (md.top.length || md.unmeasured)) {
        const pct = (x) => `${(x * 100).toFixed(1)}%`;
        const statList = md.top.slice(0, 3).map(([k, g]) => `${camelWords(k)} (${pct(md.base)} → ${pct(md.base + g)})`).join(', ');
        // The pick's own stats, best first, with what a gold result on each adds to a try.
        const pool = (md.pool || []).slice().sort((x, y) => (md.gain[y] ?? -1) - (md.gain[x] ?? -1));
        const worth = (k) => (md.gain[k] === undefined ? 'not tested yet' : md.gain[k] > 0.002 ? `+${(md.gain[k] * 100).toFixed(1)} pts` : 'next to nothing');
        const ranked = pool.length > 2 ? `gives, best first: ${pool.map((k, i) => `${i + 1}. ${camelWords(k)} (${worth(k)})`).join(', ')}` : `has ${pool.map((k) => `${camelWords(k)} (${worth(k)})`).join(', ')}`;
        // Shown in "Every run" (a to-do there), not here.
        ctx.meditationItem = { md, kind: 'tip', text: md.name ? `Meditate on ${md.name}` : 'Meditate for the stats below', measuring: md.unmeasured,
          sub: `Meditation can't raise ATK or HP; it buffs stats picked at random from the sketch you meditate on, and they last until you meditate again. At the target, a gold result on these helps most: ${statList}${md.unmeasured ? ` (still testing ${md.unmeasured} more stats)` : ''}.${md.name ? ` ${md.name} ${ranked}${md.p >= 1 ? ', and you get all of them' : `; each has a ${Math.round(md.p * 100)}% chance to be picked`}.` : ' No sketch in this run offers them.'}` };
      }
      const sw = statWorth(ctx);
      if (sw && sw.done.length >= 6) {
        const good = sw.done.filter(([, g]) => g >= 0.05).slice(0, 8);
        const none = sw.done.filter(([, g]) => g < 0.02).map(([k]) => statWord(k));
        items.push({ kind: 'note', text: `What helps against this Artist: ${good.slice(0, 4).map(([k]) => statWord(k)).join(', ') || 'ATK and HP'}`,
          sub: `Each +10 points of a chance stat, at your best run's stats with ATK ×${sw.retry.atk}${sw.retry.hp > 1 ? ` and HP ×${sw.retry.hp}` : ''} (${Math.round(sw.base * 100)}% a try): ${good.map(([k, g]) => `${statWord(k)} +${Math.round(g * 100)}`).join(', ')}.${none.length ? ` Next to nothing: ${none.slice(0, 16).join(', ')}.${['Plague', 'Burn', 'Bleed', 'Freeze'].some((w) => none.includes(w)) ? ' Plague, Burn and Bleed do flat damage, tiny next to the Artist\'s HP; Freeze only cuts Regen (and does flat damage against none), and the Artist has no Regen.' : ''}` : ''} Every reward is scored with these rules already; this is the summary.${sw.left ? ` Still testing ${sw.left} stats.` : ''}` });
      }
    }
  }
  // The bottleneck: the hardest stat target in the chain.
  const targets = [...need.payers.filter((p) => p.need).slice(0, 1).map((p) => ({ what: p.name, n: p.need })), ...(a && a.at && !a.enough ? [{ what: 'the Artist', at: best, n: toArtist(ctx, a) }] : [])];
  if (targets.length) {
    const hard = targets.sort((x, y) => y.n.cost - x.n.cost)[0];
    items.push({ kind: 'focus', text: `Bottleneck: ${hard.at || multText(hard.n)} (for ${hard.what}).`,
      sub: `Everything else follows from that. Grow ATK and HP: Shop upgrades during the run, sketches that give ATK or HP, new Glossary entries, and the Skills in Plan › Grow. ${etaText(hard.n).replace(/^./, (c) => c.toUpperCase())}.` });
  }
  return items;
}

// Win chance against one sketch from a save, without the rest of the analysis (for the fight
// log, which asks after every save write), as the fight really starts: an erased sketch at its
// lower HP, and under Auto Challenge with the HP and debuffs left from the last win.
// `perWin` is how many victories one win adds: 1, plus overkill, plus Victory Lap's 1 + extra.
// Returns { winRate, perWin, unknown } or null.
function predictWin(state, data, id) {
  const s = (data.sketchInfo || []).find((x) => x.id === id);
  if (!s) return null;
  setStatDefs(data.statTable);
  const universe = (data.universes || []).find((u) => u.id === (state.multiverse || {}).currentUniverseId) || null;
  const fund = state.fundamentals || {};
  const f = asFought(state, s);
  const left = Math.max(0, (Number(fund.maxVictories) || 10) - (Number((state.sketchVictories || {})[id]) || 0));
  const r = series(combatPlayer(state), f.erasedDiv ? erasedView(f) : f, universe, Number(fund.timeAcceleration) || 1, {
    erased: !!f.erasedDiv,
    chained: !!(state.autoChallengeUnlocked && state.autoChallengeActive),
    overkill: Number(fund.overkillMultiplier) || 0,
    room: left + 1,
  });
  const lap = state.victoryLapActive ? 1 + (Number(fund.extraVictoriesPerWin) || 0) : 0;
  return { winRate: r.winRate, perWin: Math.max(1, Math.min(1 + r.extra + lap, left || 1)), unknown: r.unknown };
}

// Real fight results next to the predicted odds (the fight log in main.js / fights.js).
function predictionCheck(ctx) {
  const entries = ctx.fightLog || [];
  const uid = ctx.universe ? ctx.universe.id : null;
  const sum = summarizeFights(entries, uid);
  if (!sum.fights) {
    return [{ kind: 'note', text: 'Recording your fights. Each result is put next to the odds the helper gave before the fight.',
      sub: 'Leave the helper running while you play; results show here after a few fights.' }];
  }
  const name = (id) => (ctx.info.get(id) || {}).name || pretty(id);
  const pct = (x) => `${Math.round(x * 100)}%`;
  const items = [];
  const gap = (sum.actualWins - sum.expectedWins) / sum.fights;
  items.push({ kind: Math.abs(gap) <= 0.05 ? 'ok' : 'warn',
    text: `${sum.fights} fights checked here: ${Math.round(sum.actualWins)} won, ${Math.round(sum.expectedWins)} predicted`,
    sub: Math.abs(gap) <= 0.05 ? 'The odds have matched your real fights.' : `Overall the odds were ${gap < 0 ? 'too hopeful' : 'too gloomy'} by ${pct(Math.abs(gap))} a fight. The sketches below are the ones off.` });
  for (const r of sum.rows.filter((x) => x.off).slice(0, 8)) {
    items.push({ kind: 'warn', text: `${name(r.id)}: said ${pct(r.predicted)}, you won ${r.wins} of ${r.fights}`,
      sub: `The simulator is missing something in this fight${r.unknown.length ? ` (it does not know ${r.unknown.map(camelWords).join(', ')})` : ''}. Tell Claude the sketch name.` });
  }
  const good = sum.rows.filter((x) => !x.off && x.fights >= 3 && x.predicted !== null);
  if (good.length) items.push({ kind: 'note', text: `Matching: ${good.slice(0, 10).map((r) => `${name(r.id)} (${pct(r.predicted)} said, ${r.wins}/${r.fights} won)`).join(', ')}${good.length > 10 ? `, +${good.length - 10} more` : ''}.` });
  items.push({ kind: 'note', text: 'These odds count erased sketches and the HP and debuffs Auto Challenge carries over from the last win, so they can be lower than the fresh-start odds in the Fight plan. Wins are worked out from the victory counter, less Victory Lap and the usual Overkill.' });
  return items;
}

// Win chance (0–1) against each of `ids`, hidden sketches included, for the Redraw tab.
function winChances(state, data, ids) {
  const ctx = buildContext(state, data, Date.now(), []);
  const known = new Map(ctx.fights.map((f) => [f.id, f.winRate]));
  const out = {};
  for (const id of ids) {
    if (known.has(id)) out[id] = known.get(id);
    else if (ctx.info.has(id)) out[id] = estimateFight(ctx.P, ctx.info.get(id), ctx.universe, ctx.ta).winRate;
  }
  return out;
}

// The softcap tier to Redraw at while playing actively. Same rule as qeGrowth: Redraw once this
// run adds to lifetime QE (the next softcap base) more slowly than its own average. It projects
// forward from how fast pending QE multiplied over the last ~10 minutes (before the softcap
// divisor), as a power of run time: QE made so far ∝ t^k, so its doubling time grows in step
// with the run, as runs do. (It held the rate flat, and said "about 2 days" for what was 40
// minutes away while pending doubled every 5.) Each tier divides QE gain by 2n, and every 10th
// by 10d·n.
function activeSoftcapTarget(ctx) {
  const c = (ctx.universe && ctx.universe.constraints) || {};
  if (c.quintessenceRedrawMinutesDivisor) return null; // timed by run minutes instead
  const base = ctx.redrawCount === 0 ? ctx.softcapBaseLog : ctx.lifetimeLog;
  if (!(base > -Infinity) || !(ctx.pendingLog > -Infinity) || !(ctx.runMinutes > 1)) return null;
  const run = (ctx.history || []).filter((h) => h.redrawCount === ctx.redrawCount && h.pendingLog > -Infinity).sort((a, b) => a.t - b.t);
  // A Temporal Skip adds QE at once, which is not a pace: count from the last one used.
  let since = 0;
  for (let i = 1; i < run.length; i++) if (num(run[i].skips) < num(run[i - 1].skips) - 0.5) since = i;
  const pts = run.slice(since).filter((h) => ctx.now - h.t >= 300000).sort((a, b) => b.t - a.t);
  const from = pts.find((h) => ctx.now - h.t >= 600000) || pts[pts.length - 1];
  if (!from) return null;
  const n = ctx.softcapN;
  const red = Number(ctx.eff.softcapMilestonePenaltyReduction) || 0;
  const rel = (x) => Math.pow(10, Math.max(-300, Math.min(300, x - base)));
  // Raw rate (before the softcap divisor) in lifetime units per minute, from the gain in that
  // window. The window may cross a tier, so divide the gain out piece by piece.
  const tierOf = (P) => (P < 1 ? 0 : Math.floor(Math.log2(P) + 1e-12) + 1);
  const divOf = (k) => Math.pow(10, softcapDivisorLog(k, n, red));
  const P0 = rel(from.pendingLog), P1 = rel(ctx.pendingLog);
  if (!(P1 > P0)) return { flat: true, tierNow: softcapTier(ctx.pendingLog, base) };
  // Minutes of raw rate 1 needed to take pending from a to b, tier by tier.
  const work = (a, b) => {
    let w = 0;
    for (let P = a; P < b;) {
      const k = tierOf(P);
      const end = Math.min(b, k === 0 ? 1 : Math.pow(2, k));
      w += (end - P) * divOf(k);
      P = end;
    }
    return w;
  };
  // Raw QE made this run (pending with the divisors taken out), then and now, and the power k
  // that joins them: W(t) = W1·(t/t1)^k, its rate k·W/t.
  const t1 = ctx.runMinutes, t0 = t1 - (ctx.now - from.t) / 60000;
  const W0 = work(0, P0), W1 = work(0, P1);
  const k = t0 > 0 && W0 > 0 ? Math.log(W1 / W0) / Math.log(t1 / t0) : 1;
  const tAt = (W) => t1 * Math.pow(W / W1, 1 / Math.max(k, 1e-6));
  const rateAt = (t) => k * W1 * Math.pow(t / t1, k) / t;
  const r = rateAt(t1);
  // Walk forward in small steps of pending QE until the run's marginal growth of ln(lifetime)
  // falls below its average so far.
  let P = P1, t = t1, W = W1, waited = 0;
  const avg = () => Math.log(1 + P) / t;
  const marginal = () => rateAt(t) / divOf(tierOf(P)) / (1 + P);
  const startTier = tierOf(P);
  if (marginal() < avg()) return { now: true, tierNow: startTier, rate: r };
  for (let guard = 0; guard < 20000; guard++) {
    const kk = tierOf(P);
    const top = kk === 0 ? 1 : Math.pow(2, kk);
    const step = Math.max((top - (kk === 0 ? 0 : top / 2)) / 50, 1e-9);
    W += Math.min(step, top - P + 1e-12) * divOf(kk);
    P = Math.min(P + step, top + 1e-12);
    t = tAt(W); waited = t - t1;
    if (marginal() < avg() || waited > 7 * 24 * 60) break;
  }
  const tier = tierOf(P);
  const pendingLog = base + Math.log10(P);
  // The next ATK skill level (what the Artist needs) and the tier whose pending QE pays for it.
  let buys = null;
  const want = ['Bold Strokes', 'Bolder Strokes'].map((nm) => (ctx.data.skills || []).find((x) => x.name === nm)).filter(Boolean).map((x) => x.id);
  const after = addLog(ctx.quintessenceLog, pendingLog);
  for (const id of want) {
    const st = skillState(ctx, id);
    if (!st || st.maxed || st.locked || st.costLog <= ctx.quintessenceLog) continue;
    const needLog = st.costLog + Math.log10(1 - Math.pow(10, Math.min(-1e-9, ctx.quintessenceLog - st.costLog)));
    const needTier = softcapTier(needLog, base) || 0;
    if (!buys || st.costLog < buys.costLog) {
      buys = { name: st.skill.name, level: st.level + 1, costLog: st.costLog, needTier, inReach: after >= st.costLog,
        minutes: rel(needLog) > P1 ? tAt(W1 + work(P1, rel(needLog))) - t1 : 0 };
    }
  }
  return { tier: Math.max(1, tier), tierNow: startTier, pendingLog, minutes: waited, capped: waited > 7 * 24 * 60, rate: r, buys };
}

// ---------- Beat tab ----------
// Everything for clearing the current universe in one place: the goal (universePlan), what to set
// up every run (guarantees, Reward Boosters, Shop, brushes; the kill plan and the Redraw
// softcap come from killplan.js), and what grows between runs (QE skills only).

const BEAT_W = { attack: 1, maxHp: 0.6 }; // ATK matters most against the Artists; HP keeps you up
const GLOSS_VALUE = { scrap: 0.01, rough: 0.03, framed: 0.1, opus: 0.33, masterpiece: 1 }; // `Mh`
const WORTH_TRY = 0.05; // win chance from which a sketch counts: losing some in a row is fine for better rewards. One you can guarantee always counts (you have beaten it)
// Always beatable with patience, whatever the win rate says: it wins a few % of fights at any
// stats. Counted as a sure win for picks, so its early Spray counts in full.
const SURE_IN_TIME = new Set(['poison_dart_frog']);
const LATE_SHARE = 0.5; // worth counted for a guarantee you can only beat at the end of a run (not at half your best run's ATK and HP)
const SWAP_GAIN = 0.05; // Artist win-rate points a new guarantee must add over the one it replaces (less is noise)
const BEATABLE = 0.6; // late-run win chance treated as reliable in a run built for it

// Rarities this universe can roll (scrap always).
function rollable(ctx, rarity) {
  if (rarity === 'scrap') return true;
  const dis = ((ctx.universe && ctx.universe.constraints) || {}).disabledRarities || [];
  if (dis.includes(rarity)) return false;
  return (Number((ctx.state.rarityChances || {})[rarity]) || 0) > 0;
}

// Every sketch this universe can roll that gives ATK or HP, is new to your Glossary, or pays for
// the Artist tool, with your win chance and its worth for a run. Memoized per stat level.
let beatMemo = { key: null, value: null };
let valueMemo = { key: null, value: null };
let valueDone = null; // the last fully measured set, used while a new one is measured
// Kept on disk by main.js, so a restart uses the last set at once instead of the stat-share guess.
const CACHE_VERSION = 5; // 1 could hold a flat set (all scores ~0); 2 was measured without the stats' base values; 3 far past the odds you fight at; 4 against an Artist you always beat
function getArtistCache() { return valueDone ? { version: CACHE_VERSION, universe: valueDone.universe, value: valueDone.value } : null; }
function setArtistCache(c) {
  if (c && c.version === CACHE_VERSION && c.universe && c.value && c.value.pts) {
    valueDone = { universe: c.universe, value: { ...c.value, worth: null } };
    // The same set carries on after a restart: only sketches it lacks are measured.
    valueMemo = { key: c.value.key, value: valueDone.value };
  }
}
const FALLBACK_W = { attack: 1, maxHp: 0.6, armor: 0.3 }; // used when there is no fight to measure against (Min and Max Damage count as the ATK they are worth)
const FALLBACK_SWAP_GAIN = 0.05; // SWAP_GAIN for the fallback (share of ATK): wide, as it gives most stats no credit at all
const MEASURE_MS = 1000; // simulation time per reading (all sections together); the rest waits for the next one

// What each sketch is worth for clearing the universe: how much its whole run of rewards raises
// your chance against the Artist at the fight target (ATK ×n, HP ×m of your best run here). Each
// sketch is simulated on its own (1,000 fights), because the gains are far from linear: the first
// ATK counts for much more than a big single step suggests. Glossary multiplies only ATK and HP;
// other stats keep their own scale (Shop upgrades, caps). Measured a little per reading and kept
// until your best run moves.
// Once the Artist is a sure win he can't tell sketches apart (every score was 0, and the picks fell
// back to ATK, HP and Armor), so they are scored against the nearest fights you don't win reliably:
// ones that are close now, then ones that will be once your ATK and HP grow (`m` times). Several,
// because one fight can turn on a single stat (Counter against Showpen, Curse against Edgar).
const SURE_WIN = 0.9;
const HARD_FIGHTS = 5;
const HARD_BAND = [0.15, 0.85]; // odds that still move visibly both ways
const HARD_REACH = [1.3, 1.7, 2.2, 3, 4, 6]; // ATK and HP multiples tried for a fight you lose now
const SLOW_FIGHT = 60; // seconds: longer ones take minutes to simulate for every sketch
const HARD_RUNS = 2500; // fights per score, shared by weight
const HARD_SWAP_GAIN = 0.03; // SWAP_GAIN for these scores (more fights each, so less noise)
const grown = (P, m) => ({ ...P, attack: num(P.attack) * m, maxHp: num(P.maxHp) * m });
// The ATK and HP multiple at which this fight is about even, or null when it is out of reach, too
// slow, or already safe.
function hardFight(ctx, P, id) {
  const x = ctx.info.get(id);
  const sk = { id, name: x.name, stats: x.stats };
  const at = (m) => longShot(grown(P, m), sk, ctx.universe, ctx.ta, { budgetMs: 1e9, maxRuns: 60 });
  const now = at(1);
  if (now.winRate > HARD_BAND[1]) return null;
  if (now.winRate >= HARD_BAND[0]) return now.avgFight <= SLOW_FIGHT ? { sk, m: 1 } : null;
  let lo = 1, hi = 0;
  for (const m of HARD_REACH) {
    const q = at(m);
    if (q.winRate >= 0.5) { if (q.avgFight > SLOW_FIGHT) return null; hi = m; break; }
    lo = m;
  }
  if (!hi) return null;
  for (let i = 0; i < 4; i++) { const mid = Math.sqrt(lo * hi); if (at(mid).winRate >= 0.5) hi = mid; else lo = mid; }
  return at(hi).winRate <= HARD_BAND[1] ? { sk, m: hi } : null;
}
// An Artist out of reach of any plan (`retryTarget` finds nothing: early in a universe he can need
// ATK and HP ×100) still tells sketches apart where the fight gets close, so he is scored at the
// ATK and HP multiple where it is about even. Counts as much as the nearest hard fights together.
const FAR_REACH = 1e4;
const FAR_RUNS = 2; // fights per score, times HARD_RUNS: with the Artist far off the scores sit close together
const FAR_SWAP_GAIN = 0.05; // SWAP_GAIN for these scores: gaps of 2 points showed up as 3+ by chance
const FAR_FIGHT = 120; // seconds: as SLOW_FIGHT, but there is only one of him
function farArtist(ctx, P, sk) {
  const at = (m, runs = 100) => longShot(grown(P, m), sk, ctx.universe, ctx.ta, { budgetMs: 1e9, maxRuns: runs, raw: true });
  let lo = 1, hi = 0;
  for (let m = 2; m <= FAR_REACH; m *= 2) { if (at(m).winRate >= 0.5) { hi = m; break; } lo = m; }
  if (!hi) return null;
  for (let i = 0; i < 5; i++) { const mid = Math.sqrt(lo * hi); if (at(mid).winRate >= 0.5) hi = mid; else lo = mid; }
  const r = at(hi, 400);
  return r.winRate >= HARD_BAND[0] && r.winRate <= HARD_BAND[1] && r.avgFight <= FAR_FIGHT ? { sk: { ...sk, name: 'the Artist' }, m: hi, artist: true } : null;
}
// Your win chance in what a set is measured against: the Artist, or its hard fights with nearer
// ones counting more (1 / m). (Artist stats already include the universe's multipliers; a sketch's
// don't.) `more` multiplies the fights simulated.
function measuredOdds(ctx, v, P, more = 1) {
  if (!v.fights) return longShot(P, v.sk, ctx.universe, ctx.ta, { budgetMs: 1e9, maxRuns: 1000, raw: true }).winRate;
  const near = v.fights.reduce((t, f) => t + (f.artist ? 0 : 1 / f.m), 0) || 1;
  const runs = HARD_RUNS * more * (v.far ? FAR_RUNS : 1);
  const all = v.fights.some((f) => f.artist) && v.fights.length > 1 ? near * 2 : near;
  return v.fights.reduce((t, f) => {
    const w = (f.artist ? near : 1 / f.m) / all;
    return t + w * longShot(grown(P, f.m), f.sk, ctx.universe, ctx.ta, { budgetMs: 1e9, maxRuns: Math.max(100, Math.round(runs * w)), raw: Boolean(f.artist) }).winRate;
  }, 0);
}

// The scoring stats of a set with a full run of these sketches' rewards on top.
function withRewards(v, list, effOf) {
  const P = { ...v.P0 };
  const share = { attack: 0, maxHp: 0 };
  for (const g of list.flatMap((r) => r.gains)) {
    const add = g.amount * effOf(g.stat);
    if (g.stat in share) {
      // ATK and HP: share of the run's battle value, since Glossary and the Shop multiply them
      // far more late in a run than now.
      const sc = v.scale[g.stat] || Math.max(1, Math.abs(add));
      if (P[g.stat]) share[g.stat] += add / sc; else P[g.stat] = add;
    } else P[g.stat] = (P[g.stat] || 0) + add * (v.mult[g.stat] || 1);
  }
  for (const k of Object.keys(share)) P[k] *= 1 + share[k];
  if (P.attackSpeed) P.attackSpeed = Math.max(100, P.attackSpeed);
  return P;
}
// Full run of wins, in first-win rewards: decay-immune stats (attack speed, dodge, crit chance…)
// decay at rate 1 per win instead of your Reward Decay, and skip the universe's stat-reward
// multiplier (`isDecayImmune` in the game).
function rewardSum(ctx, eff) {
  const T = new Map((ctx.data.statTable || []).map((r) => [r.key, r]));
  const effImmune = decaySum(ctx.maxVictories || 190, 1);
  return (k) => ((T.get(k) || {}).decayImmune ? effImmune : eff);
}

// The last guarantee slots, when several sketches score about the same: each is fought again on
// top of the picks that are sure, at the ATK where those give SLOT_ODDS against the Artist (about
// where you would really start trying). Given as the share of ATK each one saves you. A bit per
// reading; null until done.
const SLOT_ODDS = 0.05;
const SLOT_RUNS = 6000;
const SLOT_EDGE = 0.02; // ATK a new guarantee must save over one you have (less is noise)
const SLOT_TIE = 0.01;  // closer than this is a tie
const slotChecks = new Map();
function slotCheck(ctx, v, eff, sure, list) {
  const ids = (xs) => xs.map((r) => r.id).sort().join();
  const key = [v.key, v.base, ids(sure), ids(list)].join('|');
  let c = slotChecks.get(key);
  if (!c) {
    if (slotChecks.size > 20) slotChecks.clear();
    c = { lo: 0.05, hi: 2, step: 0, at: null, p0: null, slope: null, saves: {}, done: false };
    slotChecks.set(key, c);
  }
  if (c.done) return c;
  if (ctx.measureUntil === undefined) ctx.measureUntil = Date.now() + MEASURE_MS;
  const effOf = rewardSum(ctx, eff);
  const odds = (extra, m, runs) => {
    const P = withRewards(v, [...sure, ...extra], effOf);
    return longShot({ ...P, attack: P.attack * m }, v.sk, ctx.universe, ctx.ta, { budgetMs: 1e9, maxRuns: runs, raw: true }).winRate;
  };
  while (Date.now() <= ctx.measureUntil) {
    if (c.step < 10) {
      const m = Math.sqrt(c.lo * c.hi);
      if (odds([], m, 1500) >= SLOT_ODDS) c.hi = m; else c.lo = m;
      if (++c.step === 10) c.at = Math.sqrt(c.lo * c.hi);
    } else if (c.p0 === null) c.p0 = Math.max(1 / SLOT_RUNS, odds([], c.at, SLOT_RUNS));
    else if (c.slope === null) c.slope = Math.max(1, Math.log(Math.max(c.p0 * 1.1, odds([], c.at * 1.1, SLOT_RUNS)) / c.p0) / Math.log(1.1));
    else {
      const r = list.find((x) => !(x.id in c.saves));
      if (!r) { c.done = true; break; }
      c.saves[r.id] = 1 - Math.pow(Math.max(1 / SLOT_RUNS, odds([r], c.at, SLOT_RUNS)) / c.p0, -1 / c.slope);
    }
  }
  return c;
}

function artistValues(ctx, rows, eff) {
  const u = ctx.universe;
  if (!u || !u.artistStats) return null;
  const homeLevel = ctx.state.gameMode === 'standard' ? Number(ctx.mv.homeArtistDifficulty) || 0 : 0;
  const sk = { id: `artist:${u.id}`, stats: artistAt(u.artistStats, homeLevel) };
  const PP = planStats(ctx);
  const retry = retryTarget(ctx, sk, u, PP);
  const far = !retry;
  const target = far ? { atk: 1, hp: 1 } : scoringTarget(ctx, sk, u, PP, retry);
  // How Shop, skills and the universe turn a reward into your stat changes over a run (Armor ×1 at
  // the start, ×12 late), so it is read from the last real run, not from wherever this one stands.
  const late = runShares.last && runShares.last.universe === u.id && runShares.last.battle ? runShares.last : null;
  const battle = late ? late.battle : ctx.state.battleStats || {};
  const Pn = late ? late.P : ctx.P;
  const real = late || ctx.runMinutes >= REAL_RUN_MIN ? 'run' : 'early';
  // A finished set holds until your best run doubles: measuring again for less moves the scores by
  // chance more than by what changed, and the guarantees with them.
  const at = { atk: lg(PP.attack), hp: lg(PP.maxHp) };
  const kept = valueDone && valueDone.universe === u.id && valueDone.value.at ? valueDone.value : null;
  // (A set made while the Artist was out of reach ends once he is in reach.)
  const holds = kept && (far || !kept.far) && (kept.real === 'run' || real === 'early') && Math.abs(at.atk - kept.at.atk) < Math.log10(2) && Math.abs(at.hp - kept.at.hp) < Math.log10(2);
  const key = holds ? kept.key : [u.id, Math.round(at.atk * 5), Math.round(at.hp * 5), target.atk, target.hp, real, far ? 'far' : ''].join('|');
  if (holds && valueMemo.key !== key) valueMemo = { key, value: kept };
  // Roughs and Frames (guarantee picks), and whatever is in this run's list (the kill plan).
  const here = new Set(ctx.state.availableSketches || []);
  const wanted = (r) => (r.counts || r.erasedChance >= BEATABLE) && r.gains.length && (r.rarity === 'rough' || r.rarity === 'framed' || ((r.rarity === 'scrap' || here.has(r.id)) && (ctx.guaranteedNow.has(r.id) || here.has(r.id))));
  let v = valueMemo.key === key ? valueMemo.value : null;
  const T = new Map((ctx.data.statTable || []).map((r) => [r.key, r]));
  const effOf = rewardSum(ctx, eff);
  if (!v) {
    const pool = {};
    for (const r of rows) if (wanted(r)) for (const g of r.gains) pool[g.stat] = (pool[g.stat] || 0) + (r.chance >= BEATABLE ? g.amount * effOf(g.stat) : 0);
    // Your best run here as it was, with only ATK and HP scaled to the scoring target. (Raising
    // the other stats to a guessed late-run value pushed the odds to 67% and flattened every score.)
    const P0 = { ...PP, attack: (PP.attack || 0) * target.atk, maxHp: (PP.maxHp || 0) * target.hp };
    const scale = {}, mult = {};
    for (const k of Object.keys(pool)) {
      const base = num((T.get(k) || {}).base);
      // Base plus the battle value late in a run. Attack speed rewards are negative (faster), so
      // its late value is base minus them: 3000 − 484 now, not 3000 + 484.
      const late = pool[k] < 0 ? base + Math.min(num(battle[k]), pool[k] * 0.5) : base + Math.max(Math.abs(num(battle[k])), Math.abs(pool[k]) * 0.5);
      scale[k] = late > 0 ? late : 1;
      if (k === 'attack' || k === 'maxHp' || k === 'attackSpeed' || pool[k] < 0) continue;
      const pNow = num(Pn[k]);
      // Your stat over its battle value now: Shop, skills and the universe. Outside ATK and HP it
      // hardly moves during a run (Dodge ×1.17 early, ×1.18 late), so it converts rewards exactly.
      mult[k] = base + num(battle[k]) !== 0 && pNow > 0 ? pNow / (base + num(battle[k])) : 1;
    }
    if (pool.attackSpeed !== undefined) {
      const b = num((T.get('attackSpeed') || {}).base) + num(battle.attackSpeed);
      mult.attackSpeed = b > 0 && num(Pn.attackSpeed) > 0 ? num(Pn.attackSpeed) / b : 1;
    }
    v = { key, at, real, P0, sk, scale, mult, retry: target, pts: {}, left: 0 };
    if (far) v.far = true;
    v.base = far ? 0 : measuredOdds(ctx, v, P0);
    if (far || v.base >= SURE_WIN) v.pick = { todo: rows.filter((r) => r.rarity !== 'scrap' && r.chance <= HARD_BAND[1]).map((r) => r.id), found: [] };
    // ATK and HP together, for what a Glossary entry is worth (it raises both for good).
    else v.perAtkHp = Math.max(0, (measuredOdds(ctx, v, grown(P0, 1.1)) - v.base) / 0.1);
    valueMemo = { key, value: v };
  }
  const order = (r) => (here.has(r.id) ? 0 : ctx.guaranteedNow.has(r.id) ? 1 : r.isNew ? 3 : 2);
  const todo = rows.filter((r) => wanted(r) && !(r.id in v.pts)).sort((x, y) => order(x) - order(y));
  if (ctx.measureUntil === undefined) ctx.measureUntil = Date.now() + MEASURE_MS;
  // First which fights to measure in, a few per reading.
  if (v.pick) {
    if (v.far && v.pick.artist === undefined) v.pick.artist = farArtist(ctx, v.P0, sk);
    while (v.pick.todo.length && Date.now() <= ctx.measureUntil) {
      const f = hardFight(ctx, v.P0, v.pick.todo.shift());
      if (f) v.pick.found.push(f);
    }
    v.left = Math.max(1, todo.length);
    if (v.pick.todo.length) return v;
    // Your odds as you are, on a reading of their own: thousands of fights.
    if (!v.fights && (v.pick.found.length || v.pick.artist)) {
      v.fights = v.pick.found.sort((a, b) => a.m - b.m).slice(0, HARD_FIGHTS);
      if (v.pick.artist) v.fights.push(v.pick.artist);
      v.base = measuredOdds(ctx, v, v.P0, 2);
      return v;
    }
    delete v.pick;
    v.perAtkHp = Math.max(0, (measuredOdds(ctx, v, grown(v.P0, 1.1)) - v.base) / 0.1);
  }
  let done = 0;
  for (const r of todo) {
    if (Date.now() > ctx.measureUntil) break;
    v.pts[r.id] = measuredOdds(ctx, v, withRewards(v, [r], effOf)) - v.base;
    done++;
  }
  v.left = todo.length - done;
  // A finished set where nothing moves the odds says nothing (the target was too easy or too
  // hard): it is not used, and the stat-share guess or the last good set stays.
  const top = Math.max(0, ...Object.values(v.pts));
  v.flat = !v.left && top < 0.05;
  if (!v.left && !v.flat) valueDone = { universe: u.id, value: v };
  return v;
}

// The ATK (and HP) multiple of your best run to score sketches at: the first that wins 10% or more,
// close to where you would really fight it but with odds that move visibly with each sketch's
// rewards. At least the fight target.
const scoreTargets = new Map();
function scoringTarget(ctx, sk, u, PP, retry) {
  const key = [u.id, Math.round(lg(PP.attack) * 20), Math.round(lg(PP.maxHp) * 20), retry.atk, retry.hp].join('|');
  if (scoreTargets.has(key)) return scoreTargets.get(key);
  let pick = { atk: retry.atk, hp: retry.hp };
  for (const a of [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 50, 70, 100]) {
    if (a < retry.atk) continue;
    pick = { atk: a, hp: retry.hp };
    const w = longShot({ ...PP, attack: (PP.attack || 0) * a, maxHp: (PP.maxHp || 0) * retry.hp }, sk, u, ctx.ta, { budgetMs: 1e9, maxRuns: 300, raw: true }).winRate;
    if (w >= 0.1) break;
  }
  if (scoreTargets.size > 8) scoreTargets.delete(scoreTargets.keys().next().value);
  scoreTargets.set(key, pick);
  return pick;
}

// The stats the plan is made for: your best run in this universe (`highestRunStatsByUniverse`, kept
// by the game per stat), or now if that is higher. So the picks hold still while a run grows.
function planStats(ctx) {
  const best = ((ctx.state.highestRunStatsByUniverse || {})[ctx.universe && ctx.universe.id]) || {};
  const P = { ...ctx.P };
  for (const [k, v] of Object.entries(best)) {
    const n = num(v);
    if (!Number.isFinite(n)) continue;
    P[k] = k === 'attackSpeed' ? (P[k] > 0 ? Math.min(P[k], n) : n) : Math.max(num(P[k]), n);
  }
  return P;
}

// What +10 points of each chance-type stat is worth at the Artist fight target (the same target and
// stats as artistValues), for the Beat tab's summary. 1,000 fights each, a little per reading.
const PERCENT_STATS = new Set(['dodge', 'lifesteal', 'counter', 'parry', 'glancingBlow', 'absorb', 'opacity', 'accuracy', 'surrealism', 'isolation', 'varnish']);
function statWorth(ctx) {
  // Measured only once the sketch scores are done (they matter more), from the finished set.
  const v = valueDone && ctx.universe && valueDone.universe === ctx.universe.id ? valueDone.value : null;
  if (!v || v.fights) return null; // the summary is about the Artist
  if (!v.worth) {
    const keys = new Set();
    for (const x of ctx.data.sketchInfo || []) if (rollable(ctx, x.rarity)) for (const r of x.statRewards || []) if (/Chance$/.test(r.stat) || PERCENT_STATS.has(r.stat)) keys.add(r.stat);
    v.worth = { todo: [...keys], gain: {}, base: longShot(v.P0, v.sk, ctx.universe, ctx.ta, { budgetMs: 1e9, maxRuns: 1000, raw: true }).winRate };
  }
  const W = v.worth;
  if (ctx.measureUntil === undefined) ctx.measureUntil = Date.now() + MEASURE_MS;
  for (const k of W.todo) {
    if (k in W.gain) continue;
    if (Date.now() > ctx.measureUntil) break;
    W.gain[k] = longShot({ ...v.P0, [k]: (v.P0[k] || 0) + 10 }, v.sk, ctx.universe, ctx.ta, { budgetMs: 1e9, maxRuns: 1000, raw: true }).winRate - W.base;
  }
  const done = Object.entries(W.gain).sort((a, b) => b[1] - a[1]);
  return { done, left: W.todo.length - done.length, base: W.base, retry: v.retry };
}

// How the picks were weighed, in a sentence.
const fightNames = (W) => { const n = W.fights.filter((f) => !f.artist).map((f) => f.sk.name); return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : n[0]; };
const measuredBy = (W) => {
  if (!W || !W.fights) return 'against the Artist';
  const artist = W.fights.find((f) => f.artist);
  const hard = fightNames(W) ? `in your nearest hard fights (${fightNames(W)}, nearest first; later ones count less)` : '';
  const him = artist ? `against the Artist where that fight gets close (ATK and HP ×${Number(artist.m.toPrecision(2))})` : '';
  return hard && him ? `half ${him}, half ${hard}` : hard || him;
};
function weightsNote(W, measuring = 0) {
  if (!W) return measuring ? `Weighed by ATK, Min and Max Damage, HP and Armor for now, at your best run in this universe: still simulating ${measuring} sketches against the Artist, and the picks switch to that once all are done.` : 'Weighed by ATK, Min and Max Damage, HP and Armor (no Artist fight to measure against yet), at your best run in this universe.';
  if (W.fights) return `Each is what a full run of its rewards adds to your chance ${measuredBy(W)}; the Artist is ${W.far ? 'out of reach for now' : 'already a sure win'}.${measuring ? ` Re-measuring for your new best run (${measuring} sketches); these picks hold until that is done.` : ''}`;
  return `Each is what a full run of its rewards adds to your chance against the Artist at ATK ×${W.retry.atk}${W.retry.hp > 1 ? ` and HP ×${W.retry.hp}` : ''} of your best run here (${Math.round(W.base * 100)}% a try without it).${measuring ? ` Re-measuring for your new best run (${measuring} sketches); these picks hold until that is done.` : ''}`;
}

// Win chance at these stats, with enough fights to see a few % (`estimateFight` gives up after 30
// losses in a row). Kept per stat level, as it is asked for every sketch you mostly lose to.
const rareMemo = new Map();
function chanceAt(ctx, P, x) {
  if (SURE_IN_TIME.has(x.id)) return 1;
  const quick = estimateFight(P, x, ctx.universe, ctx.ta).winRate;
  if (quick >= 0.2) return quick;
  const key = [ctx.universe && ctx.universe.id, x.id, Math.round(lg(P.attack) * 10), Math.round(lg(P.maxHp) * 10)].join('|');
  if (!rareMemo.has(key)) {
    if (rareMemo.size > 1500) rareMemo.clear();
    rareMemo.set(key, longShot(P, x, ctx.universe, ctx.ta, { budgetMs: 1e9, maxRuns: 150 }).winRate);
  }
  return rareMemo.get(key);
}

function beatCandidates(ctx) {
  const PP = planStats(ctx);
  const key = [ctx.universe && ctx.universe.id, ctx.redrawCount, (ctx.state.glossaryUnlocks || []).length,
    ctx.mv.currentUniverseArtistUnlocked ? 1 : 0, valueMemo.key, Math.round(lg(PP.attack) * 10), Math.round(lg(PP.maxHp) * 10)].join('|');
  if (beatMemo.key === key && !beatMemo.value.measuring) return beatMemo.value;
  const glossary = new Set(ctx.state.glossaryUnlocks || []);
  const gloss = Math.max(1, num(ctx.state.glossaryMultiplier));
  const statMult = num(((ctx.universe && ctx.universe.constraints) || {}).statRewardMultiplier) || 1;
  const eff = decaySum(ctx.maxVictories || 190, Number(ctx.fund.rewardDecay) || 1) * statMult;
  const list = (ctx.data.sketchInfo || []).filter((x) => rollable(ctx, x.rarity));
  const battle = ctx.state.battleStats || {};
  const tool = artistTool(ctx);
  const toolOpen = tool && tool.haveLog < tool.costLog;
  const rows = [];
  for (const x of list) {
    const gains = (x.statRewards || []).filter((r) => typeof r.amount === 'number' && r.amount !== 0);
    const isNew = !glossary.has(x.id) && GLOSS_VALUE[x.rarity] > 0;
    const pay = toolOpen ? fightRewardLog(ctx, x, tool.cur, true) : -Infinity;
    if (!gains.length && !isNew && pay === -Infinity) continue;
    // Odds at your best run's stats: that is the run a plan is for.
    const known = ctx.fights.find((f) => f.id === x.id);
    const chance = Math.max(known ? known.winRate : 0, chanceAt(ctx, PP, x));
    // With the Precise Eraser (half HP all run), for what you can't beat reliably without it
    // (the kill plan takes a sketch only at 90%).
    const erasedChance = ctx.state.preciseEraserUnlocked && chance < 0.9 && x.rarity !== 'opus' && x.rarity !== 'masterpiece'
      ? estimateFight(PP, { ...x, erasedDiv: eraserDiv(ctx.state) }, ctx.universe, ctx.ta).winRate : null;
    rows.push({ id: x.id, name: x.name, rarity: x.rarity, gains: gains.map((g) => ({ stat: g.stat, amount: g.amount })),
      isNew, statValue: 0, glossValue: 0, chance, erasedChance, payLog: pay,
      counts: chance >= WORTH_TRY || guaranteeable(ctx, x.id, new Set()) });
  }
  // Every stat counts by what it does against the Artist at the fight target; with no fight to
  // measure, ATK, HP and Armor by their share of what a run holds.
  ctx.guaranteedNow = new Set(asList(ctx.state.guaranteedSketchIds));
  // A half-measured set ranks measured sketches against unmeasured ones, and the picks jump
  // around reading to reading; so a new set is used only once complete, the last one until then.
  const fresh = artistValues(ctx, rows, eff);
  const measuring = fresh ? fresh.left : 0;
  const W = !fresh ? null : !fresh.left && !fresh.flat ? fresh : valueDone && valueDone.universe === ctx.universe.id ? valueDone.value : null;
  const pool = {};
  for (const r of rows) if (r.chance >= BEATABLE) for (const g of r.gains) pool[g.stat] = (pool[g.stat] || 0) + g.amount * eff;
  const scaleOf = (k) => (W && W.scale[k]) || Math.max(Math.abs(num(battle[k])), Math.abs(pool[k] || 0) * 0.5, 1);
  // Min and Max Damage as a share of your average hit, which is what ATK's share is too.
  const hitShare = (g) => {
    const held = num(((ctx.data.statTable || []).find((x) => x.key === g.stat) || {}).base) + num(battle[g.stat]);
    const all = num(PP.minDamage) + num(PP.maxDamage);
    return held > 0 && all > 0 ? g.amount * eff * (num(ctx.P[g.stat]) / held) / all : 0;
  };
  for (const r of rows) {
    // Linear stand-in: the fallback, and the order for sketches not measured yet (kept below any
    // measured value).
    let lin = 0;
    for (const g of r.gains) if (g.stat === 'minDamage' || g.stat === 'maxDamage') lin += FALLBACK_W.attack * hitShare(g);
    for (const g of r.gains) { g.value = Math.abs(g.amount * eff / scaleOf(g.stat)); lin += (FALLBACK_W[g.stat] || 0) * Math.max(0, g.amount) * eff / scaleOf(g.stat); }
    r.gains.sort((p, q) => q.value - p.value);
    const measured = W && r.id in W.pts;
    r.measured = !!measured;
    r.statValue = measured ? Math.max(0, W.pts[r.id]) : W ? lin * 1e-6 : lin;
    if (!W) r.gains.forEach((g) => { g.value = Math.abs(g.value); });
    r.winPts = measured ? W.pts[r.id] : null;
    // A new Glossary entry raises ATK and HP for good, by its share of the Glossary multiplier.
    if (r.isNew) r.glossValue = 2 * (GLOSS_VALUE[r.rarity] / gloss) * (W ? W.perAtkHp : FALLBACK_W.attack + FALLBACK_W.maxHp);
    r.value = r.statValue + r.glossValue;
  }
  // The best payer for the Artist tool gets a guaranteed slot while the tool is still to buy.
  if (toolOpen) {
    const payer = rows.filter((r) => r.payLog > -Infinity && (r.rarity === 'rough' || r.rarity === 'framed')).sort((a, b) => b.payLog - a.payLog)[0];
    if (payer) { payer.toolSource = true; payer.value += 100; }
  }
  // Shop currencies you can earn here: earned this Redraw, or paid by a sketch you can beat.
  const payable = new Set();
  for (const c of new Set((ctx.data.shopUpgrades || []).map((x) => x.currency))) {
    if (num((ctx.state.totalEarnedCurrencies || {})[c]) > 0) { payable.add(c); continue; }
    const payers = list.filter((x) => (x.rewards || []).some((r) => r.currency === c && r.amount > 0)).slice(0, 12);
    if (payers.some((x) => estimateFight(PP, x, ctx.universe, ctx.ta).winRate >= BEATABLE)) payable.add(c);
  }
  const value = { rows, eff, payable, weights: W, measuring };
  beatMemo = { key, value };
  return value;
}

const statWord = (stat) => (stat === 'attack' ? 'ATK' : stat === 'maxHp' ? 'HP' : camelWords(stat).replace(/ Chance$/, ''));
// Only the gains that count against the Artist (all of them when nothing was measured).
const gainsText = (g) => g.slice(0, 3).map((x) => `${statWord(x.stat)} ${x.amount < 0 ? '' : '+'}${Number(x.amount.toPrecision(3))}`).join(' · ');
const rowText = (r) => {
  const bits = [gainsText(r.gains), r.winPts !== null && r.winPts !== undefined ? `${r.winPts >= 0 ? '+' : ''}${Math.round(r.winPts * 100)} pts` : '', r.isNew ? 'new' : '', r.toolSource ? 'pays the tool' : '', SURE_IN_TIME.has(r.id) ? 'slow, but always beatable' : r.chance < BEATABLE ? `you win ${r.chance < 0.01 ? 'under 1' : Math.round(r.chance * 100)}%` : ''].filter(Boolean);
  return bits.length ? `${r.name} (${bits.join(', ')})` : r.name;
};

// A brush's preset, named the way the game shows it.
function brushWhere(ctx, id) {
  const presets = ((ctx.mv.collectibles || {}).presets) || [];
  const i = presets.findIndex((p) => (p.brushIds || []).includes(id));
  if (i < 0) return 'no preset holds it';
  return `preset ${i + 1}${presets[i].name ? ` “${presets[i].name}”` : ''}${i < 10 ? ` (Shift+${(i + 1) % 10})` : ''}`;
}

const asList = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.keys(v) : []);
const sketchName = (ctx, id) => (ctx.info.get(id) || {}).name || id;

// The Paragon chain (`vt` in the game): each needs the one before it guaranteed, and all of them
// need the Paragon Attainment skill (`paragonGuarantee`); one takes `paragonSlots` slots (3, or
// 2 and 1 with Paragon Efficiency and Singularity).
const PARAGON_CHAIN = ['nascent_paragon', 'awakened_paragon', 'transcendent_paragon', 'the_false_paragon'];

// Whether the game lets you guarantee a sketch now (`toggleGuaranteedSketchSelection`): it must be
// in this universe's Glossary (or unscrambled there); a Paragon needs the skill and the chain.
function guaranteeable(ctx, id, chosen) {
  const p = PARAGON_CHAIN.indexOf(id);
  if (p >= 0) return num(ctx.fund.paragonGuarantee) > 0 && (p === 0 || chosen.has(PARAGON_CHAIN[p - 1]));
  return (ctx.state.glossaryUnlocks || []).includes(id) || (ctx.state.unscrambledGlossaryItems || []).includes(id);
}

// ---------- Concepts in the Beat plan ----------
// QE comes from Concept milestones, and every Redraw resets them to M0 (all but Graphite, Wax and
// Charcoal with their perk, and Coffee where the universe keeps it), so each run earns them again.
// Battles pay the currencies at the top of the chain (Acrylic, Spray, Photon), where little else
// does, so the sketches paying them decide how far a run's milestones get.
const CONCEPT_PTS = 0.1; // Beat-tab points per power of ten of QE: a ×1000 step is worth 30 pts
const LINK_ON_LOG = 3;   // Milestone 1 switches a link of the chain on; counted like a step (a guess)
// What each currency earned outside battles (Concepts, generators) by the end of the last Redraw,
// as the guess for this one: early in a run every currency is near 0 and any sketch would seem to
// cross Coffee or Ink milestones the chain reaches on its own. Kept on disk by main.js.
const REAL_RUN_MIN = 45; // a Redraw shorter than this is not a run to plan from
let runShares = { redraw: null, mins: 0, cur: {}, last: null };
function noteRunShares(ctx) {
  const cur = {};
  for (const c of ctx.chain) cur[c.currency] = { earnedLog: c.earnedLog, battleLog: lg((ctx.state.totalBattleEarnedCurrencies || {})[c.currency]), genLog: conceptGenLog(ctx, c.currency) };
  // Only a real run says what a run earns: after a string of quick Redraws the last one earned
  // next to nothing, and the guarantees would change with each to make up for it.
  if (runShares.redraw !== null && runShares.redraw !== ctx.redrawCount && runShares.mins >= REAL_RUN_MIN) { const { last: _old, ...run } = runShares; runShares.last = run; }
  const nums = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, num(v)]).filter(([, v]) => Number.isFinite(v) && v !== 0));
  runShares = { redraw: ctx.redrawCount, mins: ctx.runMinutes, universe: ctx.universe && ctx.universe.id, cur, battle: nums(ctx.state.battleStats), P: nums(ctx.P), last: runShares.last };
}
function getRunShares() { return runShares; }
function setRunShares(v) { if (v && typeof v === 'object' && v.cur) runShares = { ...v, redraw: v.redraw ?? null, mins: Number(v.mins) || 0, last: v.last && v.last.mins >= REAL_RUN_MIN ? v.last : null }; }
// Power of ten earned outside battles in a whole run: the last real run's (non-battle part of its
// total). With no record yet: Acrylic and up from battles only, the rest past Milestone 4 anyway
// (a full run made 10^18 Marker with none of its sketches guaranteed for it).
function nonBattleLog(ctx, c) {
  const last = runShares.last && runShares.last.cur[c.currency];
  if (last) {
    const { earnedLog: e, battleLog: b } = last;
    if (e === -Infinity || e === null) return -Infinity;
    if (b === -Infinity || b === null) return e;
    return e - b > 0.05 ? e + Math.log10(1 - Math.pow(10, b - e)) : -Infinity;
  }
  return c.index >= 6 ? -Infinity : Infinity;
}
// Whether a currency's last-run total came from its battles: a scaling generator pays a share of the
// battle earnings each second, so without a sketch paying the currency it makes nothing. (The last
// real run's totals came out at battles × generator for every such currency, to within a tenth or so
// of a power of ten; planning as if Acrylic came in on its own left its sketches out of the
// guarantees.) genLog counts half a run of the generator, a whole one is about twice that.
function madeInBattle(ctx, c) {
  const last = runShares.last && runShares.last.cur[c.currency];
  if (!last || !(num(last.genLog) > 0) || !Number.isFinite(last.earnedLog) || !Number.isFinite(last.battleLog)) return false;
  return last.earnedLog - last.battleLog <= Math.log10(1 + 2 * (Math.pow(10, last.genLog) - 1)) + 0.15;
}
function conceptList(ctx) {
  const perks = new Set(ctx.mv.firstClearPerkIds || []);
  const c0 = (ctx.universe && ctx.universe.constraints) || {};
  const keeps = (cur) => cur === 'Graphite' || ((cur === 'Wax' || cur === 'Charcoal') && perks.has('preserve-wax-charcoal-milestones'))
    || (cur === 'Coffee' && c0.preserveCoffeeMilestonesOnRedraw === true);
  return ctx.chain.filter((c) => c.index < ctx.cut && !keeps(c.currency)
    && effectWorksIn(ctx.universe, `reward:${c.currency}`) && effectWorksIn(ctx.universe, `concept:${c.currency}`));
}
// QE (power of ten) from a currency's milestones at 10^earnedLog earned in a Redraw, and the level.
function conceptQe(ctx, earnedLog) {
  let level = 0, qe = 0;
  for (let i = 0; i < ctx.thresholds.length && earnedLog >= ctx.thresholds[i] - 1e-9; i++) { level = i + 1; qe += level === 1 ? LINK_ON_LOG : milestoneStepLog(level); }
  return { level, qe };
}
// With "Auto On" the game loads a brush preset for each fight: the preset with the LOWEST slot
// among those whose battle currency the sketch pays (`Am` and the brush automation in its store),
// whichever currency that is. A sketch that pays Charcoal and Acrylic fights with the Charcoal
// brush when CHA sits before ACR, and its Acrylic goes unboosted. Highest currency first in the
// row makes the scarce currency win. Everything on that preset's brushes counts, so a second
// reward effect on it works too.
function topCurrency(ctx, x) {
  let top = null;
  for (const r of x.rewards || []) if (r.amount > 0 && (top === null || ctx.currencies.indexOf(r.currency) > ctx.currencies.indexOf(top))) top = r.currency;
  return top;
}
function autoBrushOn(ctx) {
  const col = ctx.mv.collectibles || {};
  return (ctx.mv.firstClearPerkIds || []).includes('advanced-brush-settings') && !col.brushAutoDisabled;
}
// The preset slot (0-based) the game loads for this sketch, or null when no battle preset matches.
function fightSlot(ctx, x) {
  if (!autoBrushOn(ctx)) return null;
  const limit = Number(((ctx.universe || {}).constraints || {}).brushPresetLimit) || Infinity;
  const presets = ((ctx.mv.collectibles || {}).presets || []).slice(0, limit);
  const pays = (x.rewards || []).filter((r) => r.amount > 0 && effectWorksIn(ctx.universe, `reward:${r.currency}`)).map((r) => r.currency);
  const i = presets.findIndex((p) => p && p.brushIds != null && (p.battleCurrencies || []).some((c) => pays.includes(c)));
  return i < 0 ? null : i;
}
const bestReward = (ctx, cur) => { const bb = bestBrushFor(usableBrushes(ctx), `reward:${cur}`); return bb && bb.value > 1 ? bb : null; };
// The brush effects on in a fight with this sketch. `planned`: with the presets in the order the
// Presets tab asks for (highest currency first), for picks that start next run.
function fightEffects(ctx, x, planned = false) {
  const memo = ctx.fightBrushMemo || (ctx.fightBrushMemo = new Map());
  const key = `${planned ? 'p' : 'n'}:${x.id}`;
  if (memo.has(key)) return memo.get(key);
  const col = ctx.mv.collectibles || {};
  const usable = usableBrushes(ctx);
  let brushes = null;
  if (autoBrushOn(ctx)) {
    if (planned) {
      const cur = ctx.currencies.slice().reverse().find((c) => (x.rewards || []).some((r) => r.currency === c && r.amount > 0) && effectWorksIn(ctx.universe, `reward:${c}`) && bestReward(ctx, c));
      if (cur) brushes = [bestReward(ctx, cur).brush];
    } else {
      const slot = fightSlot(ctx, x);
      const p = (col.presets || [])[slot === null ? col.selectedBrushPreset : slot];
      if (p && p.brushIds != null) brushes = p.brushIds.map((id) => usable.find((b) => b.id === id)).filter(Boolean);
    }
  }
  let out = ctx.equippedEffects;
  if (brushes) {
    out = {};
    for (const b of brushes) for (const [k, v] of Object.entries(b.effects || {})) out[k] = (out[k] || 1) * (Number(v) || 1);
  }
  memo.set(key, out);
  return out;
}
function autoBrushLog(ctx, x, cur, planned = false) {
  return Math.log10(Number(fightEffects(ctx, x, planned)[`reward:${cur}`]) || 1);
}
// One win's pay (rewardLog) with the brush it is fought with instead of the one worn now.
function fightRewardLog(ctx, x, cur, planned = false) {
  const l = rewardLog(ctx, x, cur);
  return l === -Infinity ? l : l + autoBrushLog(ctx, x, cur, planned) - Math.log10(Number(ctx.equippedEffects[`reward:${cur}`]) || 1);
}
// Sketches the preset order costs: you own a much better brush for their top currency than the
// one the game puts on for the fight. Only ones that still pay: left to beat in this run, or
// guaranteed for the next.
function wrongBrushFights(ctx) {
  if (!autoBrushOn(ctx)) return [];
  const wins = ctx.state.sketchRunVictories || {};
  const sure = new Set(Object.values(ctx.state.guaranteedSketchSelections || {}).flatMap((v) => (Array.isArray(v) ? v : [])));
  const ids = new Set([...(ctx.state.availableSketches || []).filter((id) => num(wins[id]) < ctx.maxVictories), ...sure]);
  const presets = (ctx.mv.collectibles || {}).presets || [];
  const out = [];
  for (const id of ids) {
    const x = ctx.info.get(id);
    const cur = x && topCurrency(ctx, x);
    if (!cur || !effectWorksIn(ctx.universe, `reward:${cur}`)) continue;
    const best = bestReward(ctx, cur);
    const got = Number(fightEffects(ctx, x)[`reward:${cur}`]) || 1;
    if (!best || best.value < got * 2) continue;
    const slot = fightSlot(ctx, x);
    out.push({ id, name: x.name, sure: sure.has(id), cur, best: best.value, got, preset: slot === null ? null : (presets[slot] || {}).name || `slot ${slot + 1}` });
  }
  return out.sort((a, b) => b.sure - a.sure || ctx.currencies.indexOf(b.cur) - ctx.currencies.indexOf(a.cur) || b.best / b.got - a.best / a.got);
}
function wrongBrushItem(ctx) {
  const list = wrongBrushFights(ctx);
  if (!list.length) return null;
  const abbr = (cur) => PRESET_ABBR[cur];
  const one = (f) => `${f.name} pays ${f.cur} but fights with ${f.preset ? `your ${f.preset} preset` : 'no reward preset'}, so its ${f.cur} gets ×${fmt(f.got)} instead of ×${fmt(f.best)}`;
  const curs = [...new Set(list.map((f) => f.cur))];
  const top = list[0];
  return { kind: 'do', text: `Reorder your brush presets: ${list.length} sketch${list.length > 1 ? 'es fight' : ' fights'} with the wrong brush.`,
    sub: `${list.slice(0, 3).map(one).join('. ')}.${list.length > 3 ? ` ${list.length - 3} more.` : ''} When a sketch pays several currencies, the game loads the preset that comes first in the row. Put the highest currency first: ${ALL_CURRENCIES.slice().reverse().map(abbr).join(', ')} (Brushes, Presets). Or turn Auto Off and wear your ${curs[0]} brush for ${top.name}.` };
}
// What one sketch pays in a currency over a whole run from 0 wins (power of ten), unboosted, with
// the brush the game puts on for it (`planned`: with the presets in the recommended order;
// `effects`: with these brush effects on instead, a preset worn with Auto off).
function conceptRunLog(ctx, x, cur, from = 0, planned = false, effects = null) {
  let l = effects ? rewardLog(ctx, x, cur) : fightRewardLog(ctx, x, cur, planned);
  if (effects && l !== -Infinity) l += Math.log10(Number(effects[`reward:${cur}`]) || 1) - Math.log10(Number(ctx.equippedEffects[`reward:${cur}`]) || 1);
  if (l === -Infinity) return l;
  if ((ctx.state.boostedSketchIds || []).includes(x.id)) l -= Math.log10(1 + (Number(ctx.fund.rewardBoosterEffect) || 50) / 100);
  const d = Number(ctx.fund.rewardDecay) || 1;
  let t = 0;
  for (let k = from; k < ctx.maxVictories; k++) t += 1 / (1 + k * d);
  return t > 0 ? l + Math.log10(t) : -Infinity;
}
// A scaling generator adds 0.01%/s of the battle earnings: over a run like this one (half of it
// counted, since the earnings build up), about this factor on top of the battles.
function conceptGenLog(ctx, cur) {
  if (!ctx.state[SCALING_GENERATOR[cur]]) return 0;
  const mins = Math.max(30, num(ctx.state.activeTime) / 60);
  return Math.log10(1 + 0.5 * 1e-4 * (Number(ctx.fund.generatorMultiplier) || 1) * (Number(ctx.fund[`${curKey(cur)}GeneratorMultiplier`]) || 1) * ctx.ta * 60 * mins);
}
// Next run's milestones from a set of guaranteed sketches (they are the sure spawns), with what
// the run earns without battles (Synthesizer and generators, this run's as the guess).
// `partial`: also count the share of the way to the next milestone, at half. Several sketches can be
// needed for one (Acrylic Milestone 4), and none of them reaches it alone.
function conceptPlanQe(ctx, ids, boosted = new Set(), partial = false) {
  const bLog = Math.log10(1 + (Number(ctx.fund.rewardBoosterEffect) || 50) / 100);
  let qe = 0;
  const per = {};
  for (const c of conceptList(ctx)) {
    const other = madeInBattle(ctx, c) ? -Infinity : nonBattleLog(ctx, c);
    if (other === Infinity) { per[c.currency] = { level: 0, qe: 0, total: Infinity, part: 0 }; continue; }
    // The generator's share as the last real run had it, not as this one stands (it is bought in
    // the run and grows with it, which would move next run's picks from reading to reading).
    const gen = num(((runShares.last && runShares.last.cur[c.currency]) || {}).genLog);
    let pay = -Infinity;
    for (const id of ids) {
      const x = ctx.info.get(id);
      const l = x ? conceptRunLog(ctx, x, c.currency, 0, true) : -Infinity;
      if (l > -Infinity) pay = addLog(pay, l + (boosted.has(id) ? bLog : 0));
    }
    const total = addLog(other, pay > -Infinity ? pay + gen : pay);
    const r = conceptQe(ctx, total);
    const next = ctx.thresholds[r.level];
    const part = partial && next !== undefined && total > -Infinity ? CONCEPT_PARTIAL * conceptStepLog(r.level + 1) * Math.min(1, Math.pow(10, total - next)) : 0;
    per[c.currency] = { ...r, total, part };
    qe += r.qe + part;
  }
  return { qe, per };
}
// What the rest of this run's sketches still pay in a currency (all their remaining wins), but one.
function conceptOthersLog(ctx, cur, except) {
  const runWins = ctx.state.sketchRunVictories || {};
  let t = -Infinity;
  for (const id of ctx.state.availableSketches || []) {
    if (id === except || num(runWins[id]) >= ctx.maxVictories) continue;
    const x = ctx.info.get(id);
    if (x) t = addLog(t, conceptRunLog(ctx, x, cur, num(runWins[id])));
  }
  return t;
}
const CONCEPT_PARTIAL = 0.5;   // a share of a milestone's gap counts half: it pays only if the rest arrives
const CONCEPT_PERMANENT = 2;   // a permanent milestone (Graphite) keeps its QE step for every later run here
// Milestones that stay through Redraws (Graphite; Wax and Charcoal with their perk): reaching the
// next one is a QE step for the rest of the universe, not just this run.
function permanentConceptList(ctx) {
  const perks = new Set(ctx.mv.firstClearPerkIds || []);
  const keeps = (cur) => cur === 'Graphite' || ((cur === 'Wax' || cur === 'Charcoal') && perks.has('preserve-wax-charcoal-milestones'));
  return ctx.chain.filter((c) => c.index < ctx.cut && keeps(c.currency) && effectWorksIn(ctx.universe, `concept:${c.currency}`));
}
// A scaling generator pays 0.01%/s of this Redraw's battle earnings, so a win's pay keeps paying
// for the rest of the run: the factor on top of the pay itself, over as long again as the run has
// gone (a guess at the time left, at least 30 minutes). 0 without the generator.
function conceptGenNow(ctx, cur) {
  if (!ctx.state[SCALING_GENERATOR[cur]]) return 0;
  const mins = Math.max(30, num(ctx.state.activeTime) / 60);
  return 1e-4 * (Number(ctx.fund.generatorMultiplier) || 1) * (Number(ctx.fund[`${curKey(cur)}GeneratorMultiplier`]) || 1) * ctx.ta * 60 * mins;
}
const conceptStepLog = (level) => (level === 1 ? LINK_ON_LOG : milestoneStepLog(level));
// This run: what a sketch's remaining wins add to the milestones, in Beat-tab points, and which.
// Only past what the run gets anyway: what it has (or what last Redraw earned outside battles).
// A sketch that closes only part of the gap to the next milestone gets that share of it, at half,
// so the plan keeps it away from removals. Pay to a currency with a scaling generator counts what
// the generator then adds for the rest of the run (Cat-Ear Girl doubling the Graphite generator).
function conceptNow(ctx, id, effects = null) {
  const x = ctx.info.get(id);
  if (!x) return { pts: 0, what: [] };
  const from = num((ctx.state.sketchRunVictories || {})[id]);
  const battle = ctx.state.totalBattleEarnedCurrencies || {};
  let pts = 0;
  const what = [];
  const links = [...conceptList(ctx).map((c) => ({ c, perm: false })), ...permanentConceptList(ctx).map((c) => ({ c, perm: true }))];
  for (const { c, perm } of links) {
    let l = conceptRunLog(ctx, x, c.currency, from, false, effects);
    if (l === -Infinity) continue;
    const k = conceptGenNow(ctx, c.currency);
    const genLog = k > 0 ? Math.log10(1 + k) : 0;
    l += genLog;
    // What the run has, or gets outside battles, plus what its generator adds from the battle
    // earnings so far. Not the other sketches here: many can't be beaten (Rex paying all the
    // Acrylic there is would make every other Acrylic payer look worthless), and each one that
    // can is its own way to the milestone. A permanent currency's outside-battle share is its
    // generator, counted here.
    let base = Math.max(c.earnedLog, perm ? -Infinity : nonBattleLog(ctx, c));
    if (k > 0 && lg(battle[c.currency]) > -Infinity) base = addLog(base, lg(battle[c.currency]) + Math.log10(k));
    if (base === Infinity) continue;
    const mult = perm ? CONCEPT_PERMANENT : 1;
    const before = conceptQe(ctx, base), after = conceptQe(ctx, addLog(base, l));
    const have = perm ? Math.max(c.milestone, before.level) : before.level; // permanent ones already claimed count as had
    if (after.level > have) {
      let step = 0;
      for (let lv = have + 1; lv <= after.level; lv++) step += conceptStepLog(lv);
      pts += step * CONCEPT_PTS * mult;
      what.push(`${c.currency} M${after.level}`);
      continue;
    }
    const next = ctx.thresholds[have];
    if (next === undefined || base >= next) continue;
    const share = (Math.pow(10, addLog(base, l) - next) - Math.pow(10, base - next)) / (1 - Math.pow(10, base - next));
    if (!(share > 0)) continue;
    pts += share * conceptStepLog(have + 1) * CONCEPT_PTS * CONCEPT_PARTIAL * mult;
    if (share >= 0.01) what.push(`${c.currency} M${have + 1} (${Math.round(share * 100)}% of the gap)`);
  }
  return { pts, what };
}
// A preset to wear by hand for this sketch's remaining wins, when the one the game puts on (Auto
// On loads the first preset in the row whose currency it pays; SPR before ACR) leaves Concept
// milestone progress behind: Demon Hand pays Acrylic ×666 and Spray ×66.6 a win, and SPR's Spray
// ×71 gets about 1M Spray of a 3B gap where ACR's Acrylic ×38.9 gets 7% of Acrylic's. Null when
// the default is right (within ×1.5, or under 1% of a gap either way).
const SWAP_MIN_PTS = 0.0015; // a 1% share of a ×1000 step's gap (CONCEPT_PTS × 3 × CONCEPT_PARTIAL × 1%)
// A preset's combined effects: its brushes' effects multiply (the game's brush code).
function presetEffects(p, usable) {
  const eff = {};
  for (const b of ((p && p.brushIds) || []).map((bid) => usable.find((u) => u.id === bid)).filter(Boolean)) for (const [k, v] of Object.entries(b.effects || {})) eff[k] = (eff[k] || 1) * (Number(v) || 1);
  return eff;
}
function brushSwap(ctx, id) {
  const x = ctx.info.get(id);
  if (!x) return null;
  const col = ctx.mv.collectibles || {};
  const limit = Number(((ctx.universe || {}).constraints || {}).brushPresetLimit) || Infinity;
  const presets = (col.presets || []).slice(0, limit);
  const usable = usableBrushes(ctx);
  const hasAuto = (ctx.mv.firstClearPerkIds || []).includes('advanced-brush-settings');
  const pays = (x.rewards || []).filter((r) => r.amount > 0 && effectWorksIn(ctx.universe, `reward:${r.currency}`)).map((r) => r.currency);
  if (!pays.length) return null;
  const effOf = (p) => presetEffects(p, usable);
  // Measured against what Auto On loads (the first preset in the row whose currency it pays, else
  // the chosen one), even while Auto is off, so the plan can say when to turn it back on.
  const autoIdx = hasAuto ? presets.findIndex((p) => p && p.brushIds != null && (p.battleCurrencies || []).some((c) => pays.includes(c))) : -1;
  const now = hasAuto ? effOf(presets[autoIdx >= 0 ? autoIdx : col.selectedBrushPreset]) : ctx.equippedEffects;
  const mult = (eff, cur) => Number(eff[`reward:${cur}`]) || 1;
  const base = conceptNow(ctx, id, now);
  let best = null;
  const seen = new Set();
  presets.forEach((p, i) => {
    if (!p || p.brushIds == null) return;
    const eff = effOf(p);
    // Only presets that raise one of its currencies; the same effects once.
    if (!pays.some((c) => mult(eff, c) > mult(now, c) * 1.01)) return;
    const sig = pays.map((c) => mult(eff, c)).join('|');
    if (seen.has(sig)) return;
    seen.add(sig);
    const c = conceptNow(ctx, id, eff);
    if (!best || c.pts > best.c.pts) best = { i, p, eff, c };
  });
  if (!best || best.c.pts < base.pts * 1.5 || best.c.pts - base.pts < SWAP_MIN_PTS) return null;
  const ratio = (c) => mult(best.eff, c) / mult(now, c);
  const up = pays.slice().sort((a, b) => ratio(b) - ratio(a))[0];
  const down = pays.filter((c) => ratio(c) < 0.99).sort((a, b) => ratio(a) - ratio(b))[0] || null;
  const name = (i) => (presets[i] && presets[i].name) || `preset ${i + 1}`;
  return {
    auto: hasAuto, preset: name(best.i), slot: best.i + 1, autoPreset: autoIdx >= 0 ? name(autoIdx) : null,
    on: !autoBrushOn(ctx) && col.selectedBrushPreset === best.i, // already worn, with Auto off
    up: { cur: up, from: mult(now, up), to: mult(best.eff, up) },
    down: down ? { cur: down, from: mult(now, down), to: mult(best.eff, down) } : null,
    what: best.c.what, was: base.what, c: best.c,
  };
}
// What the Kill plan needs to say about brushes now: whether Auto can be used, is off, and what is worn.
function brushState(ctx) {
  const col = ctx.mv.collectibles || {};
  const hasAuto = (ctx.mv.firstClearPerkIds || []).includes('advanced-brush-settings');
  const p = (col.presets || [])[col.selectedBrushPreset];
  return { hasAuto, autoOff: hasAuto && !autoBrushOn(ctx), worn: p ? p.name || `preset ${col.selectedBrushPreset + 1}` : null };
}
// The Artist out of reach this run: even your best run here wins under the retry goal (2% a try
// with Auto Retry) without more ATK or HP. Then a run is for QE, which buys the ATK and HP.
function conceptMode(ctx) {
  const a = artistOdds(ctx);
  if (!a || a.enough) return null;
  return !a.target || a.target.atk > 1 || a.target.hp > 1 ? { retry: a.target, at: a.at, label: a.label } : null;
}

// How far each currency's milestones can get in this run. A run's board is fixed at the Redraw
// (first wins only take sketches away), so this is known from the first minute: what the run makes
// outside battles, plus every remaining win on the sketches here you can beat by your best run's stats.
function runCeiling(ctx) {
  const PP = planStats(ctx);
  const runWins = ctx.state.sketchRunVictories || {};
  const known = new Map(ctx.fights.map((f) => [f.id, f.winRate]));
  const beatMemo2 = new Map();
  const canBeat = (id) => {
    if (num(runWins[id]) > 0 || SURE_IN_TIME.has(id)) return true;
    if (!beatMemo2.has(id)) beatMemo2.set(id, Math.max(known.get(id) || 0, estimateFight(PP, asFought(ctx.state, ctx.info.get(id)), ctx.universe, ctx.ta).winRate) >= 0.1);
    return beatMemo2.get(id);
  };
  const rows = [];
  for (const c of conceptList(ctx)) {
    const next = ctx.thresholds[c.milestone];
    // Well into a run its own rate says more than the last run's total.
    const eta = next !== undefined && c.earnedLog > -Infinity ? etaMinutes(ctx, c.currency, next) : null;
    const slow = ctx.runMinutes >= REAL_RUN_MIN && (eta === null || eta > 24 * 60);
    const out = nonBattleLog(ctx, c);
    if (out === Infinity && !slow) continue; // the chain gets it past Milestone 4 without battles
    let pay = -Infinity;
    const payers = [];
    for (const id of ctx.state.availableSketches || []) {
      const x = ctx.info.get(id);
      const from = num(runWins[id]);
      if (!x || from >= ctx.maxVictories) continue;
      const l = conceptRunLog(ctx, x, c.currency, from);
      if (l === -Infinity || !canBeat(id)) continue;
      pay = addLog(pay, l);
      payers.push({ id, l });
    }
    const gen = conceptGenLog(ctx, c.currency);
    const base = Math.max(c.earnedLog, slow ? -Infinity : out);
    const total = addLog(base, pay > -Infinity ? pay + gen : pay);
    const top = Math.max(c.milestone, conceptQe(ctx, total).level);
    const own = Math.max(c.milestone, conceptQe(ctx, base).level);
    rows.push({ c, top, own, total, nextLog: ctx.thresholds[top], payers: payers.sort((p, q) => q.l - p.l).slice(0, 2).map((p) => p.id) });
  }
  return rows;
}

function runCeilingItem(ctx) {
  // Done at M4 (M5 is 10^20 further) says nothing; nor does Photon or Gold Leaf with nothing here.
  const rows = runCeiling(ctx).filter((r) => (r.top > 0 || r.c.index <= 7) && !(r.top >= 4 && r.top === r.c.milestone));
  if (!rows.length) return null;
  const plan = ctx.conceptPlan ? ctx.conceptPlan.qe.per : {};
  const list = (xs) => xs.map((r) => `${r.c.currency} M${r.top}`).join(', ');
  const one = (r) => {
    const cur = r.c.currency;
    const to = r.top > r.c.milestone;
    const from = r.top > r.own && r.payers.length ? ` from ${r.payers.map((id) => sketchName(ctx, id)).join(' and ')}` : '';
    const past = r.nextLog !== undefined ? ` M${r.top + 1} needs ${fmtLog(r.nextLog)} and this run gets to about ${r.total > -Infinity ? fmtLog(r.total) : 'none'}.` : '';
    return `${cur}: ${to ? `M${r.c.milestone} now, M${r.top} still to come${from}.` : r.top ? `M${r.top}, as far as it goes this run.` : 'nothing here you can beat pays enough for M1.'}${past}`;
  };
  // Milestones a run with the guarantees above would add over this one.
  const more = rows.filter((r) => (plan[r.c.currency] || {}).level > r.top);
  const toCome = rows.filter((r) => r.top > r.c.milestone);
  const early = ctx.runMinutes < 20;
  const verdict = more.length
    ? ` With the guarantees above, a new run would reach ${more.map((r) => `${r.c.currency} M${plan[r.c.currency].level}`).join(', ')}${early ? ', so set them and Redraw now, before putting time into this one' : toCome.length ? ', but finish what is still to come here first' : ', so set them for your next Redraw'}.`
    : toCome.length ? ' Your guarantees would not do better, so this run is worth playing out.'
      : ' Nothing more to wait for on milestones: from here the run only adds QE by running.';
  ctx.weakStart = more.length && early ? more.map((r) => `${r.c.currency} M${plan[r.c.currency].level} instead of M${r.top}`).join(', ') : null;
  return { kind: more.length && (early || !toCome.length) ? 'warn' : toCome.length ? 'tip' : 'note', text: `This run tops out at ${list(rows.filter((r) => r.top > 0)) || 'no battle-paid milestones'}`,
    sub: `Known from the start, because the board is fixed when you Redraw (first wins only take sketches away). ${rows.map(one).join(' ')}${verdict}` };
}

// How the last guarantee slots were settled: what each close one saves, and the ties.
function closeNote(close, check, picks, open) {
  const saved = (r) => `${r.name} ${(check.saves[r.id] * 100).toFixed(1)}%`;
  const mine = close.filter((r) => picks.includes(r));
  const least = Math.min(...mine.map((r) => check.saves[r.id]));
  const ties = close.filter((r) => !picks.includes(r) && Math.abs(check.saves[r.id] - least) < SLOT_TIE);
  return ` The last ${open > 1 ? `${open} slots were` : 'slot was'} close, so those were fought again on top of the other picks, where you win about 5% against the Artist. ATK each saves you: ${close.slice().sort((a, b) => check.saves[b.id] - check.saves[a.id]).slice(0, 6).map(saved).join(', ')}.${ties.length ? ` About the same as what's picked: ${ties.map((r) => r.name).join(', ')}.` : ''}${close.some((r) => !picks.includes(r) && check.saves[r.id] - least >= SLOT_TIE) ? ` What you have stays unless another saves ${Math.round(SLOT_EDGE * 100)}% more.` : ''}`;
}

// Built once per analysis: "Do now" reads the Reward Booster picks it leaves on ctx.boosterPicks.
function beatEveryRun(ctx) {
  if (!ctx.everyRunItems) ctx.everyRunItems = beatEveryRunItems(ctx);
  return ctx.everyRunItems;
}
function beatEveryRunItems(ctx) {
  const u = ctx.universe;
  if (!u) return [];
  // Runs go on after the Artist is beaten, for QE: Concept milestones come first then.
  const done = Boolean(ctx.mv.currentUniverseArtistDefeated);
  const { rows, eff, payable, weights: W, measuring } = beatCandidates(ctx);
  const swapGain = !W ? FALLBACK_SWAP_GAIN : W.far ? FAR_SWAP_GAIN : W.fights ? HARD_SWAP_GAIN : SWAP_GAIN;
  const items = [];
  const sel = ctx.state.guaranteedSketchSelections || {};
  const chosenAll = new Set(Object.values(sel).flatMap((v) => (Array.isArray(v) ? v : [])));
  const paragonSlots = Math.max(1, num(ctx.fund.paragonSlots) || 3);
  // 1. Guaranteed slots, per rarity, for the next Redraw. Only sketches the game lets you pick.
  // Not guessed from stat shares (they overrate Armor early in a run): they wait for the sims.
  if (!W && measuring && !done) {
    items.push({ kind: 'meter', text: 'Guaranteed Roughs and Frames: working them out',
      sub: `Simulating each sketch against the Artist (${measuring} left, about a second a reading). They apply from your next Redraw, so nothing is lost by waiting.` });
  }
  const blocked = [];
  const guaranteePlan = [];
  // When the Artist is out of reach this run, the slots go first to what adds the most Concept
  // milestones (QE), picked one at a time on top of each other; the rest by Artist value.
  const cm = done ? { done: true } : conceptMode(ctx);
  const conceptPicks = { rough: [], framed: [] };
  const conceptWhy = new Map();
  const isSel = (r) => (Array.isArray(sel[r.rarity]) ? sel[r.rarity] : []).includes(r.id);
  const okChance = (r) => r.counts;
  const wrongIds = new Set(wrongBrushFights(ctx).map((f) => f.id));
  // A pick only pays if you beat it well before the run ends: one you can't win at half your best
  // run's ATK and HP falls only at the very end, when its rewards have little run left to help
  // with other kills (Dark Tater: 0% at half, 100% at full; Tockies: 90% at 1%).
  const best = planStats(ctx);
  const half = { ...best, attack: num(best.attack) / 2, maxHp: num(best.maxHp) / 2 };
  const soonMemo = new Map();
  const winsSoon = (r) => {
    if (!soonMemo.has(r.id)) soonMemo.set(r.id, chanceAt(ctx, half, ctx.info.get(r.id)) >= WORTH_TRY);
    return soonMemo.get(r.id);
  };
  const planQe = (ids, boosted) => conceptPlanQe(ctx, ids, boosted, done);
  const least = done ? CONCEPT_PARTIAL * 3 * USEFUL_SHARE : 1e-9; // done: 1% of the way to a ×1000 step
  if (cm) {
    const room = { rough: num(ctx.fund.roughSketches), framed: num(ctx.fund.framedSketches) };
    const cands = rows.filter((r) => (r.rarity === 'rough' || r.rarity === 'framed') && rollable(ctx, r.rarity) && okChance(r)
      && !PARAGON_CHAIN.includes(r.id) && guaranteeable(ctx, r.id, new Set()));
    // The ones you win at half your best run's ATK and HP go first; harder ones only add what
    // those can't reach.
    const soon = new Set(cands.filter(winsSoon).map((r) => r.id));
    // Between picks that reach the same milestones: one you already have, then the easiest.
    const toughness = (id) => { const s = (ctx.info.get(id) || {}).stats || {}; return lg(s.maxHp) + lg(s.attack); };
    const better = (x, y) => (isSel(x) !== isSel(y) ? isSel(x) : toughness(x.id) < toughness(y.id));
    const set = [];
    let now = planQe(set);
    const grow = (from) => {
      for (;;) {
        let top = null;
        for (const r of from) {
          if (set.includes(r.id) || conceptPicks[r.rarity].length >= room[r.rarity]) continue;
          const t = planQe([...set, r.id]);
          if (t.qe > now.qe + least && (!top || t.qe > top.t.qe + 1e-9 || (Math.abs(t.qe - top.t.qe) <= 1e-9 && better(r, top.r)))) top = { r, t };
        }
        if (!top) break;
        conceptPicks[top.r.rarity].push(top.r);
        set.push(top.r.id);
        now = top.t;
      }
    };
    const clear = () => { set.length = 0; conceptPicks.rough = []; conceptPicks.framed = []; now = planQe(set); };
    const easy = cands.filter((r) => soon.has(r.id));
    // The set you have now stays as long as nothing reaches a milestone more.
    grow(easy); grow(cands);
    const bestQe = now.qe;
    clear();
    grow(easy.filter(isSel));
    // One that falls short is topped up first, so a single missing sketch is a single swap.
    if (now.qe < bestQe - (done ? 0.1 : 1e-9)) { grow(easy); grow(cands); }
    if (now.qe < bestQe - (done ? 0.1 : 1e-9)) { clear(); grow(easy); grow(cands); }
    // Drop picks the later ones made needless, then say what each one is for.
    for (const id of set.slice()) {
      const without = planQe(set.filter((x) => x !== id));
      if (without.qe < now.qe - least) continue;
      set.splice(set.indexOf(id), 1);
      for (const k of ['rough', 'framed']) conceptPicks[k] = conceptPicks[k].filter((r) => r.id !== id);
    }
    now = planQe(set);
    for (const id of set) {
      const without = planQe(set.filter((x) => x !== id));
      conceptWhy.set(id, Object.entries(now.per).filter(([cur, p]) => p.level > without.per[cur].level).map(([cur, p]) => `${cur} M${p.level}`));
      if (!conceptWhy.get(id).length) {
        const [cur, p] = Object.entries(now.per).map(([k, v]) => [k, v, v.part - without.per[k].part]).sort((x, y) => y[2] - x[2])[0];
        conceptWhy.set(id, [`toward ${cur} M${p.level + 1}`]);
      }
    }
    ctx.conceptPlan = { ids: set, qe: now, mode: cm };
  }
  if (done) {
    items.push({ kind: 'note', text: 'You have beaten the Artist here, so these picks are for max QE',
      sub: `Slots go first to the sketches that reach the most Concept milestones by about halfway through a run (each step from M2 is ×1000 QE or more, and every Redraw starts most of them over from M0). The rest go to stats, to beat more sketches: each new Glossary entry raises QE too.` });
  } else if (cm) {
    const reach = cm.retry ? `${multText(cm.retry)} of ${cm.label} (ATK ${fmt(cm.at.atk)}, HP ${fmt(cm.at.hp)}) for about ${oddsText(cm.retry.winRate)} a try` : `far more than ${cm.label}`;
    items.push({ kind: 'note', text: `This run is for QE: the Artist needs more than ${cm.label === 'this run' ? 'this run has' : cm.label}`,
      sub: `Beating it takes ${reach}, which comes from QE skills. So guarantees, boosters and the kill plan go first for Concept milestones (each step from M2 is ×1000 QE, and every Redraw starts them over from M0), then for the Artist.` });
  }
  for (const [rar, label] of (!W && measuring && !cm ? [] : [['rough', 'Roughs'], ['framed', 'Frames']])) {
    const slots = num(ctx.fund[`${rar}Sketches`]);
    if (!slots || !rollable(ctx, rar)) continue;
    // Ranked by worth, with a head start for the ones you have: a swap has to be worth it.
    // A late one (see winsSoon) counts at LATE_SHARE of its worth; the tool payer keeps its slot.
    const late = (r) => !r.toolSource && !winsSoon(r);
    const worth = (r) => r.value * (late(r) ? LATE_SHARE : 1);
    const edge = (r) => worth(r) + (isSel(r) ? swapGain : 0);
    const pool = rows.filter((r) => r.rarity === rar && (okChance(r) || r.toolSource)).sort((a, b) => edge(b) - edge(a));
    const pickText = (p) => {
      if (!late(p)) return rowText(p);
      const t = rowText(p);
      return t.endsWith(')') ? `${t.slice(0, -1)}, late in a run: counts half)` : `${t} (late in a run: counts half)`;
    };
    // Said only when it changed the picks: a late sketch that would have made the cut on full worth.
    const byFull = pool.slice().sort((a, b) => (b.value + (isSel(b) ? swapGain : 0)) - (a.value + (isSel(a) ? swapGain : 0)));
    const lateCut = !W && measuring ? [] : byFull.slice(0, slots).filter(late);
    const picks = [...conceptPicks[rar]];
    let used = picks.length;
    const chosen = new Set([...chosenAll, ...picks.map((p) => p.id)]);
    // Close calls for the last slots are fought again on top of the sure picks (see slotCheck).
    let check = null, close = [], open = 0;
    let ranked = pool;
    if (W && !W.fights && W.sk && !(!W && measuring)) {
      const free = slots - used;
      const list = pool.filter((r) => !picks.includes(r) && !r.toolSource && !PARAGON_CHAIN.includes(r.id) && guaranteeable(ctx, r.id, chosen)).sort((a, b) => worth(b) - worth(a));
      const fixed = pool.some((r) => !picks.includes(r) && (r.toolSource || (PARAGON_CHAIN.includes(r.id) && guaranteeable(ctx, r.id, chosen))));
      if (!fixed && free > 0 && list.length > free) {
        const sure = list.filter((r, i) => i < free && worth(r) >= worth(list[free]) + SWAP_GAIN);
        open = free - sure.length;
        const rest = list.filter((r) => !sure.includes(r));
        close = rest.filter((r, i) => isSel(r) || (i < 8 && worth(r) >= worth(list[free - 1]) - SWAP_GAIN));
        if (open && close.length > open) {
          check = slotCheck(ctx, W, eff, [...picks, ...sure], close);
          // Until it is done, what you have stays.
          const saves = (r) => (check.done ? check.saves[r.id] * (late(r) ? LATE_SHARE : 1) + (isSel(r) ? SLOT_EDGE : 0) : worth(r) + (isSel(r) ? 1e3 : 0));
          close.sort((a, b) => saves(b) - saves(a));
          ranked = [...sure, ...close, ...pool.filter((r) => !sure.includes(r) && !close.includes(r))];
        }
      }
    }
    for (const r of !W && measuring ? [] : ranked) {
      if (picks.includes(r)) continue;
      if (!guaranteeable(ctx, r.id, chosen)) { blocked.push(r); continue; }
      const cost = PARAGON_CHAIN.includes(r.id) ? paragonSlots : 1;
      if (used + cost > slots) continue;
      picks.push(r);
      chosen.add(r.id);
      used += cost;
    }
    const cur = Array.isArray(sel[rar]) ? sel[rar] : [];
    // Slots nothing better fills keep what you have there now.
    const kept = [];
    for (const id of cur) {
      if (used >= slots) break;
      if (chosen.has(id) && picks.some((p) => p.id === id)) continue;
      const cost = PARAGON_CHAIN.includes(id) ? paragonSlots : 1;
      if (used + cost > slots) continue;
      kept.push(id);
      used += cost;
    }
    const want = new Set([...picks.map((p) => p.id), ...kept]);
    guaranteePlan.push({ rar, ids: [...want] });
    const add = picks.filter((p) => !cur.includes(p.id));
    const slotNote = !check ? '' : !check.done ? ` Still comparing the closest ones for the last ${open > 1 ? `${open} slots` : 'slot'}, so what you have stays for now.` : closeNote(close, check, picks, open);
    const drop = cur.filter((id) => !want.has(id)).map((id) => sketchName(ctx, id));
    items.push({ kind: add.length ? 'do' : 'ok',
      text: add.length ? `Guaranteed ${label} (${slots}): add ${add.map((p) => p.name).join(', ')}` : `Guaranteed ${label} (${slots}): already right`,
      sub: `${drop.length ? `Drop ${drop.join(', ')}. ` : ''}The ${slots}: ${[...picks.map((p) => (conceptWhy.has(p.id) ? `${p.name} (for QE: ${conceptWhy.get(p.id).join(', ')})` : pickText(p))), ...kept.map((id) => `${sketchName(ctx, id)} (${done && !W && measuring ? 'keep for now' : 'keep: nothing better you can guarantee'})`)].join('; ')}. ${conceptPicks[rar].length ? 'The QE picks count a full run of their wins, together. ' : ''}${conceptPicks[rar].some((p) => wrongIds.has(p.id)) ? `${conceptPicks[rar].filter((p) => wrongIds.has(p.id)).map((p) => p.name).join(' and ')} ${conceptPicks[rar].filter((p) => wrongIds.has(p.id)).length > 1 ? 'pay' : 'pays'} that only with your reward presets in the order Brushes › Presets shows (see Do now). ` : ''}${done ? (!W && measuring ? `The others stay as they are while ${measuring} sketches are measured (a few minutes).` : W ? `The others are ranked by how much a full run of their rewards adds to your chance ${measuredBy(W)}.` : 'The others are ranked by ATK, Min and Max Damage, HP and Armor.') : weightsNote(W, measuring)}${lateCut.length ? ` ${lateCut.map((r) => r.name).join(' and ')} ${lateCut.length > 1 ? 'count' : 'counts'} half: you win under 5% against ${lateCut.length > 1 ? 'them' : 'it'} at half your best run's ATK and HP, so ${lateCut.length > 1 ? 'they fall' : 'it falls'} only at the end of a run, with little run left for the rewards to help other kills.` : ''} ${slotNote ? `${slotNote.trim()} ` : ''}Once set, these stay: a change is only suggested for another milestone${W ? ` or ${Math.round(swapGain * 100)}+ points${check ? `, or ${Math.round(SLOT_EDGE * 100)}% less ATK in a close call` : ''}` : ''}. Only sketches beaten in this universe can be guaranteed; the picks apply from your next Redraw.` });
  }
  const ceiling = runCeilingItem(ctx);
  if (ceiling) items.push(ceiling);
  // Worth guaranteeing but not allowed yet.
  const para = blocked.filter((r) => PARAGON_CHAIN.includes(r.id));
  const fresh = blocked.filter((r) => !PARAGON_CHAIN.includes(r.id) && r.statValue > 0).sort((x, y) => y.value - x.value).slice(0, 6);
  if (fresh.length) {
    items.push({ kind: 'tip', text: `Beat once to make guaranteeable: ${fresh.map((r) => r.name).join(', ')}`,
      sub: `You can only guarantee sketches already beaten in this universe. When one of these spawns, give it a first win (the kill plan counts new Glossary entries): ${fresh.map(rowText).join('; ')}.` });
  }
  // For QE: ones you can beat but not guarantee yet that pay more of a scarce currency than anything
  // you can guarantee (Mega Pan's Acrylic).
  if (done) {
    const able = rows.filter((r) => (r.rarity === 'rough' || r.rarity === 'framed') && rollable(ctx, r.rarity) && okChance(r) && !PARAGON_CHAIN.includes(r.id));
    const pays = new Map();
    for (const c of conceptList(ctx).filter((x) => x.index >= 6)) {
      const payOf = (r) => conceptRunLog(ctx, ctx.info.get(r.id), c.currency, 0, true);
      const top = able.filter((r) => guaranteeable(ctx, r.id, new Set())).reduce((m, r) => Math.max(m, payOf(r)), -Infinity);
      for (const r of able) if (!guaranteeable(ctx, r.id, new Set()) && payOf(r) > top) pays.set(r.id, [...(pays.get(r.id) || []), c.currency]);
    }
    if (pays.size) {
      const names = [...pays].map(([id, curs]) => `${sketchName(ctx, id)} (${curs.join(', ')})`);
      items.push({ kind: 'tip', text: `Beat once for better QE guarantees: ${names.join(', ')}`,
        sub: 'Each pays more of that currency than any sketch you can guarantee now, and you win at least 5% of fights at your best run\'s stats. One win here puts it in your Glossary; then you can guarantee it.' });
    }
  }
  // While a run is for QE: ones not beaten here yet that would take a milestone further on top of
  // the guarantees above (Poison Dart Frog: Coffee M3).
  if (cm && !done) {
    const planned = guaranteePlan.flatMap((g) => g.ids);
    const now = planQe(planned);
    const better = rows.filter((r) => (r.rarity === 'rough' || r.rarity === 'framed') && num(ctx.fund[`${r.rarity}Sketches`]) > 0 && rollable(ctx, r.rarity) && okChance(r)
      && !PARAGON_CHAIN.includes(r.id) && !guaranteeable(ctx, r.id, new Set())).map((r) => {
      const t = planQe([...planned, r.id]);
      return { r, qe: t.qe - now.qe, up: Object.entries(t.per).filter(([cur, p]) => p.level > now.per[cur].level).map(([cur, p]) => `${cur} M${p.level}`) };
    }).filter((x) => x.up.length && x.qe > 1e-9).sort((x, y) => y.qe - x.qe).slice(0, 4);
    if (better.length) {
      const board = new Set(ctx.state.availableSketches || []);
      const here = better.filter((x) => board.has(x.r.id));
      items.push({ kind: here.length ? 'do' : 'tip', text: `Beat once for better QE guarantees: ${better.map((x) => `${x.r.name} (${x.up.join(', ')})`).join(', ')}`,
        sub: `${here.length ? `On this run's board now: ${here.map((x) => `${x.r.name}${SURE_IN_TIME.has(x.r.id) ? ' (slow, but always beatable: leave it on auto-retry)' : ''}`).join(', ')}. ` : ''}One win in this universe lets you guarantee it, and a full run of its wins then reaches that milestone, which your guarantees above don't.` });
    }
  }
  for (const r of para) {
    const st = skillState(ctx, 'archive-paragon-guarantee');
    items.push({ kind: 'locked', text: `${r.name} can't be guaranteed yet`,
      sub: `Paragons need the Paragon Attainment skill${st ? ` (${fmtLog(st.costLog)} QE${st.locked ? `; ${st.locked}` : ''})` : ''}, and then take ${paragonSlots} ${r.rarity === 'rough' ? 'Rough' : 'Frame'} slots (2 with Paragon Efficiency, 1 with Paragon Singularity). Until then, beat it whenever it spawns: ${rowText(r)}.` });
  }
  // 2. Reward Boosters: picked from the sketches sure to be on the board, so they can go on before
  // the first win (only wins after the boost count): the guaranteed ones, and the Scraps, which
  // all spawn every Redraw unless the universe lowers their chance or retires maxed sketches.
  if (ctx.state.rewardBoosterUnlocked) {
    const uses = 1 + num(ctx.fund.rewardBoosterUses);
    const now = [...(ctx.state.boostedSketchIds || [])];
    const runWins = ctx.state.sketchRunVictories || {};
    const cons = u.constraints || {};
    const ok = (r) => r.rarity === 'scrap' || r.rarity === 'rough' || (r.rarity === 'framed' && num(ctx.fund.boosterFramed) > 0);
    const pct = Math.round(num(ctx.fund.rewardBoosterEffect) || 50);
    const scraps = rows.filter((r) => r.rarity === 'scrap').map((r) => r.id);
    const sureScraps = (cons.scrapRarityChance ?? 100) >= 100 && !cons.retireMaxedSketches ? scraps : asList(sel.scrap);
    const board = new Set(ctx.state.availableSketches || []);
    const guaranteed = asList(ctx.state.guaranteedSketchIds);
    const beatable = new Set(rows.filter((r) => r.counts).map((r) => r.id));
    const thisRun = [...new Set([...guaranteed, ...scraps.filter((id) => board.has(id))])].filter((id) => beatable.has(id));
    const planned = [...new Set([...guaranteePlan.flatMap((g) => g.ids), ...sureScraps])].filter((id) => beatable.has(id));
    // With the Artist out of reach, a boost goes where +${pct}% crosses a Concept milestone first.
    // One you only beat at the end of a run counts for less, as for the guarantees.
    const pickFrom = (ids) => {
      const base = ctx.conceptPlan ? planQe(ids).qe : 0;
      const worth = (r) => (r.statValue + (ctx.conceptPlan ? (planQe(ids, new Set([r.id])).qe - base) * CONCEPT_PTS : 0)) * (winsSoon(r) ? 1 : LATE_SHARE);
      return rows.filter((r) => ids.includes(r.id) && ok(r)).map((r) => ({ r, w: worth(r) }))
        .filter((x) => x.w > 0).sort((x, y) => y.w - x.w).slice(0, uses).map((x) => x.r);
    };
    // A boost can't be taken back, so no picks from the stand-in values while the sims run.
    const waiting = !W && measuring;
    ctx.boosterWait = waiting ? measuring : 0;
    const picks = waiting ? [] : pickFrom(thisRun);
    const next = waiting ? [] : pickFrom(planned);
    ctx.boosterPicks = picks;
    if (waiting) {
      items.push({ kind: 'meter', text: 'Reward Boosters: working them out',
        sub: `Simulating each sketch against the Artist (${measuring} left, about a second a reading). A boost can't be moved once it's on, so hold it until the picks show here.` });
    } else if (picks.length) {
      const state = (p) => now.includes(p.id) ? 'boosted' : runWins[p.id] > 0 ? `beaten ${runWins[p.id]}× unboosted` : 'not beaten yet';
      const right = picks.every((p) => now.includes(p.id));
      const canAct = now.length < uses && picks.some((p) => !now.includes(p.id) && num(runWins[p.id]) < ctx.maxVictories);
      const sure = new Set([...guaranteed, ...sureScraps]);
      const changes = next.length && next.map((p) => p.id).join() !== picks.map((p) => p.id).join();
      const others = now.filter((id) => !picks.some((p) => p.id === id));
      items.push({ kind: right ? 'ok' : canAct ? 'do' : 'note', text: `Reward Boosters, ${picks.every((p) => sure.has(p.id)) ? 'every' : 'this'} run: ${picks.map((p) => p.name).join(' and ')}`,
        sub: `+${pct}% on their rewards. Boost them at the start of the run, before their first win: only wins after it count. Of your Scraps and guaranteed sketches, they are worth the most ${done ? 'for QE, then for stats' : 'against the Artist'}: ${picks.map(rowText).join('; ')}. This run: ${picks.map((p) => `${p.name} ${state(p)}`).join(', ')}${others.length ? `; ${now.length >= uses ? 'boosters already used' : 'also used'} on ${others.map((id) => sketchName(ctx, id)).join(' and ')}` : ''}.${changes ? ` From next run: ${next.map((p) => p.name).join(' and ')}.` : ''}` });
    } else if (next.length) {
      items.push({ kind: 'tip', text: `Reward Boosters, from next run: ${next.map((p) => p.name).join(' and ')}`,
        sub: `+${pct}% on their rewards; boost them before their first win. Nothing sure to be on this run's board is worth a boost.` });
    }
  }
  // 2a. Meditation (worked out with the Artist target in "Goal"). Buffs last until you meditate
  // again, Redraws included, so it is done once the buffs on are from the pick.
  if (ctx.meditationItem) {
    const { md, ...item } = ctx.meditationItem;
    const buffs = asList(ctx.state.activeMeditationBuffs).filter((b) => b && b.stat);
    const onPick = md.name && ctx.state.meditationSketchId === md.id;
    const good = new Set(Object.keys(md.gain).filter((k) => md.gain[k] > 0.002));
    const have = buffs.filter((b) => good.has(b.stat));
    // What the buffs on now are worth (a gold result's gain, by how strong each is) against what
    // meditating on the pick gives on average: a new one replaces them, so it has to be better.
    const worthNow = have.reduce((n, b) => n + md.gain[b.stat] * Math.max(0, num(b.multiplier) - 1) / (md.gold - 1), 0);
    const keep = have.length > 0 && worthNow >= (md.ev || 0);
    const kind = md.unmeasured ? 'meter' : keep ? 'ok' : !buffs.length || !onPick ? 'do' : have.length ? 'ok' : 'tip';
    const now = !buffs.length ? 'You have no meditation buffs on.'
      : `On now${ctx.state.meditationSketchId ? ` (from ${sketchName(ctx, ctx.state.meditationSketchId)})` : ''}: ${buffs.map((b) => `${camelWords(b.stat)} ×${Number(num(b.multiplier).toPrecision(3))}`).join(', ')}.${kind === 'tip' ? ' None of them is one that helps; meditating again could roll better.' : ''}`;
    const pts = (x) => `${(x * 100).toFixed(1)} pts`;
    if (md.unmeasured) {
      items.push({ kind, text: 'Meditate: working out the best sketch', sub: `${now} Simulating ${md.unmeasured} more stats against the Artist; the pick shows once all are done, usually within a few minutes.` });
    } else {
      const compare = have.length ? ` Those are worth about +${pts(worthNow)} a try; ${md.name || 'a new one'} gives +${pts(md.ev || 0)} on average with gold results.` : '';
      items.push({ ...item, kind, text: keep ? 'Meditation: keep the buffs you have' : kind === 'ok' ? `Meditation: on ${md.name}, good` : item.text,
        sub: `${now}${compare}${keep ? ' Meditating again would replace them.' : ''} ${item.sub}` });
    }
  }
  // 2b. Precise Eraser: the sketch that half HP makes beatable and is worth the most.
  if (ctx.state.preciseEraserUnlocked) {
    const uses = 1 + num(ctx.fund.preciseEraserUses);
    const div = eraserDiv(ctx.state);
    const erased = asList(ctx.state.erasedSketchIds);
    const here = new Set(ctx.state.availableSketches || []);
    const runWins = ctx.state.sketchRunVictories || {};
    // What erasing adds: the sketch's worth times the win chance it gains (to 90%+, the kill plan
    // takes it this run). Only this run's sketches: the erased list and the uses reset at Redraw.
    const lift = (r) => r.value * (Math.min(1, r.erasedChance || 0) - r.chance);
    const opts = rows.filter((r) => r.erasedChance >= BEATABLE && r.value > 0 && lift(r) > 0.01).sort((x, y) => lift(y) - lift(x));
    const inRun = opts.filter((r) => here.has(r.id) && !erased.includes(r.id) && !(runWins[r.id] > 0));
    const pct = (x) => `${Math.round(x * 100)}%`;
    const why = (r) => `${r.name}: ${pct(r.chance)} → ${pct(r.erasedChance)} at your best run's stats${r.winPts != null ? `, its run of rewards +${Math.round(r.winPts * 100)} pts ${measuredBy(W)}` : ''}${r.isNew ? ', and a first win puts it in your Glossary so you can guarantee it' : ''}`;
    const nowPick = inRun[0];
    const left = uses - erased.length;
    const elsewhere = opts.filter((r) => !here.has(r.id)).slice(0, 3);
    const later = elsewhere.length ? ` In later runs, when they spawn: ${elsewhere.map((r) => `${r.name} (${pct(r.chance)} → ${pct(r.erasedChance)})`).join(', ')}.` : '';
    if (left > 0 && nowPick) {
      items.push({ kind: 'do', text: `Precise Eraser (${uses} a run): erase ${nowPick.name}`,
        sub: `It halves its HP for the whole run (÷${div.toFixed(2)}). ${why(nowPick)}${nowPick.chance < 0.9 && nowPick.erasedChance >= 0.9 ? '; at 90%+ the kill plan can take it this run' : ''}.${inRun[1] ? ` Next best here: ${inRun[1].name} (${pct(inRun[1].chance)} → ${pct(inRun[1].erasedChance)}).` : ''} Uses don't carry over: the erased list resets at every Redraw.${later}` });
    } else if (erased.length) {
      items.push({ kind: 'ok', text: `Precise Eraser: used on ${erased.map((id) => sketchName(ctx, id)).join(', ')}`,
        sub: `Erasing halves a sketch's HP for the whole run (÷${div.toFixed(2)}); it resets at every Redraw.${later}` });
    } else if (opts.length) {
      items.push({ kind: 'note', text: 'Precise Eraser: nothing in this run needs it',
        sub: `Erasing halves a sketch's HP for the whole run (÷${div.toFixed(2)}), but nothing unbeaten in this run gains enough from it.${later}` });
    }
  }
  // 3. The Shop, during the run: levels reset at every Redraw.
  const levels = ctx.state.shopLevels || {};
  const held = ctx.state.currencies || {};
  const auto = ctx.state.autoBuyEnabled || {};
  const ups = (ctx.data.shopUpgrades || []).filter((x) => BEAT_W[x.stat] && effectWorksIn(u, `reward:${x.currency}`));
  const shopRows = [];
  const dead = [];
  for (const up of ups) {
    if (!payable.has(up.currency)) { dead.push(`${statWord(up.stat)} (${up.currency})`); continue; }
    const L = num(levels[up.id]);
    const costLog = Math.log10(up.baseCost) + L * Math.log10(up.costMultiplier);
    shopRows.push(`${statWord(up.stat)} (${up.currency}) lv ${L}, ×${(1 + up.perLevel * L).toFixed(2)}, next ${fmtLog(costLog)} of ${fmtLog(lg(held[up.currency]))}${auto[up.id] ? '' : ', auto-buy off'}`);
  }
  if (shopRows.length) {
    const off = ups.filter((x) => payable.has(x.currency) && !auto[x.id]).length;
    items.push({ kind: off ? 'do' : 'ok', text: off ? 'Shop: turn on auto-buy for the ATK and HP upgrades' : 'Shop: ATK and HP upgrades are on auto-buy',
      sub: `Levels and tools reset at every Redraw, so they are bought during the run. ${shopRows.join(' · ')}.${dead.length ? ` ${dead.join(', ')}: no sketch you can beat pays for it yet.` : ''}` });
  }
  // 4. Brushes while the run still buys Shop levels: the reward brush worth the most ATK/HP.
  const t = artistTool(ctx);
  if (!(t && t.haveLog < t.costLog)) {
    const best = [];
    for (const up of ups.filter((x) => payable.has(x.currency))) {
      const bb = bestBrushFor(usableBrushes(ctx), `reward:${up.currency}`);
      if (!bb || !(up.costMultiplier > 1)) continue;
      const L = num(levels[up.id]);
      const extra = Math.log(bb.value) / Math.log(up.costMultiplier);
      best.push({ cur: up.currency, stat: up.stat, gain: (1 + up.perLevel * (L + extra)) / (1 + up.perLevel * L), brush: bb });
    }
    best.sort((a, b) => BEAT_W[b.stat] * Math.log(b.gain) - BEAT_W[a.stat] * Math.log(a.gain));
    // The game puts on a reward preset for each fight on its own, so a manual swap is only
    // worth asking for when it buys a lot: +25% ATK or HP or more.
    if (best.length && best[0].gain >= 1.25) {
      const [top, ...rest] = best.slice(0, 3);
      const pctOf = (b) => `+${((b.gain - 1) * 100).toFixed(0)}% ${statWord(b.stat)}`;
      items.push({ kind: 'tip', text: `While the Shop is still buying: wear your ${top.cur} reward brush (×${fmt(top.brush.value)})`,
        sub: `That much more ${top.cur} buys ${pctOf(top)} from the Shop this run (${brushWhere(ctx, top.brush.brush.id)}).${rest.length ? ` Next best: ${rest.map((b) => `${b.cur} ×${fmt(b.brush.value)} (${pctOf(b)})`).join(', ')}.` : ''} The game loads a reward preset for each fight on its own, so this one stays on only while you fight sketches that don't switch it. Once Shop buying stalls, go back to your QE brushes (Brushes tab).` });
    }
  }
  // 5. When to Redraw while playing actively (the kill plan is shown right after this section).
  try {
    const tl = artistTool(ctx);
    const sc = softcapText(ctx, activeSoftcapTarget(ctx), tl && tl.haveLog < tl.costLog ? { cur: tl.cur } : null);
    items.push({ kind: 'step', text: sc.text, sub: sc.sub });
  } catch { /* shown without it */ }
  return items;
}

// Between runs only QE carries over: skills that raise ATK or HP, and the reward skills for the
// currencies the Shop's ATK and HP upgrades cost.
function beatGrow(ctx) {
  const u = ctx.universe;
  if (!u || ctx.mv.currentUniverseArtistDefeated) return [];
  const items = [];
  for (const sk of (ctx.data.skills || []).filter((x) => /^\+\d+% (ATK|HP)$/.test(x.description || ''))) {
    const st = skillState(ctx, sk.id);
    if (!st) continue;
    const atk = /ATK/.test(sk.description);
    const inc = atk ? num(ctx.fund.attackIncrease) : num(ctx.fund.hpIncrease);
    const gain = Number((sk.description.match(/\d+/) || [0])[0]) / (100 + inc) * 100;
    items.push({ kind: st.maxed ? 'have' : st.locked ? 'locked' : st.costLog <= ctx.quintessenceLog ? 'do' : 'meter',
      text: `${sk.name}: ${st.level}/${sk.maxLevel}${st.maxed ? ' (maxed)' : ''}`,
      sub: st.maxed ? sk.description : `Next level ${fmtLog(st.costLog)} QE (you have ${fmtLog(ctx.quintessenceLog)}) for +${gain.toFixed(1)}% ${atk ? 'ATK' : 'HP'}; each level after costs ×${fmt(Math.pow(10, sk.costMultLog10))} more.${st.locked ? ` Locked: ${st.locked}.` : ''}` });
  }
  const { payable } = beatCandidates(ctx);
  const curs = [...new Set((ctx.data.shopUpgrades || []).filter((x) => BEAT_W[x.stat] && payable.has(x.currency) && effectWorksIn(u, `reward:${x.currency}`)).map((x) => x.currency))];
  const qe = [];
  for (const c of curs) for (const n of [`${c} Resonance`, `${c} Mastery`]) {
    const sk = (ctx.data.skills || []).find((x) => x.name === n);
    const st = sk && skillState(ctx, sk.id);
    if (st && !st.maxed && !st.locked) qe.push({ name: n, level: st.level, costLog: st.costLog });
  }
  qe.sort((a, b) => a.costLog - b.costLog);
  if (qe.length) {
    items.push({ kind: qe[0].costLog <= ctx.quintessenceLog ? 'do' : 'tip', text: `Spend QE on ${curs.join(', ')} rewards`,
      sub: `More of those in each run buys more Shop ATK and HP during it. Cheapest next: ${qe.slice(0, 4).map((q) => `${q.name} ${q.level + 1} (${fmtLog(q.costLog)} QE)`).join(', ')}. Resonance raises the reward exponent, so it compounds.` });
  }
  return items;
}

function beatLater(ctx) {
  const u = ctx.universe;
  if (!u || ctx.mv.currentUniverseArtistDefeated) return [];
  const { rows } = beatCandidates(ctx);
  // Its odds are at your best run's stats (what a run is built toward); the kill plan's are at your
  // stats now, so both are given here to keep the two tabs' numbers from looking like they disagree.
  const known = new Map(ctx.fights.map((f) => [f.id, f.winRate]));
  const nowChance = (r) => (known.has(r.id) ? known.get(r.id) : ctx.info.has(r.id) ? estimateFight(ctx.P, asFought(ctx.state, ctx.info.get(r.id)), ctx.universe, ctx.ta).winRate : null);
  return rows.filter((r) => !r.counts && r.statValue > 0).sort((a, b) => b.statValue - a.statValue).slice(0, 6)
    .map((r) => {
      const now = nowChance(r);
      const nowText = now === null || Math.round(now * 100) === Math.round(r.chance * 100) ? '' : ` (${Math.round(now * 100)}% with your stats now)`;
      return { kind: 'locked', text: `${r.name} (${r.rarity}): ${Math.round(r.chance * 100)}% at your best run's stats${nowText}`,
        sub: `${gainsText(r.gains)}${r.isNew ? ', new to your Glossary' : ''}. Left out of the plan until a run can beat it ${Math.round(WORTH_TRY * 100)}% of the time.` };
    });
}

// What the Beat tab's kill plan (killplan.js) needs from the save: your win chance on every
// sketch not beaten yet, and, while the Artist tool is still to buy, what one win and a maxed
// sketch would pay toward it (with your best brush for that currency on).
function killPlanInputs(state, data, history = []) {
  const ctx = buildContext(state, data, Date.now(), history);
  ctx.history = history;
  const wins = state.sketchRunVictories || {};
  const ids = (state.availableSketches || []).filter((id) => ctx.info.has(id) && !((wins[id] || 0) > 0));
  const known = new Map(ctx.fights.map((f) => [f.id, f.winRate]));
  const chances = {};
  for (const id of ids) chances[id] = known.has(id) ? known.get(id) : estimateFight(ctx.P, asFought(state, ctx.info.get(id)), ctx.universe, ctx.ta).winRate;
  let tool = null;
  const t = artistTool(ctx);
  if (t && t.haveLog < t.costLog) {
    const gapLog = t.costLog + Math.log10(1 - Math.pow(10, t.haveLog - t.costLog));
    const key = `reward:${t.cur}`;
    const bb = bestBrushFor(usableBrushes(ctx), key);
    const onNow = Number(ctx.equippedEffects[key]) || 1;
    // The game puts on a reward preset for each fight by itself (fightSlot); a swap by hand is only
    // asked for when it pays the tool currency 10× or more over that.
    const d = Number(ctx.fund.rewardDecay) || 1;
    const perWin = 1 + Math.max(0, Number(ctx.fund.extraVictoriesPerWin) || 0);
    const pay = {};
    let swap = false;
    for (const id of ids) {
      const x = ctx.info.get(id);
      let perLog = rewardLog(ctx, x, t.cur);
      if (perLog === -Infinity) continue;
      perLog += autoBrushLog(ctx, x, t.cur) - Math.log10(onNow);
      const adj = bb ? Math.log10(bb.value) - autoBrushLog(ctx, x, t.cur) : 0;
      if (adj >= 1) { perLog += adj; swap = true; }
      pay[id] = { winLog: perLog + Math.log10(decaySum(perWin, d)), totalLog: perLog + Math.log10(decaySum(ctx.maxVictories, d)) };
    }
    tool = { cur: t.cur, gapLog, pay, brush: swap ? bb.value : null };
  }
  // The same worth the Beat tab uses: what each sketch's run of rewards does to your Artist odds,
  // plus a new Glossary entry; the kill plan falls back to its own stat shares without it.
  let values = null;
  try {
    const bc = beatCandidates(ctx);
    if (bc.weights) {
      values = { pts: {}, perAtkHp: bc.weights.perAtkHp, left: bc.measuring, against: measuredBy(bc.weights) };
      for (const r of bc.rows) if (r.measured) values.pts[r.id] = Math.max(0, r.winPts);
    }
  } catch { /* kill plan uses its own values */ }
  // Concept milestones this run (QE), on top: in the same points.
  // With a brush swap where the default preset leaves milestone progress behind: the plan counts
  // the swapped worth and its rows say which preset to wear (unbeaten ones, and beaten ones still
  // being farmed to Max Victories).
  const concepts = {};
  const swaps = {};
  try {
    const farming = (state.availableSketches || []).filter((id) => ctx.info.has(id) && (wins[id] || 0) > 0 && (wins[id] || 0) < ctx.maxVictories);
    for (const id of [...ids, ...farming]) {
      let c = null;
      try { const s = brushSwap(ctx, id); if (s) { swaps[id] = s; c = s.c; } } catch { /* the default brush */ }
      if (!ids.includes(id)) continue;
      if (!c) c = conceptNow(ctx, id);
      if (c.pts > 0) concepts[id] = c;
    }
  } catch { /* without them */ }
  let softcap = null;
  try { softcap = activeSoftcapTarget(ctx); } catch { /* shown without it */ }
  const cfg = state.autoRedrawConfig || {};
  if (softcap) softcap.autoRedraw = (ctx.mv.firstClearPerkIds || []).includes('auto-redraw') ? { on: Boolean(cfg.enabled && cfg.softcapEnabled), tier: Number(cfg.softcapTier) || null } : null;
  // Roughly how many times your current ATK and HP a sketch you can't beat takes; null when even
  // 100× doesn't do it (it needs something else, such as an immunity). Late in a universe your best
  // run can be 30× or more of your stats early in a run, so 30× alone would call those unbeatable.
  const need = (id) => {
    for (const m of [1.5, 2, 3, 5, 10, 30, 100]) {
      const P = { ...ctx.P, attack: num(ctx.P.attack) * m, maxHp: num(ctx.P.maxHp) * m };
      if (estimateFight(P, asFought(state, ctx.info.get(id)), ctx.universe, ctx.ta).winRate >= 0.1) return m;
    }
    return null;
  };
  let brushes = null;
  try { brushes = brushState(ctx); } catch { /* not shown */ }
  return { chances, tool, values, concepts, swaps, brushes, need, growth: runGrowth(ctx), softcap: artistSoftcapText(ctx) || softcapText(ctx, softcap, tool) };
}

// What a sketch's full run of rewards adds to this run's ATK and HP, on top of `added` (battle ATK
// and HP the plan's earlier kills bring): { atk, hp } multiples and what they are worth in points.
// The Artist scores alone can't say: they start from your best run's stats, so the sketches a run
// needs to get there (Chunky Norris took HP from 0.9M to 17M) hardly move them and looked like junk.
const GROW_ATK = 0.3, GROW_HP = 0.15; // points per ×10 of ATK and of HP
function runGrowth(ctx) {
  const base = (k) => num(((ctx.data.statTable || []).find((r) => r.key === k) || {}).base);
  const mult = num(((ctx.universe && ctx.universe.constraints) || {}).statRewardMultiplier) || 1;
  const eff = decaySum(ctx.maxVictories || 190, Number(ctx.fund.rewardDecay) || 1) * mult;
  const best = planStats(ctx);
  const now = {}, floor = {};
  for (const k of ['attack', 'maxHp']) {
    now[k] = Math.max(1, base(k) + num((ctx.state.battleStats || {})[k]));
    // Early in a run anything multiplies next to nothing; count from 5% of what your best run had.
    floor[k] = 0.05 * now[k] * Math.max(1, num(best[k]) / Math.max(1, num(ctx.P[k])));
  }
  return (id, added = {}) => {
    const x = ctx.info.get(id);
    const by = (k) => (x.statRewards || []).filter((r) => r.stat === k && r.amount > 0).reduce((t, r) => t + r.amount * eff, 0);
    const gain = { attack: by('attack'), maxHp: by('maxHp') };
    const rise = (k, from) => Math.log10(1 + gain[k] / from);
    const at = (k) => now[k] + (added[k] || 0);
    return { gain, atk: Math.pow(10, rise('attack', at('attack'))), hp: Math.pow(10, rise('maxHp', at('maxHp'))),
      pts: GROW_ATK * rise('attack', Math.max(at('attack'), floor.attack)) + GROW_HP * rise('maxHp', Math.max(at('maxHp'), floor.maxHp)) };
  };
}

// The same line while the Artist can be beaten in this run, or nearly: no Redraw.
function artistSoftcapText(ctx) {
  let a = null;
  try { a = artistOdds(ctx); } catch { /* the usual line */ }
  if (!a || !(a.ready || a.nearHours !== null)) return null;
  const r = redrawAdvice(ctx);
  return r.hold ? { text: r.headline, sub: r.sub } : null;
}

// The kill plan's "Redraw at" line, as text.
function softcapText(ctx, sc, tool) {
  const hold = tool ? ` Not before the Artist tool, though: a Redraw zeroes your ${tool.cur}.` : '';
  if (!sc) return { text: 'Playing actively: Redraw target needs a few minutes of readings', sub: `The helper times it from how fast pending QE grows in this Redraw.${hold}` };
  if (sc.flat) return { text: 'Pending QE is not growing right now', sub: `${sc.tierNow ? `Softcap ${sc.tierNow} now` : 'Not at the softcap yet'}. Nothing to time a Redraw by until it moves again.${hold}` };
  const ar = sc.autoRedraw ? (sc.autoRedraw.on && sc.autoRedraw.tier === sc.tier ? ' Auto-Redraw is already set to it.' : ` Set Auto-Redraw to softcap ${sc.tier}.`) : '';
  let skill = '';
  if (sc.buys) {
    const b = sc.buys;
    skill = b.inReach ? ` A Redraw then also pays for ${b.name} ${b.level} (${fmtLog(b.costLog)} QE).`
      : ` ${b.name} ${b.level} (${fmtLog(b.costLog)} QE) needs softcap ${b.needTier} in one run (~${fmtSecs(b.minutes * 60)} at this rate)${b.needTier > sc.tier ? ', so bank it over a few runs at the target instead' : ''}.`;
  }
  if (sc.now) {
    return { text: `Playing actively: Redraw now (softcap ${sc.tierNow})`,
      sub: `This run now adds to lifetime QE more slowly than its own average, so a fresh run grows it faster. Going AFK or to bed? Leave it running.${skill}${ar}${hold}` };
  }
  return { text: `Playing actively: Redraw at softcap ${sc.tier}`,
    sub: `Pending QE ${fmtLog(sc.pendingLog)}, ${sc.capped ? 'over a week' : `about ${fmtSecs(sc.minutes * 60)}`} from now at how fast pending QE has been multiplying over the last 10 minutes (${sc.tierNow ? `softcap ${sc.tierNow} now` : 'not at the softcap yet'}). `
      + `Past it, a fresh run grows lifetime QE faster, because each tier halves QE gain. It counts on that slowing down as the run goes on, as runs do, so it moves when the pace changes (a brush swap, a milestone). AFK or overnight, leave the run going.${skill}${ar}${hold}` };
}

module.exports = { getArtistCache, setArtistCache, getRunShares, setRunShares, analyze, codeAlerts, featAlerts, estimateFight, averageHitEstimate, winChances, predictWin, killPlanInputs, softcapTier, fmtLog, lg };
