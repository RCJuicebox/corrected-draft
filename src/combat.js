// Fight simulator: a rule-for-rule port of the game's combat code, run many times to get a
// win rate. Pure functions, no Electron. Where each part comes from in the game's bundles:
//   main loop          game-store, the combat update (`processCombat`): attack timers, the
//                      regen tick (1001 ms) and status tick (1002 ms), queued counters
//   one attack         data-skill-tree `Do`: remedy, paralysis, hinder, banana peel, hypnotize,
//                      multistrike, hot potato, then each strike, then exacerbate, resonance,
//                      purge, bleed recoil, curse and lifesteal
//   one strike         data-skill-tree `Tc`: inspiration, surrealism, variance, execute,
//                      berserk, crit, glancing blow, golden luck, dodge, parry, block, armor,
//                      absorb, paralysis exposure, electrocute, frailty, brittle, varnish, counter
//   status tick        game-store `$c` (+ data-skill-tree `Af`): wound, paralysis growth,
//                      electrocute→paralysis, slow→freeze, disease spread, burn, plague, poison,
//                      black flame, energy wave, inspiration, balloon, irradiate
//   regen tick         game-store `Jc`: regen, freeze (and shatter above 100 stacks)
//   enemy stats        data-skill-tree `B0`/`To`/`j0`: universe multipliers by stat category
// Not modelled: Seppuku, Flow State's first-attack speed-up and training dummies.
// Time acceleration scales every timer alike, so it changes fight length but never the odds.
// Results are deterministic (seeded) so the same stats always give the same answer.

// Stat categories, used only when the game data has no stat table (data.statDefs).
const FALLBACK_DEFS = {
  maxHp: [10, ['Defense']], attack: [1, ['Offense']], minDamage: [75, ['Offense']], maxDamage: [125, ['Offense']],
  regen: [0, ['Defense']], lifesteal: [0, ['Offense', 'Defense', 'Utility']], critDmg: [150, ['Offense']],
  armor: [0, ['Defense']], armorPen: [0, ['Offense']], execute: [100, ['Offense']], berserk: [100, ['Offense']],
  parryDmg: [5, ['Offense']], bleedChance: [0, ['Debuffs', 'Chance', 'Offense']], burnChance: [0, ['Debuffs', 'Chance', 'Offense']],
  burnDamage: [1, ['Debuffs', 'Offense']], hinderChance: [0, ['Debuffs', 'Chance', 'Utility']], plagueChance: [0, ['Debuffs', 'Chance', 'Offense']],
  poisonChance: [0, ['Debuffs', 'Chance', 'Offense']], hypnotizeChance: [0, ['Debuffs', 'Chance', 'Utility', 'Offense']],
  slowChance: [0, ['Debuffs', 'Chance', 'Utility']], frailtyChance: [0, ['Debuffs', 'Chance', 'Utility']], freezeChance: [0, ['Debuffs', 'Chance', 'Utility']],
  multiStrikeChance: [0, ['Offense', 'Chance']], blockAmount: [0, ['Defense']], hasteChance: [0, ['Buffs', 'Chance', 'Utility']],
  leapChance: [0, ['Buffs', 'Chance', 'Defense']], energyWaveChance: [0, ['Offense', 'Chance', 'Buffs']], remedy: [0, ['Utility']],
  electrocuteChance: [0, ['Debuffs', 'Chance', 'Offense']], curseChance: [0, ['Debuffs', 'Chance', 'Offense']],
  blackFlameChance: [0, ['Debuffs', 'Chance', 'Offense']], bananaPeelChance: [0, ['Debuffs', 'Chance', 'Utility']],
  inspirationChance: [0, ['Offense', 'Buffs', 'Chance']], balloonChance: [0, ['Debuffs', 'Chance', 'Utility']],
  hotPotatoChance: [0, ['Debuffs', 'Chance', 'Offense']], brittleChance: [0, ['Debuffs', 'Chance', 'Utility']],
  thornsChance: [0, ['Buffs', 'Chance', 'Utility']], goldenLuckChance: [0, ['Offense', 'Chance']], goldenLuckDamage: [150, ['Offense']],
  irradiateChance: [0, ['Debuffs', 'Chance', 'Offense']], exacerbateChance: [0, ['Chance', 'Debuffs']], resonanceChance: [0, ['Buffs', 'Chance']],
  purgeChance: [0, ['Offense', 'Chance', 'Utility']], woundChance: [0, ['Offense', 'Chance', 'Debuffs']],
  paralysisChance: [0, ['Offense', 'Chance', 'Debuffs']], diseaseSpreadChance: [0, ['Offense', 'Utility', 'Chance']],
};
let statDefs = Object.entries(FALLBACK_DEFS).map(([key, [base, cats]]) => ({ key, base, cats, decayImmune: false }));
// The game's own stat table, from the extracted data: [{ key, base, cats, decayImmune }].
function setStatDefs(defs) {
  if (Array.isArray(defs) && defs.length) statDefs = defs.filter((d) => d && typeof d.key === 'string' && Array.isArray(d.cats));
}

// Every stat key this simulator understands. Anything else on a fighter makes the estimate
// uncertain (a game update added something new).
const MODELED = new Set(['maxHp', 'attack', 'minDamage', 'maxDamage', 'attackSpeed', 'regen', 'dodge', 'lifesteal',
  'critChance', 'critDmg', 'armor', 'accuracy', 'armorPen', 'execute', 'berserk', 'parry', 'parryDmg', 'glancingBlow',
  'counter', 'bleedChance', 'burnChance', 'burnDamage', 'hinderChance', 'plagueChance', 'poisonChance', 'hypnotizeChance',
  'slowChance', 'frailtyChance', 'freezeChance', 'multiStrikeChance', 'blockChance', 'blockAmount', 'hasteChance',
  'leapChance', 'energyWaveChance', 'absorb', 'opacity', 'remedy', 'electrocuteChance', 'curseChance', 'blackFlameChance',
  'bananaPeelChance', 'varnish', 'surrealism', 'inspirationChance', 'balloonChance', 'hotPotatoChance', 'brittleChance',
  'thornsChance', 'goldenLuckChance', 'goldenLuckDamage', 'irradiateChance', 'isolation', 'exacerbateChance',
  'resonanceChance', 'purgeChance', 'interceptChance', 'woundChance', 'paralysisChance', 'grappleChance',
  'elementalManipulationChance', 'diseaseSpreadChance', 'immunities', 'vulnerability', 'isPreciseErased']);
function unmodeledStats(...fighters) {
  const out = new Set();
  for (const s of fighters) {
    for (const [k, v] of Object.entries(s || {})) {
      if (MODELED.has(k) || k.startsWith('_')) continue;
      if (typeof v === 'number' ? v !== 0 : v !== null && v !== undefined && !(Array.isArray(v) && !v.length)) out.add(k);
    }
  }
  return [...out];
}

const MULT_KEY = {
  Buffs: 'enemyBuffStatMultiplier', Debuffs: 'enemyDebuffStatMultiplier', Utility: 'enemyUtilityStatMultiplier',
  Offense: 'enemyOffenseStatMultiplier', Defense: 'enemyDefenseStatMultiplier', Chance: 'enemyChanceStatMultiplier',
};

// An enemy's stats in a universe (`B0`/`To` then `j0` in the game). A stat at its base value
// gets only the health/attack multiplier; decay-immune stats (capped chances, attack speed)
// never get the category multipliers.
function scaleEnemy(stats, u) {
  const c = (u && u.constraints) || {};
  const vulnerable = Array.isArray(stats.vulnerability);
  const out = { ...stats };
  for (const d of statDefs) {
    const v = stats[d.key];
    if (typeof v !== 'number') continue;
    let base;
    if (d.key === 'maxHp') base = Math.max(u ? u.enemyHealthMultiplier : 1, vulnerable && c.vulnerableSketchHealthMultiplier !== undefined ? c.vulnerableSketchHealthMultiplier : -Infinity);
    else if (d.key === 'attack') base = Math.max(u ? u.enemyAttackMultiplier : 1, vulnerable && c.vulnerableSketchAttackMultiplier !== undefined ? c.vulnerableSketchAttackMultiplier : -Infinity);
    let y = base;
    if (!d.decayImmune) for (const cat of d.cats) { const m = c[MULT_KEY[cat]]; if (m !== undefined) y = Math.max(y ?? m, m); }
    const m = base ?? 1;
    if (y === undefined || (y === 1 && m === 1)) continue;
    out[d.key] = v * (d.base === v ? m : y);
  }
  const vm = Number(c.vulnerabilityEffectMultiplier) || 1;
  if (vulnerable && vm !== 1) out.vulnerability = [stats.vulnerability[0], Number(stats.vulnerability[1]) * vm];
  return out;
}

// Small seeded generator (mulberry32) so results don't jitter between polls.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Debuffs (`Hn`), self-buffs (`ur`) and the stack caps on your own buffs (`kc`).
const DEBUFFS = ['Bleed', 'Burn', 'Plague', 'Poison', 'Hypnotize', 'Slow', 'Frailty', 'Freeze', 'Hinder', 'BlackFlame',
  'BananaPeel', 'Electrocute', 'Curse', 'Balloon', 'HotPotato', 'Brittle', 'Irradiate', 'Wound', 'Paralysis'];
const DEBUFF_SET = new Set(DEBUFFS);
const BUFFS = ['Haste', 'Leap', 'EnergyWave', 'Thorns', 'Inspiration'];
const BUFF_SET = new Set(BUFFS);
const PLAYER_CAP = { Haste: 1000, Inspiration: 100, Leap: 1000, EnergyWave: 1000 };
// Order the game applies on-hit statuses, and which ignore the target's vulnerability.
const ON_HIT = ['Bleed', 'Burn', 'Hinder', 'Plague', 'Poison', 'Hypnotize', 'Slow', 'Frailty', 'Freeze', 'Electrocute',
  'Curse', 'BlackFlame', 'BananaPeel', 'Balloon', 'Brittle', 'Irradiate', 'Wound', 'Paralysis'];
const NO_VULN = new Set(['Bleed', 'Burn', 'Balloon', 'HotPotato', 'Irradiate']);
const chanceKey = (name) => name.charAt(0).toLowerCase() + name.slice(1) + 'Chance';
const capStack = (name, v) => (name === 'BlackFlame' ? Math.min(99, v)
  : name === 'Hinder' || name === 'Hypnotize' || name === 'BananaPeel' || name === 'Paralysis' ? Math.min(1000, v) : v);

// `trace`, when given, is called after every event with (seconds, event, player, enemy), for debugging.
// `start` ({ hp, st }) is what you carry in from the last fight; without it you start fresh.
function fight(P, E, ta, R, maxSec, caps = {}, trace = null, start = null) {
  const mk = (s, isPlayer) => ({
    s, isPlayer, hp: s.maxHp || 1, max: s.maxHp || 1, st: {}, last: 0,
    imm: new Set(Array.isArray(s.immunities) ? s.immunities : []),
  });
  const p = mk(P, true), e = mk(E, false);
  if (start && start.hp > 0) { p.hp = start.hp; p.st = { ...start.st }; }
  const g = (s, k, d = 0) => (typeof s[k] === 'number' ? s[k] : d);
  const roll = (pct) => pct > 0 && R() * 100 < pct; // `he`: chance in percent
  const chance = (x) => x > 0 && R() < x; // `rt`: chance as a fraction
  const stacks = (ch) => { // `Wt`: whole hundreds always, the rest as a chance
    if (!(ch > 0)) return 0;
    const n = Math.min(ch, Number.MAX_SAFE_INTEGER);
    return Math.floor(n / 100) + (n % 100 > 0 && R() * 100 < n % 100 ? 1 : 0);
  };
  const binom = (n, q) => { // `Gt`: how many of n succeed at chance q
    n = Math.floor(n);
    if (!(n > 0) || !(q > 0)) return 0;
    if (q >= 1) return n;
    if (n <= 64) { let k = 0; for (let i = 0; i < n; i++) if (R() < q) k++; return k; }
    const z = Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
    return Math.max(0, Math.min(n, Math.round(n * q + z * Math.sqrt(n * q * (1 - q)))));
  };
  const vx = (s, stat) => (Array.isArray(s.vulnerability) && s.vulnerability[0] === stat ? Number(s.vulnerability[1]) || 1 : 1);
  const other = (X) => (X === p ? e : p);
  const capFor = (name) => (PLAYER_CAP[name] === undefined ? Infinity : PLAYER_CAP[name] + Math.max(0, caps[name] || 0));
  const varnish = (X) => { // `vc`/`io`: a chance to survive at a share of max HP
    if (X.hp > 0) return false;
    const n = X.st.VarnishTriggers || 0;
    if (!roll(g(X.s, 'varnish') - n)) return false;
    let d = Math.max(0, 50 - n);
    if (X.s.isPreciseErased) d *= 0.5;
    X.hp = g(X.s, 'maxHp', 1) * d / 100;
    X.st.VarnishTriggers = n + 1;
    return true;
  };

  // `ei`: a buff from `applier` (Haste, Leap, Energy Wave, Thorns, Inspiration). The other side
  // may intercept it; your own buffs are capped, the enemy's are not.
  const buff = (name, amount, applier, allowIntercept = true) => {
    if (!(amount > 0) || applier.imm.has(chanceKey(name))) return 0;
    const opp = other(applier);
    const ic = g(opp.s, 'interceptChance');
    const stolen = allowIntercept && ic > 0 && !applier.imm.has('interceptChance') && roll(ic);
    const tgt = stolen ? opp : applier;
    if (stolen && tgt.imm.has(chanceKey(name))) return 0;
    const prev = tgt.st[name] || 0;
    const amt = stolen && tgt.isPlayer ? Math.min(amount, name === 'Thorns' ? 1000 : 10) : amount;
    const next = tgt.isPlayer ? Math.min(capFor(name), prev + amt) : prev + amount;
    if (next > prev) tgt.st[name] = next;
    return Math.max(0, next - prev);
  };

  const pending = [];
  let now = 0;

  // `Tc`: one strike of A on T (T is A itself when A is hypnotized). Returns what happened.
  const strike = (A, T, base) => {
    const a = A.s, t = T.s;
    let h = base;
    const insp = A.st.Inspiration || 0;
    if (insp > 0) h *= 1 + insp * 0.01;
    const surreal = roll(g(a, 'surrealism')) && !T.imm.has('surrealism');
    let bypass = 0;
    const mn = g(a, 'minDamage', 75) / 100, mx = g(a, 'maxDamage', 125) / 100;
    h *= mn === mx ? mn : mn + (mx - mn) * R();
    if (g(a, 'execute') > 100 && (T.max === 0 ? 1 : T.hp / T.max) <= 0.3 && !T.imm.has('execute')) h *= a.execute / 100;
    if (g(a, 'berserk') > 100 && (A.max === 0 ? 1 : A.hp / A.max) <= 0.25 && !T.imm.has('berserk')) h *= a.berserk / 100;
    if (roll(g(a, 'critChance'))) {
      const glance = roll(g(t, 'glancingBlow'));
      if (surreal && glance) bypass++;
      if (!surreal && glance) h *= 0.5;
      else {
        h *= g(a, 'critDmg', 150) / 100 * (T === e ? vx(t, 'critDmg') : 1);
        if (roll(g(a, 'goldenLuckChance'))) h *= g(a, 'goldenLuckDamage', 150) / 100;
      }
    }
    const dodged = roll(g(t, 'dodge'));
    if (surreal && dodged) bypass++;
    if (!surreal && dodged) {
      if (!roll(g(a, 'accuracy'))) return { hit: false };
      h *= 1.5;
    }
    const parried = roll(g(t, 'parry'));
    if (surreal && parried) bypass++;
    if (!surreal && parried) {
      if (!roll(g(a, 'accuracy'))) {
        let refl = 0;
        if (g(t, 'parryDmg') > 0 && !A.imm.has('parryDmg')) refl = h * t.parryDmg / 100 * (T === p ? vx(a, 'parryDmg') : 1);
        return { hit: false, refl };
      }
      h *= 1.5;
    }
    if (roll(g(t, 'blockChance'))) {
      const amt = g(t, 'blockAmount');
      if (amt > 0 && surreal) bypass++;
      else if (amt > 0) {
        let f = 5;
        for (let v = 4; v > 0 && roll(t.blockChance); v--) f += v;
        h -= Math.min(h, amt * f / 5);
      }
    }
    if (surreal) {
      if (g(t, 'armor') > 0) bypass++;
      if (g(t, 'absorb') > 0) bypass++;
      if (g(t, 'opacity') > 0) bypass++;
      if ((T.st.Leap || 0) > 0) bypass++;
      if (roll(g(t, 'counter')) && !A.imm.has('counter')) bypass++;
      if (bypass > 0) h *= Math.pow(1.25, bypass);
    } else {
      const armor = g(t, 'armor');
      let pen = g(a, 'armorPen');
      if (pen !== 0 && T.imm.has('armorPen')) pen = 0;
      const eff = armor === 0 && pen >= 0 ? 0 : Math.max(0, armor - pen);
      h = Math.max(0, h - eff);
      const ab = g(t, 'absorb');
      if (ab > 0) h -= h * Math.min(ab, 100) / 100;
    }
    const exposed = (T.st.ParalysisExposed || 0) > 0 ? 2 : 1;
    h *= exposed;
    const el = T.st.Electrocute || 0;
    const shock = el > 0 ? h * el / 100 * R() : 0;
    const fr = T.st.Frailty || 0;
    const frail = fr > 0 ? h * fr * 0.01 * vx(t, 'frailtyChance') : 0;
    const br = T.st.Brittle || 0;
    const brittle = br > 0 ? br * exposed : 0;
    T.hp -= h + frail + brittle + shock;
    const varnished = varnish(T);
    const counter = !surreal && roll(g(t, 'counter')) && !A.imm.has('counter');
    return { hit: true, surreal, counter, varnished };
  };

  // `Do`: one attack of A on D (a counter when `isCounter`). Returns true if D counters.
  const attack = (A, D, base) => {
    const a = A.s;
    // Remedy clears some of your own debuffs and can give Inspiration.
    const rem = g(a, 'remedy');
    if (rem > 0 && DEBUFFS.some((k) => (A.st[k] || 0) > 0)) {
      const G = Math.floor(rem / 100) + (roll(rem % 100) ? 1 : 0);
      const list = DEBUFFS.filter((k) => (A.st[k] || 0) > 0).map((k) => ({ k, n: A.st[k] }));
      let total = list.reduce((s, x) => s + x.n, 0);
      if (total > 0 && G > 0) {
        let removed = 0;
        if (G >= total) { for (const x of list) { removed += x.n; delete A.st[x.k]; } } else {
          let left = G;
          while (left > 0 && list.length) {
            if (list.length === 1) { const x = list[0]; const take = Math.min(left, x.n); A.st[x.k] -= take; removed += take; if (A.st[x.k] <= 0) delete A.st[x.k]; break; }
            const step = Math.max(1, Math.floor(left / 10));
            let r = R() * total, w = 0;
            for (let i = 0; i < list.length; i++) { r -= list[i].n; if (r < 0) { w = i; break; } }
            const x = list[w], take = Math.min(step, x.n, left);
            x.n -= take; A.st[x.k] -= take; left -= take; total -= take; removed += take;
            if (x.n <= 0) { delete A.st[x.k]; list.splice(w, 1); }
          }
        }
        if (removed > 0) buff('Inspiration', binom(removed, 0.02), A);
      }
    }
    // Paralysis, Hinder and Banana Peel make the attack miss outright.
    const par = A.st.Paralysis || 0;
    if (par > 0 && chance(Math.min(1000, par) / 1000)) { delete A.st.Paralysis; A.st.ParalysisExposed = 1; return false; }
    const hin = A.st.Hinder || 0;
    if (hin > 0 && chance(Math.min(1000, hin) / 1000)) {
      const keep = Math.floor(hin / 2);
      if (keep > 0) A.st.Hinder = keep; else delete A.st.Hinder;
      for (const [k, stat] of [['Freeze', 'freezeChance'], ['Paralysis', 'paralysisChance'], ['Irradiate', 'irradiateChance']]) {
        const v = A.st[k] || 0;
        if (v > 0 && !A.imm.has(stat)) A.st[k] = Math.max(v, capStack(k, v * 2));
      }
      return false;
    }
    const peel = A.st.BananaPeel || 0;
    if (peel > 0 && chance(peel * 0.1 / 100)) { delete A.st.BananaPeel; A.st.BananaSlip = 1; return false; }
    // Hypnotize turns the attack on yourself.
    let T = D;
    const hyp = A.st.Hypnotize || 0;
    if (hyp > 0 && chance(Math.min(1000, hyp) / 1000)) { T = A; delete A.st.Hypnotize; }
    const selfHit = T === A;
    const t = T.s;
    let hits = 1;
    const ms = g(a, 'multiStrikeChance');
    if (ms > 0) {
      const lo = ms >= 100 ? 1 : 0, L = Math.floor(ms / 100);
      let k = L > 0 ? Math.floor(R() * (L - lo + 1)) + lo : 0;
      if (roll(ms % 100)) k++;
      hits += k;
    }
    const op = g(t, 'opacity');
    const opShare = op > 0 ? Math.min(op, 100) / 100 : 0;
    // Hot Potato held by the attacker grows, explodes on it, or passes to the target.
    const pot = A.st.HotPotato || 0;
    let pass = false;
    if (pot > 0) {
      const r = R();
      if (r < 0.5) A.st.HotPotato = pot + 1;
      else if (r < 0.6) A.st.HotPotato = pot + 5;
      else if (r < 0.65) A.st.HotPotato = pot + 10;
      else if (r < 0.75) A.st.HotPotato = pot * 2;
      else if (r < 0.78) A.st.HotPotato = pot * 3;
      else if (r < 0.8) A.st.HotPotato = pot * 4;
      else if (r < 0.95) {
        delete A.st.HotPotato;
        if (A === e) tallyMark('Backfire');
        A.hp -= pot * vx(a, 'hotPotatoChance');
        if (A === e) tallyMark('HotPotato');
      }
      else { delete A.st.HotPotato; pass = true; }
    }
    const defHpBefore = D.hp;
    let anyHit = false, countered = false;
    // A debuff from A landing on T (`A(...)` inside `Do`).
    const inflict = (name, ch, share, surreal) => {
      if (!(ch > 0)) return;
      const stat = chanceKey(name);
      let n = stacks(ch * share * (NO_VULN.has(name) ? 1 : vx(t, stat)));
      if (n <= 0 || T.imm.has(stat)) return;
      const leap = T.st.Leap || 0;
      if (leap > 0 && !surreal) {
        const blocked = Math.min(n, leap);
        n -= blocked;
        T.st.Leap -= blocked;
        if (T.st.Leap <= 0) delete T.st.Leap;
        buff('Haste', binom(blocked, 0.1), T);
      }
      if (n > 0) T.st[name] = capStack(name, (T.st[name] || 0) + n);
    };
    for (let i = 0; i < hits && T.hp > 0 && A.hp > 0; i++) {
      const before = T.hp;
      const r = strike(A, T, base);
      if (r.hit && (T.st.ParalysisExposed || 0) > 0) delete T.st.ParalysisExposed;
      if (r.refl > 0) { A.hp -= r.refl; if (A === p) A.hp = Math.max(0, A.hp); }
      if (selfHit) A.hp = Math.max(0, A.hp);
      if (r.hit) {
        anyHit = true;
        const share = r.surreal ? 1 : 1 - opShare;
        if (share > 0) {
          for (const name of ON_HIT) inflict(name, g(a, chanceKey(name)), share, r.surreal);
          if (g(a, 'grappleChance') > 0 && !T.imm.has('grappleChance') && roll(a.grappleChance)) {
            for (const name of ['Frailty', 'Hinder', 'Paralysis', 'Slow']) if (chance(0.5)) inflict(name, 1000, share, r.surreal);
          }
          const em = g(a, 'elementalManipulationChance');
          if (em > 0 && ((T.st.Freeze || 0) >= 10 || (T.st.Burn || 0) >= 10) && !T.imm.has('elementalManipulationChance')) {
            const shift = (from, to, ch) => {
              const have = T.st[from] || 0;
              if (have < 10 || T.imm.has(chanceKey(to)) || !roll(ch)) return;
              const cur = T.st[to] || 0, nv = capStack(to, cur + Math.ceil(have * 0.01)), moved = nv - cur;
              if (moved <= 0) return;
              T.st[from] = have - moved;
              if (T.st[from] <= 0) delete T.st[from];
              T.st[to] = nv;
            };
            shift('Freeze', 'Burn', em);
            shift('Burn', 'BlackFlame', em / 10);
          }
          inflict('HotPotato', g(a, 'hotPotatoChance'), share, r.surreal);
        }
        if (pass && !selfHit) { T.st.HotPotato = (T.st.HotPotato || 0) + pot; pass = false; }
        const bal = T.st.Balloon || 0;
        if (bal > 0 && chance(0.25)) {
          delete T.st.Balloon;
          T.hp -= bal * vx(t, 'balloonChance');
          const hy = T.st.Hypnotize || 0;
          if (hy < 1000 && !T.imm.has('hypnotizeChance') && chance(0.25)) {
            const w = Math.floor(Math.min(Math.cbrt(bal), 100)), z = Math.floor(R() * (w + 1));
            if (z > 0) T.st.Hypnotize = capStack('Hypnotize', hy + z);
          }
        }
        const brit = T.st.Brittle || 0;
        if (brit > 0 && before - T.hp > 0) T.st.Brittle = brit + Math.min(brit, Math.floor((before - T.hp) * 0.01));
        const th = T.st.Thorns || 0;
        if (th > 0 && !A.imm.has('thornsChance')) {
          A.hp -= th * vx(a, 'thornsChance');
          if (roll(Math.log10(th))) {
            for (const k of ['Bleed', 'Hinder', 'Frailty', 'Slow']) {
              if (A.imm.has(chanceKey(k)) || A.imm.has(k)) continue;
              A.st[k] = k === 'Hinder' ? Math.min(1000, (A.st[k] || 0) + 1) : (A.st[k] || 0) + 1;
            }
          }
        }
      }
      if (r.counter) countered = true;
      for (const name of ['Haste', 'Leap', 'EnergyWave', 'Thorns']) {
        const ch = g(a, chanceKey(name));
        if (ch > 0) buff(name, stacks(ch), A);
      }
    }
    // Exacerbate copies a debuff on the target; Resonance a buff on yourself; Purge strips the
    // target's buffs and can leave Plague, Curse or Brittle.
    const ex = g(a, 'exacerbateChance');
    if (ex > 0 && anyHit && DEBUFFS.some((k) => (T.st[k] || 0) > 0) && !T.imm.has('exacerbateChance')) {
      const G = Math.floor(ex / 100) + (roll(ex % 100) ? 1 : 0);
      const list = DEBUFFS.filter((k) => (T.st[k] || 0) >= 1);
      if (G > 0 && list.length) { const k = list[Math.floor(R() * list.length)]; T.st[k] = capStack(k, T.st[k] + G); }
    }
    const res = g(a, 'resonanceChance');
    if (res > 0 && BUFFS.some((k) => (A.st[k] || 0) > 0)) {
      const G = Math.floor(res / 100) + (roll(res % 100) ? 1 : 0);
      const list = BUFFS.filter((k) => (A.st[k] || 0) >= 1);
      if (G > 0 && list.length) buff(list[Math.floor(R() * list.length)], G, A, false);
    }
    const pg = g(a, 'purgeChance');
    if (pg > 0 && anyHit && BUFFS.some((k) => (T.st[k] || 0) > 0) && !T.imm.has('purgeChance')) {
      const K = stacks(pg);
      const list = BUFFS.filter((k) => (T.st[k] || 0) >= 1).map((k) => ({ k, n: T.st[k] }));
      let total = list.reduce((s, x) => s + x.n, 0);
      if (K > 0 && total > 0) {
        let removed = 0;
        if (K >= total) { for (const x of list) { removed += x.n; delete T.st[x.k]; } } else {
          for (let i = 0; i < K; i++) {
            if (list.length === 1) { const x = list[0]; const take = Math.min(K - i, x.n); removed += take; if (x.n - take > 0) T.st[x.k] = x.n - take; else delete T.st[x.k]; break; }
            let r = R() * total, w = 0;
            for (let j = 0; j < list.length; j++) { r -= list[j].n; if (r < 0) { w = j; break; } }
            const x = list[w];
            x.n--; total--; removed++;
            if (x.n > 0) T.st[x.k] = x.n; else { delete T.st[x.k]; list.splice(w, 1); }
          }
        }
        const conv = binom(removed, 0.01);
        if (conv > 0) {
          const pl = binom(conv, 1 / 3), cu = binom(conv - pl, 0.5);
          [['Plague', pl], ['Curse', cu], ['Brittle', conv - pl - cu]].forEach(([k, n]) => {
            if (n > 0 && !T.imm.has(chanceKey(k))) T.st[k] = capStack(k, (T.st[k] || 0) + n);
          });
        }
      }
    }
    // Bleed hurts the attacker by a share of the damage it dealt; Curse by the target's attack.
    const dealt = selfHit ? 0 : defHpBefore - D.hp;
    const bl = A.st.Bleed || 0;
    if (A.hp > 0 && bl > 0 && dealt >= 0) A.hp -= dealt * bl * 0.01 * (A === e ? vx(a, 'bleedChance') : 1);
    const cu = A.st.Curse || 0;
    if (A.hp > 0 && cu > 0 && g(D.s, 'attack') > 0) A.hp -= D.s.attack * cu * 0.01;
    const ls = g(a, 'lifesteal');
    if (ls > 0 && A.hp > 0 && !T.imm.has('lifesteal') && dealt > 0) A.hp = Math.min(A.max, A.hp + dealt * ls / 100);
    return countered;
  };

  // `Af`: conversions at the start of each status tick.
  const convert = () => {
    for (const X of [p, e]) {
      const O = other(X);
      const wound = X.st.Wound || 0;
      if (wound > 0) {
        const r = R();
        const to = r < 0.1 ? 'Frailty' : r < 0.2 ? 'Hinder' : r < 0.3 ? 'Bleed' : null;
        if (to) {
          delete X.st.Wound;
          if (!X.imm.has(chanceKey(to))) X.st[to] = capStack(to, (X.st[to] || 0) + wound);
        }
      }
      const iso = Math.max(0, 1 - g(X.s, 'isolation') / 100);
      const par = X.st.Paralysis || 0;
      if (par > 0 && par < 1000) {
        const gr = par * 0.05 * iso, n = Math.floor(gr) + (chance(gr % 1) ? 1 : 0);
        if (n > 0) X.st.Paralysis = capStack('Paralysis', par + n);
      }
      const el = X.st.Electrocute || 0, par2 = X.st.Paralysis || 0;
      if (el > 100 && par2 < 1000 && !X.imm.has('paralysisChance') && chance(0.1)) X.st.Paralysis = capStack('Paralysis', par2 + Math.floor(el / 100));
      const slow = X.st.Slow || 0;
      if (slow >= 200 && !X.imm.has('freezeChance')) X.st.Freeze = (X.st.Freeze || 0) + Math.floor(slow / 200);
      const ds = g(X.s, 'diseaseSpreadChance');
      if (!((X.st.Poison || 0) > 0 || (X.st.Plague || 0) > 0 || (X.st.Curse || 0) > 0) || !(ds > 0) || O.imm.has('diseaseSpreadChance')) continue;
      const n = stacks(ds);
      if (n <= 0) continue;
      for (const k of ['Poison', 'Plague', 'Curse']) {
        let m = Math.min(n, X.st[k] || 0);
        if (m <= 0 || O.imm.has(chanceKey(k))) continue;
        const leap = O.st.Leap || 0;
        if (leap > 0) {
          const z = Math.min(m, leap);
          O.st.Leap = leap - z;
          if (O.st.Leap <= 0) delete O.st.Leap;
          m -= z;
          buff('Haste', binom(z, 0.1), O);
        }
        if (m > 0) O.st[k] = (O.st[k] || 0) + m;
      }
    }
  };

  // `$c`: damage over time, energy waves and inspiration, once a second.
  // Damage to the enemy by source, for "how you win" (only what the enemy loses, not healing).
  const log = [];
  const tally = (src, before) => { const d = before - e.hp; if (d > 0) log.push([now, src, d]); };
  let mark = 0; // the enemy's HP when the current event started (or since the last tally)
  const tallyMark = (src) => { tally(src, mark); mark = e.hp; };
  const statusTick = () => {
    const live = p.hp > 0 && e.hp > 0;
    if (live && [p, e].some((X) => X.st.Wound > 0 || X.st.Paralysis > 0 || X.st.Electrocute > 100 || X.st.Slow >= 200 || g(X.s, 'diseaseSpreadChance') > 0)) convert();
    const hurt = (X, n) => { if (n > 0) { X.hp -= n; varnish(X); } };
    if ((p.st.Burn || 0) > 0 && p.hp > 0) hurt(p, g(E, 'burnDamage', 1) * p.st.Burn);
    let h0 = e.hp;
    if ((e.st.Burn || 0) > 0 && e.hp > 0) hurt(e, g(P, 'burnDamage', 1) * e.st.Burn * vx(E, 'burnChance'));
    tally('Burn', h0);
    for (const X of [p, e]) {
      const pl = X.st.Plague || 0;
      if (pl > 0 && X.hp > 0) {
        h0 = e.hp;
        hurt(X, pl);
        tally('Plague', h0);
        const gr = pl * 0.1 * Math.max(0, 1 - g(X.s, 'isolation') / 100);
        const n = Math.floor(gr) + (chance(gr % 1) ? 1 : 0);
        if (n > 0) X.st.Plague = pl + n;
      }
    }
    if ((p.st.Poison || 0) > 0 && p.hp > 0) hurt(p, p.max * 0.001 * p.st.Poison);
    h0 = e.hp;
    if ((e.st.Poison || 0) > 0 && e.hp > 0) hurt(e, e.max * 0.001 * e.st.Poison * vx(E, 'poisonChance'));
    tally('Poison', h0);
    h0 = e.hp;
    if ((p.st.BlackFlame || 0) > 0 && p.hp > 0) hurt(p, p.hp * 0.01 * p.st.BlackFlame);
    if ((e.st.BlackFlame || 0) > 0 && e.hp > 0) hurt(e, e.hp * 0.01 * e.st.BlackFlame * vx(E, 'blackFlameChance'));
    tally('BlackFlame', h0);
    // Energy Wave: each tick spends a tenth of the stacks for that many hits of plain attack,
    // raised by Inspiration. It skips dodge, block, armor and the rest.
    const wave = (X, O, mult) => {
      const n = X.st.EnergyWave || 0;
      if (!(n > 0) || !(X.hp > 0)) return;
      const used = Math.max(1, Math.floor(n * 0.1));
      if (!O.imm.has('energyWaveChance')) hurt(O, g(X.s, 'attack', 1) * used * (1 + (X.st.Inspiration || 0) * 0.01) * mult);
      X.st.EnergyWave = n - used;
      if (X.st.EnergyWave <= 0) delete X.st.EnergyWave;
    };
    h0 = e.hp;
    wave(p, e, vx(E, 'energyWaveChance'));
    tally('EnergyWave', h0);
    wave(e, p, 1);
    for (const X of [p, e]) {
      const ic = g(X.s, 'inspirationChance');
      if (ic > 0) buff('Inspiration', stacks(ic), X);
    }
    for (const X of [p, e]) {
      const b = X.st.Balloon || 0;
      if (b > 0) { const n = Math.ceil(b * 0.25 * Math.max(0, 1 - g(X.s, 'isolation') / 100)); if (n > 0) X.st.Balloon = b + n; }
    }
    for (const X of [p, e]) {
      const ir = X.st.Irradiate || 0;
      if (!(ir > 0) || !(X.hp > 0)) continue;
      h0 = e.hp;
      const dmg = X === e && Array.isArray(E.vulnerability) && E.vulnerability[0] === 'irradiateChance' ? ir * vx(E, 'irradiateChance') : Math.sqrt(ir);
      X.hp = Math.max(0, X.hp - dmg);
      varnish(X);
      tally('Irradiate', h0);
      const gr = ir * 0.15 * Math.max(0, 1 - g(X.s, 'isolation') / 100);
      const n = Math.floor(gr) + (chance(gr % 1) ? 1 : 0);
      if (n > 0) X.st.Irradiate = ir + n;
    }
  };

  // `Jc`: regen once a second; Freeze cuts it, and above 100 stacks turns it into damage.
  const regenTick = () => {
    for (const X of [p, e]) {
      const r = g(X.s, 'regen'), f = X.st.Freeze || 0;
      if (r > 0) {
        if (f > 100) X.hp -= r * (f * 0.01 - 1);
        else X.hp += Math.min(f > 0 ? r * Math.max(0, 1 - f * 0.01) : r, Math.max(0, X.max - X.hp));
      } else if (f > 0) X.hp -= f;
      varnish(X);
    }
  };

  const interval = (X) => Math.max(1, g(X.s, 'attackSpeed', 3000)) / ta * (1 + (X.st.Slow || 0) * 0.001) / (1 + (X.st.Haste || 0) * 0.001) * ((X.st.BananaSlip || 0) > 0 ? 2 : 1);
  let regenAt = 0, statusAt = 0;
  const limit = maxSec * 1000;
  while (true) {
    const pNext = Math.max(now, p.last + interval(p));
    const eNext = Math.max(now, e.last + interval(e));
    const rNext = Math.max(now, regenAt + 1001 / ta);
    const sNext = Math.max(now, statusAt + 1002 / ta);
    let pi = -1, pe = Infinity;
    for (let i = 0; i < pending.length; i++) if (pending[i].t < pe) { pe = pending[i].t; pi = i; }
    pe = pi >= 0 ? Math.max(now, pe) : Infinity;
    const t = Math.min(pe, pNext, eNext, rNext, sNext);
    if (t > limit) return { win: false, t: Infinity };
    now = t;
    let ev;
    mark = e.hp;
    if (pe === t) {
      const c = pending.splice(pi, 1)[0];
      attack(c.who, other(c.who), c.base);
      ev = c.who === p ? 'player counter' : 'enemy counter';
      tallyMark(c.who === p ? 'Hits' : 'Backfire');
    } else if (pNext === t) {
      ev = 'player attack';
      delete p.st.BananaSlip;
      if (attack(p, e, g(P, 'attack'))) pending.push({ t: t + 200 / ta, who: e, base: g(E, 'attack') });
      p.last = t;
      tallyMark('Hits');
    } else if (eNext === t) {
      ev = 'enemy attack';
      delete e.st.BananaSlip;
      if (attack(e, p, g(E, 'attack'))) pending.push({ t: t + 200 / ta, who: p, base: g(P, 'attack') });
      e.last = t;
      tallyMark('Backfire');
    } else if (rNext === t) {
      ev = 'regen';
      regenTick();
      tallyMark('Freeze');
      regenAt = t;
    } else {
      ev = 'status';
      statusTick();
      statusAt = t;
    }
    if (trace) trace(now / 1000, ev, { hp: p.hp, st: { ...p.st } }, { hp: e.hp, st: { ...e.st } });
    if (e.hp <= 0) {
      // What did the damage in the last 10 seconds: the source that finished the fight.
      const by = {};
      for (let i = log.length - 1; i >= 0 && log[i][0] >= now - 10000; i--) by[log[i][1]] = (by[log[i][1]] || 0) + log[i][2];
      return { win: true, t: now / 1000, by, left: { hp: p.hp, st: p.st }, over: -e.hp / e.max };
    }
    if (p.hp <= 0) return { win: false, t: now / 1000 };
  }
}

// Win rate and times over `runs` fights. Cached per player stats, so polling is cheap.
// `opts.caps` raises your own stack caps ({ Haste, Inspiration }), from skills and the universe.
const cache = new Map();
// `opts.raw` skips the universe multipliers (the Artist: its stats are used as they are).
function simulate(P, sketch, universe, ta, { runs = 120, maxSec = 600, caps = null, erased = false, raw = false } = {}) {
  const capsUsed = caps || P._caps || {};
  const key = `${sketch.id}|${universe ? universe.id : ''}|${ta}|${runs}|${maxSec}|${erased ? 1 : 0}|${raw ? 1 : 0}|${JSON.stringify(sketch.stats)}|${JSON.stringify(capsUsed)}|${JSON.stringify(P)}`;
  if (cache.has(key)) return cache.get(key);
  const E = raw ? { ...(sketch.stats || {}) } : scaleEnemy(sketch.stats || {}, universe);
  if (erased) E.isPreciseErased = true;
  let seed = 2166136261;
  for (const ch of sketch.id) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  const R = rng(seed);
  let wins = 0, winT = 0, lossT = 0, losses = 0;
  const finisher = {}, winTimes = [];
  for (let i = 0; i < runs; i++) {
    const r = fight(P, E, ta, R, maxSec, capsUsed);
    if (r.win) {
      wins++; winT += r.t; winTimes.push(r.t);
      const top = Object.entries(r.by || {}).sort((a, b) => b[1] - a[1])[0];
      if (top) finisher[top[0]] = (finisher[top[0]] || 0) + 1;
    } else if (r.t !== Infinity) { losses++; lossT += r.t; }
    // Stop early when the answer is already clear. 0 of 30 can still hide a rare win: `longShot`
    // looks for those where it matters.
    if (i === 29 && (wins === 0 || wins === 30)) { runs = 30; break; }
  }
  const unknown = unmodeledStats(P, E);
  winTimes.sort((a, b) => a - b);
  // How the wins happen: the main source of damage at the end, as a share of wins.
  const winBy = Object.entries(finisher).map(([src, n]) => ({ src, share: n / wins })).sort((a, b) => b.share - a.share);
  const res = { winRate: wins / runs, winBy, winMedian: wins ? winTimes[Math.floor(wins / 2)] : Infinity,
    winFast: wins ? winTimes[Math.floor(wins * 0.1)] : Infinity, ttk: wins ? winT / wins : Infinity, ttd: losses ? lossT / losses : Infinity, timeouts: runs - wins - losses, unknown };
  if (cache.size > 2000) cache.clear();
  cache.set(key, res);
  return res;
}

// Fights the way they really follow each other, for the fight log. Auto Challenge starts the next
// fight straight after a win with the HP and debuffs you have left (`challengeSketch(id, true)` in
// the game); only a death, or HP at 0, gives a fresh start. `chained` off: every fight is fresh.
// `overkill` is the game's overkillMultiplier: `extra` is the mean number of victories it adds to a
// win, at most `room` (victories left on the sketch, plus one).
const seriesCache = new Map();
function series(P, sketch, universe, ta, { runs = 120, maxSec = 600, erased = false, chained = false, overkill = 0, room = 1000 } = {}) {
  const caps = P._caps || {};
  const key = JSON.stringify([sketch.id, universe ? universe.id : '', ta, runs, maxSec, erased, chained, overkill, room, sketch.stats, caps, P]);
  if (seriesCache.has(key)) return seriesCache.get(key);
  const E = scaleEnemy(sketch.stats || {}, universe);
  if (erased) E.isPreciseErased = true;
  let seed = 2166136261;
  for (const ch of `series:${sketch.id}`) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  const R = rng(seed);
  let wins = 0, extra = 0, n = 0, start = null;
  while (n < runs) {
    const r = fight(P, E, ta, R, maxSec, caps, null, start);
    n++;
    start = chained && r.win ? r.left : null;
    if (r.win) { wins++; extra += Math.min(Math.floor(r.over * overkill), room, 1000); }
    if (n === 30 && wins === 0) break;
    if (n === 30 && wins === 30 && !chained) break;
  }
  const res = { winRate: wins / n, extra: wins ? extra / wins : 0, unknown: unmodeledStats(P, E) };
  if (seriesCache.size > 500) seriesCache.clear();
  seriesCache.set(key, res);
  return res;
}

// Rare wins that the 30-fight early stop in `simulate` can't see (Mega Pan dies to Hot Potato
// about 1 fight in 500): fights in batches until `budgetMs` runs out or `maxRuns` is reached.
// Returns the win rate with how many fights it is based on, how the wins happen, and how long
// a fight lasts on average (for "a win every ~N minutes on auto-retry").
const longCache = new Map();
function longShot(P, sketch, universe, ta, { budgetMs = 300, maxRuns = 6000, maxSec = 600, caps = null, raw = false } = {}) {
  const capsUsed = caps || P._caps || {};
  const key = `${sketch.id}|${universe ? universe.id : ''}|${ta}|${raw ? 1 : 0}|${JSON.stringify(sketch.stats)}|${JSON.stringify(capsUsed)}|${JSON.stringify(P)}`;
  // A short count is not an answer to a longer one (it was, and every "now with more fights" check
  // got its own quick look back).
  const seen = longCache.get(key);
  if (seen && seen.asked >= maxRuns) return seen;
  const E = raw ? { ...(sketch.stats || {}) } : scaleEnemy(sketch.stats || {}, universe);
  let seed = 2166136261;
  for (const ch of `long:${sketch.id}`) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  const R = rng(seed);
  const start = Date.now();
  let runs = 0, wins = 0, time = 0, timeouts = 0;
  const finisher = {};
  while (runs < maxRuns && (runs < 30 || Date.now() - start < budgetMs)) {
    const r = fight(P, E, ta, R, maxSec, capsUsed);
    runs++;
    if (r.t === Infinity) { timeouts++; time += maxSec; } else time += r.t;
    if (r.win) {
      wins++;
      const top = Object.entries(r.by || {}).sort((a, b) => b[1] - a[1])[0];
      if (top) finisher[top[0]] = (finisher[top[0]] || 0) + 1;
    }
  }
  const winBy = Object.entries(finisher).map(([src, n]) => ({ src, share: n / wins })).sort((a, b) => b.share - a.share);
  const res = { winRate: wins / runs, wins, runs, winBy, avgFight: time / runs, timeouts, asked: maxRuns };
  if (longCache.size > 500) longCache.clear();
  longCache.set(key, res);
  return res;
}

// The Artist at a difficulty level (`mi` in the game; the level is the Home Artist difficulty in
// standard mode, 0 otherwise): ATK ×1.02^L, HP ×1.03^L, armor and block ×1.025^L, attack speed
// and block chance ×1.001^L faster/higher.
function artistAt(stats, level = 0) {
  if (!stats) return null;
  if (!(level > 0)) return { ...stats };
  const o = Math.pow(1.025, level), a = Math.pow(1.001, level);
  const out = { ...stats, attack: stats.attack * Math.pow(1.02, level), maxHp: stats.maxHp * Math.pow(1.03, level),
    attackSpeed: Math.max(100, (stats.attackSpeed || 3000) / a) };
  if (stats.armor !== undefined) out.armor = stats.armor * o;
  if (stats.blockAmount !== undefined) out.blockAmount = stats.blockAmount * o;
  if (stats.blockChance) out.blockChance = Math.min(99, stats.blockChance * a);
  return out;
}

module.exports = { simulate, series, longShot, scaleEnemy, setStatDefs, unmodeledStats, fight, rng, artistAt };
