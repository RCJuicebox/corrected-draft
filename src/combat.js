// Fight simulator for the Strategy tab: a re-implementation of the game's combat loop
// (attack resolution `Tc`/`Do` in the skill-tree module, tick loop and status ticks in the
// game store), run many times to get a win rate. Pure functions, no Electron.
//
// Covered: damage variance, execute, berserk, crit and glancing blow, dodge/parry against
// accuracy (a beaten dodge or parry hits ×1.5), parry reflection, block, flat armor and armor
// pen, absorb, counter, multistrike, lifesteal, regen, haste, and the statuses bleed, burn,
// curse, electrocute, frailty, freeze, hinder, hypnotize, plague, poison, slow and black flame,
// plus immunities and vulnerability. Not covered: leap, remedy, inspiration, energy wave,
// wound, paralysis, surrealism, intercept and other rare stats.
// Results are deterministic (seeded) so the same stats always give the same answer.

// Stat categories for the universe's enemy multipliers (combined by max, not product).
const CATS = {
  maxHp: ['Defense'], attack: ['Offense'], minDamage: ['Offense'], maxDamage: ['Offense'], regen: ['Defense'],
  lifesteal: ['Offense', 'Defense', 'Utility'], critDmg: ['Offense'], armor: ['Defense'], armorPen: ['Offense'],
  execute: ['Offense'], berserk: ['Offense'], parryDmg: ['Offense'], bleedChance: ['Debuffs', 'Chance', 'Offense'],
  burnChance: ['Debuffs', 'Chance', 'Offense'], burnDamage: ['Debuffs', 'Offense'], hinderChance: ['Debuffs', 'Chance', 'Utility'],
  plagueChance: ['Debuffs', 'Chance', 'Offense'], poisonChance: ['Debuffs', 'Chance', 'Offense'],
  hypnotizeChance: ['Debuffs', 'Chance', 'Utility', 'Offense'], slowChance: ['Debuffs', 'Chance', 'Utility'],
  frailtyChance: ['Debuffs', 'Chance', 'Utility'], freezeChance: ['Debuffs', 'Chance', 'Utility'],
  multiStrikeChance: ['Offense', 'Chance'], blockAmount: ['Defense'], hasteChance: ['Buffs', 'Chance', 'Utility'],
  leapChance: ['Buffs', 'Chance', 'Defense'], electrocuteChance: ['Debuffs', 'Chance', 'Offense'],
  curseChance: ['Debuffs', 'Chance', 'Offense'], blackFlameChance: ['Debuffs', 'Chance', 'Offense'],
  bananaPeelChance: ['Debuffs', 'Chance', 'Utility'], remedy: ['Utility'], woundChance: ['Offense', 'Chance', 'Debuffs'],
};
const BASE = { maxHp: 10, attack: 1, minDamage: 75, maxDamage: 125, critDmg: 150, execute: 100, berserk: 100, parryDmg: 5, burnDamage: 1 };
const MULT_KEY = {
  Buffs: 'enemyBuffStatMultiplier', Debuffs: 'enemyDebuffStatMultiplier', Utility: 'enemyUtilityStatMultiplier',
  Offense: 'enemyOffenseStatMultiplier', Defense: 'enemyDefenseStatMultiplier', Chance: 'enemyChanceStatMultiplier',
};
// Status → the stat that applies it. Vulnerability multiplies the chance, except bleed and burn.
const STATUSES = [['Bleed', 'bleedChance'], ['Hinder', 'hinderChance'], ['Plague', 'plagueChance'], ['Poison', 'poisonChance'],
  ['Hypnotize', 'hypnotizeChance'], ['Slow', 'slowChance'], ['Frailty', 'frailtyChance'], ['Freeze', 'freezeChance'],
  ['Electrocute', 'electrocuteChance'], ['Curse', 'curseChance'], ['BlackFlame', 'blackFlameChance'], ['Burn', 'burnChance']];
const NO_VULN = new Set(['bleedChance', 'burnChance']);

// An enemy's stats in a universe (`To`/`B0` in the game). Stats still at their base value only
// get the health/attack multiplier; capped chance stats and attack speed are never scaled
// (they are not in CATS).
function scaleEnemy(stats, u) {
  const out = {};
  const c = (u && u.constraints) || {};
  const vulnerable = Array.isArray(stats.vulnerability);
  for (const [k, v] of Object.entries(stats)) {
    if (typeof v !== 'number') { out[k] = v; continue; }
    let base;
    if (k === 'maxHp') base = Math.max(u ? u.enemyHealthMultiplier : 1, vulnerable && c.vulnerableSketchHealthMultiplier !== undefined ? c.vulnerableSketchHealthMultiplier : 0);
    else if (k === 'attack') base = Math.max(u ? u.enemyAttackMultiplier : 1, vulnerable && c.vulnerableSketchAttackMultiplier !== undefined ? c.vulnerableSketchAttackMultiplier : 0);
    let y = base;
    for (const cat of CATS[k] || []) { const m = c[MULT_KEY[cat]]; if (m !== undefined) y = Math.max(y ?? m, m); }
    const m = base ?? 1;
    out[k] = y !== undefined && (y !== 1 || m !== 1) ? v * ((BASE[k] ?? 0) === v ? m : y) : v;
  }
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

function fight(P, E, ta, R, maxSec) {
  const mk = (s) => ({
    s, hp: s.maxHp || 1, max: s.maxHp || 1, st: {}, next: 0,
    imm: new Set(Array.isArray(s.immunities) ? s.immunities : []),
    vuln: Array.isArray(s.vulnerability) ? { stat: s.vulnerability[0], x: Number(s.vulnerability[1]) || 1 } : null,
  });
  const p = mk(P), e = mk(E);
  const g = (s, k, d = 0) => (typeof s[k] === 'number' ? s[k] : d);
  const roll = (pct) => pct > 0 && R() * 100 < pct;
  const stacks = (ch) => (ch > 0 ? Math.floor(ch / 100) + (R() * 100 < ch % 100 ? 1 : 0) : 0);
  const vx = (X, stat) => (X.vuln && X.vuln.stat === stat ? X.vuln.x : 1);
  const intv = (x) => Math.max(1, g(x.s, 'attackSpeed', 3000)) / ta * (1 + (x.st.Slow || 0) * 0.001) / (1 + (x.st.Haste || 0) * 0.001);
  const pending = [];
  let now = 0;

  const strike = (A, D, base) => {
    const a = A.s, d = D.s;
    const mn = g(a, 'minDamage', 75) / 100, mx = g(a, 'maxDamage', 125) / 100;
    let h = base * (mn + (mx - mn) * R());
    if (g(a, 'execute', 100) > 100 && D.hp / D.max <= 0.3) h *= a.execute / 100;
    if (g(a, 'berserk', 100) > 100 && A.hp / A.max <= 0.25) h *= a.berserk / 100;
    if (roll(g(a, 'critChance'))) h *= roll(g(d, 'glancingBlow')) ? 0.5 : g(a, 'critDmg', 150) / 100 * vx(D, 'critDmg');
    if (roll(g(d, 'dodge'))) { if (!roll(g(a, 'accuracy'))) return; h *= 1.5; }
    if (roll(g(d, 'parry'))) {
      if (!roll(g(a, 'accuracy'))) { if (!A.imm.has('parryDmg')) A.hp -= h * g(d, 'parryDmg', 5) / 100 * vx(A, 'parryDmg'); return; }
      h *= 1.5;
    }
    if (g(d, 'blockAmount') > 0 && roll(g(d, 'blockChance'))) {
      let f = 5;
      for (let v = 4; v > 0 && roll(d.blockChance); v--) f += v;
      h -= Math.min(h, d.blockAmount * f / 5);
    }
    const pen = D.imm.has('armorPen') ? 0 : g(a, 'armorPen');
    h = Math.max(0, h - Math.max(0, g(d, 'armor') - pen));
    h *= 1 - Math.min(g(d, 'absorb'), 100) / 100;
    const extra = (D.st.Frailty ? h * D.st.Frailty * 0.01 * vx(D, 'frailtyChance') : 0) + (D.st.Electrocute ? h * D.st.Electrocute / 100 * R() : 0);
    D.hp -= h + extra;
    if (roll(g(d, 'counter'))) pending.push({ t: now + 200 / ta, who: D, tgt: A });
    const opacity = 1 - Math.min(g(d, 'opacity'), 100) / 100;
    for (const [st, k] of STATUSES) {
      if (D.imm.has(k)) continue;
      const n = stacks(g(a, k) * opacity * (NO_VULN.has(k) ? 1 : vx(D, k)));
      if (n > 0) {
        let v = (D.st[st] || 0) + n;
        if (st === 'Hinder' || st === 'Hypnotize') v = Math.min(1000, v);
        if (st === 'BlackFlame') v = Math.min(99, v);
        D.st[st] = v;
      }
    }
    const hs = stacks(g(a, 'hasteChance'));
    if (hs) A.st.Haste = (A.st.Haste || 0) + hs;
  };

  const attack = (A, D, base) => {
    if (A.st.Hinder && R() < Math.min(1000, A.st.Hinder) / 1000) { A.st.Hinder = Math.floor(A.st.Hinder / 2); return; }
    let tgt = D;
    if (A.st.Hypnotize && R() < Math.min(1000, A.st.Hypnotize) / 1000) { delete A.st.Hypnotize; tgt = A; }
    let n = 1;
    const I = g(A.s, 'multiStrikeChance');
    if (I > 0) {
      const L = Math.floor(I / 100), lo = I >= 100 ? 1 : 0;
      let k = L > 0 ? Math.floor(R() * (L - lo + 1)) + lo : 0;
      if (R() * 100 < I % 100) k++;
      n += k;
    }
    const before = tgt.hp;
    for (let i = 0; i < n && tgt.hp > 0 && A.hp > 0; i++) strike(A, tgt, base);
    const dealt = before - tgt.hp;
    if (A.st.Bleed && dealt >= 0) A.hp -= dealt * A.st.Bleed * 0.01;
    if (A.st.Curse) A.hp -= g(tgt.s, 'attack') * A.st.Curse * 0.01;
    if (g(A.s, 'lifesteal') > 0 && dealt > 0 && tgt !== A) A.hp = Math.min(A.max, A.hp + dealt * Math.min(200, A.s.lifesteal) / 100);
  };

  p.next = intv(p); e.next = intv(e);
  let regenT = 1001 / ta, statT = 1002 / ta;
  const limit = maxSec * 1000;
  while (now < limit) {
    let pe = Infinity, pi = -1;
    for (let i = 0; i < pending.length; i++) if (pending[i].t < pe) { pe = pending[i].t; pi = i; }
    now = Math.min(pe, p.next, e.next, regenT, statT);
    if (pe === now) { const c = pending.splice(pi, 1)[0]; attack(c.who, c.tgt, g(c.who.s, 'attack')); }
    else if (p.next === now) { attack(p, e, g(P, 'attack')); p.next = now + intv(p); }
    else if (e.next === now) { attack(e, p, g(E, 'attack')); e.next = now + intv(e); }
    else if (regenT === now) {
      for (const x of [p, e]) {
        const r = g(x.s, 'regen'), f = x.st.Freeze || 0;
        if (r > 0) { if (f > 100) x.hp -= r * (f / 100 - 1); else x.hp = Math.min(x.max, x.hp + r * Math.max(0, 1 - f * 0.01)); } else if (f > 0) x.hp -= f;
      }
      regenT = now + 1001 / ta;
    } else {
      for (const [x, o] of [[p, e], [e, p]]) {
        if (x.st.Slow >= 200) x.st.Freeze = (x.st.Freeze || 0) + Math.floor(x.st.Slow / 200);
        if (x.st.Burn) x.hp -= g(o.s, 'burnDamage', 1) * x.st.Burn;
        if (x.st.Plague) {
          x.hp -= x.st.Plague;
          const gr = x.st.Plague * 0.1 * Math.max(0, 1 - g(x.s, 'isolation') / 100);
          x.st.Plague += Math.floor(gr) + (R() < gr % 1 ? 1 : 0);
        }
        if (x.st.Poison) x.hp -= x.max * 0.001 * x.st.Poison;
        if (x.st.BlackFlame) x.hp -= x.hp * 0.01 * x.st.BlackFlame;
      }
      statT = now + 1002 / ta;
    }
    if (e.hp <= 0) return { win: true, t: now / 1000 };
    if (p.hp <= 0) return { win: false, t: now / 1000 };
  }
  return { win: false, t: Infinity };
}

// Win rate and times over `runs` fights. Cached per player stats, so polling is cheap.
const cache = new Map();
function simulate(P, sketch, universe, ta, { runs = 120, maxSec = 300 } = {}) {
  const key = `${sketch.id}|${universe ? universe.id : ''}|${ta}|${runs}|${JSON.stringify(P)}`;
  if (cache.has(key)) return cache.get(key);
  const E = scaleEnemy(sketch.stats || {}, universe);
  let seed = 2166136261;
  for (const ch of sketch.id) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  const R = rng(seed);
  let wins = 0, winT = 0, lossT = 0, losses = 0;
  for (let i = 0; i < runs; i++) {
    const r = fight(P, E, ta, R, maxSec);
    if (r.win) { wins++; winT += r.t; } else if (r.t !== Infinity) { losses++; lossT += r.t; }
    // Stop early when the answer is already clear.
    if (i === 29 && (wins === 0 || wins === 30)) { runs = 30; break; }
  }
  const res = { winRate: wins / runs, ttk: wins ? winT / wins : Infinity, ttd: losses ? lossT / losses : Infinity, timeouts: runs - wins - losses };
  if (cache.size > 2000) cache.clear();
  cache.set(key, res);
  return res;
}

module.exports = { simulate, scaleEnemy };
