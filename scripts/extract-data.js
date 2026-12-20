// Extracts the Pop Critique answer table and artwork from the installed game.
//
//   node scripts/extract-data.js ["path to Rejected Draft install folder"]
//
// Reads resources/app.asar (read-only) and writes:
//   data/sketches.json   one record per artwork version, with every quiz answer
//   data/art/*.jpg       the artwork, used by the overlay for image matching
//
// Re-run after each game update: the bundle file names and data change.

// Inside Electron, plain `fs` treats .asar files as folders; original-fs reads them as files.
const fs = process.versions.electron ? require('original-fs') : require('fs');
const path = require('path');
const vm = require('vm');

const DEFAULT_GAME_DIR = 'E:\\SteamLibrary\\steamapps\\common\\Rejected Draft';
const DEFAULT_OUT_DIR = path.join(__dirname, '..', 'data');
const asarPathFor = (gameDir) => path.join(gameDir, 'resources', 'app.asar');

// ---------- asar reading ----------

function openAsar(p) {
  const fd = fs.openSync(p, 'r');
  const head = Buffer.alloc(16);
  fs.readSync(fd, head, 0, 16, 0);
  const headerSize = head.readUInt32LE(4);
  const jsonLen = head.readUInt32LE(12);
  const jsonBuf = Buffer.alloc(jsonLen);
  fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
  const header = JSON.parse(jsonBuf.toString('utf8'));
  const base = 8 + headerSize;
  const dir = (segments) => {
    let node = header;
    for (const s of segments) {
      node = node.files && node.files[s];
      if (!node) throw new Error(`Not found in app.asar: ${segments.join('/')}`);
    }
    return node;
  };
  const read = (entry) => {
    const buf = Buffer.alloc(entry.size);
    fs.readSync(fd, buf, 0, entry.size, base + Number(entry.offset));
    return buf;
  };
  return { dir, read, close: () => fs.closeSync(fd) };
}

// ---------- evaluating the game's data modules ----------

// Minimal stand-in for the game's big-number class: just holds a value.
class Num {
  constructor(v) {
    if (v instanceof Num) { this.mantissa = v.mantissa; this.exponent = v.exponent; return; }
    let n = typeof v === 'string' ? Number(v) : v;
    if (typeof v === 'string' && !Number.isFinite(n)) {
      const m = /^(-?[\d.]+)e\+?(-?\d+)$/i.exec(v.trim());
      if (m) { this.mantissa = Number(m[1]); this.exponent = Number(m[2]); return; }
    }
    n = Number(n) || 0;
    if (n === 0) { this.mantissa = 0; this.exponent = 0; return; }
    this.exponent = Math.floor(Math.log10(Math.abs(n)));
    this.mantissa = n / Math.pow(10, this.exponent);
    if (Math.abs(this.mantissa) >= 10) { this.mantissa /= 10; this.exponent += 1; }
  }
  toNumber() { return this.mantissa * Math.pow(10, this.exponent); }
  toString() { return String(this.toNumber()); }
}

const anything = () => new Proxy(function () {}, {
  get: (_t, k) => (k === Symbol.toPrimitive ? () => '' : anything()),
  apply: () => anything(),
  construct: () => anything(),
});

// Turns a minified ES module into a script and returns its exports.
// `vendorStubs` maps an imported name from the vendor bundle to a stand-in.
function evalModule(source, vendorStubs) {
  // The game checks for its desktop shell (window.electron.saves) to decide whether it is the
  // Steam build or the web build. The web build uses different stats for dozens of sketches,
  // so the stand-in below makes the data come out as the installed Steam game shows it.
  const context = { __imports: {}, __exports: null, URL, console, window: { electron: { saves: {} } } };
  let n = 0;
  let code = source.replace(/import\{([^}]*)\}from"([^"]*)";?/g, (_m, spec, from) => {
    const decls = spec.split(',').map((part) => {
      const [imported, local] = part.trim().split(/\s+as\s+/);
      const key = `i${n++}`;
      const stub = /vendor/.test(from) ? vendorStubs[imported] : undefined;
      context.__imports[key] = stub !== undefined ? stub : anything();
      return `${local || imported}=__imports.${key}`;
    });
    return `const ${decls.join(',')};`;
  });
  code = code.replace(/export\{([^}]*)\};?\s*$/, (_m, spec) => {
    const pairs = spec.split(',').map((part) => {
      const [local, exported] = part.trim().split(/\s+as\s+/);
      return `${JSON.stringify(exported || local)}:${local}`;
    });
    return `;__exports={${pairs.join(',')}};`;
  });
  vm.createContext(context);
  vm.runInContext(code, context, { timeout: 20000 });
  if (!context.__exports) throw new Error('Module had no export block');
  return context.__exports;
}

// ---------- pulling single array literals out of a module ----------

// Returns the source text of the bracketed literal that starts at `start` ("[" or "{").
function sliceBalanced(src, start) {
  let depth = 0, quote = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '[' || c === '{' || c === '(') depth++;
    else if (c === ']' || c === '}' || c === ')') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('Unbalanced literal in the game bundle');
}

// Evaluates an array literal from the bundle. `known` supplies helper functions it calls;
// any other free name becomes a harmless stand-in.
function evalLiteral(text, known) {
  const context = { ...known };
  vm.createContext(context);
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      return vm.runInContext(`(${text})`, context, { timeout: 5000 });
    } catch (err) {
      const m = /^(\S+) is not defined/.exec(err.message);
      if (!(err instanceof Error) || !m) throw err;
      context[m[1]] = anything();
    }
  }
  throw new Error('Too many unknown names in literal');
}

// Finds `marker` (e.g. 'Ra=[{id:"root"') and evaluates the array that starts inside it.
function extractArray(src, marker, known) {
  const at = src.indexOf(marker);
  if (at === -1) return null;
  return evalLiteral(sliceBalanced(src, at + marker.indexOf('[')), known);
}

// The minifier renames variables on every game update, so the data arrays are found by their
// content instead. Returns the array's source text, or null.
function findArrayText(src, re) {
  const m = re.exec(src);
  return m ? sliceBalanced(src, src.indexOf('[', m.index)) : null;
}

// Name of the big-number class used in a piece of bundle text (the most common `new X(`).
function numClassName(text) {
  const counts = new Map();
  for (const m of text.matchAll(/new ([A-Za-z_$][\w$]{0,2})\(/g)) counts.set(m[1], (counts.get(m[1]) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || 'r';
}

// Power of ten for a game number (plain, string or Num); null when not a number.
function log10Of(v) {
  if (v instanceof Num) return v.mantissa > 0 ? Math.log10(v.mantissa) + v.exponent : null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.log10(n) : null;
}

// Secret codes: the game stores only SHA-256 hashes of the code texts, with each code's
// id, requirements and reward. The helper hashes publicly announced codes to look them up.
function extractSecretCodes(storeSrc, log) {
  try {
    const at = storeSrc.search(/[\s,;{]\w{1,3}=\{"?[0-9a-f]{64}"?:\{id:"/);
    if (at === -1) { log.push('Secret code table not found.'); return []; }
    const table = evalLiteral(sliceBalanced(storeSrc, storeSrc.indexOf('{', at + 1)), { f: Num, r: Num });
    return Object.entries(table).filter(([h, v]) => /^[0-9a-f]{64}$/.test(h) && v && v.id).map(([hash, v]) => {
      const r = v.reward || {};
      return {
        hash,
        id: v.id,
        minimumCompletions: Number(v.minimumCompletions) || 0,
        requiredMonth: v.requiredMonth, requiredMonthOrDay: v.requiredMonthOrDay,
        requiredWeekday: v.requiredWeekday, requiredDayDivisor: v.requiredDayDivisor,
        requiredMedal: v.requiredMedal,
        // The game ships the text of a few codes it publishes itself (shown in its UI).
        publishedCode: typeof v.publishedCode === 'string' ? v.publishedCode : undefined,
        needsSantaPair: v.prerequisiteTextKey === 'SECRET_CODES_REQUIRE_SANTA_PAIR' || undefined,
        reward: { kind: r.kind, amount: Number(r.amount) || undefined, minutes: Number(r.minutes) || undefined,
          cards: Array.isArray(r.cards) ? r.cards.length : undefined, tier: r.tier },
      };
    });
  } catch (err) {
    log.push(`Secret codes not read: ${err.message}`);
    return [];
  }
}

// Archive skills, Shop stat upgrades and Multiverse universes from the skill-tree module.
// Each part is optional: if the game changes its layout, the rest of the helper still works.
// The Artist's stats as plain numbers, keeping immunity lists and the vulnerability pair.
function artistStats(st) {
  if (!st || typeof st !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(st)) {
    if (v instanceof Num) { const n = v.toNumber(); if (Number.isFinite(n)) out[k] = n; } else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (Array.isArray(v)) out[k] = v.map((x) => (x instanceof Num ? x.toNumber() : x));
  }
  return Object.keys(out).length ? out : null;
}

function extractProgression(src, log) {
  const out = { skills: [], shopUpgrades: [], universes: [], tools: [] };
  // Tools (Tools tab): one-off unlocks bought with a currency, e.g. generators.
  {
    const re = /\{id:"([A-Z0-9_]+)",name:"TOOL_[A-Z0-9_]+_NAME",type:"(\w+)",cost:new [\w$]+\(([^)]+)\),currency:"([\w ]+)"[^{}]*?unlockKey:"(\w+)"/g;
    for (const m of src.matchAll(re)) {
      out.tools.push({ id: m[1], type: m[2], costLog10: log10Of(new Num(m[3].replace(/"/g, ''))), currency: m[4], unlockKey: m[5] });
    }
    if (!out.tools.length) log.push('Tool list not read: pattern not found');
  }
  try {
    const text = findArrayText(src, /[\w$]+=\[\{id:"root",/);
    if (!text) throw new Error('skill list not found');
    const skills = evalLiteral(text, { [numClassName(text)]: Num }) || [];
    out.skills = skills.filter((s) => s && s.id).map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      maxLevel: s.maxLevel,
      baseCostLog10: log10Of(s.baseCost),
      costMultLog10: log10Of(s.costMultiplier),
      parentId: s.parentId || null,
      rarityLock: s.rarityLock || null,
      sketchLockId: s.sketchLockId || null,
    }));
  } catch (err) { log.push(`Skill list not read: ${err.message}`); }
  try {
    const text = findArrayText(src, /[\w$]+=\[\{id:"upgrade_hp_graphite"/);
    if (!text) throw new Error('shop upgrade list not found');
    {
      const re = /\{id:"(\w+)",stat:"(\w+)",currency:"([\w ]+)",baseCost:([\d.e+]+),costMultiplier:([\d.e+]+),multiplier:\w+=>new \w+\(1\)\.plus\(new \w+\(([\d.e+-]+)\)\.times\(\w+\)\),maxLevel:(-?\d+)/g;
      for (const m of text.matchAll(re)) {
        out.shopUpgrades.push({ id: m[1], stat: m[2], currency: m[3], baseCost: Number(m[4]),
          costMultiplier: Number(m[5]), perLevel: Number(m[6]), maxLevel: Number(m[7]) });
      }
    }
  } catch (err) { log.push(`Shop upgrades not read: ${err.message}`); }
  try {
    // The list looks like `at=[Ee({id:Te,difficulty:"original",…,artistUnlockTool:ve("Graphite",…),
    // firstClear:Me({},[perks],[preserved skills]),repeatBase:_e({…})}),Ee({…}),…]`; every
    // name in it changes between game versions, so each is read from the first entry.
    const head = /[\w$]+=\[([\w$]+)\(\{id:([\w$]+),difficulty:"original"/.exec(src);
    if (!head) throw new Error('universe list not found');
    const text = sliceBalanced(src, src.indexOf('[', head.index));
    const fnAt = (key) => (new RegExp(`${key}:([\\w$]+)\\(`).exec(text) || [])[1];
    const known = {
      [numClassName(text)]: Num,
      [head[1]]: (e) => e,
      [head[2]]: 'mv-original',
    };
    const tool = fnAt('artistUnlockTool'), first = fnAt('firstClear'), repeat = fnAt('repeatBase');
    if (tool) known[tool] = (currency, cost) => ({ currency, costLog10: log10Of(cost) });
    if (first) known[first] = (effects = {}, perks = [], preservedSkills = []) => ({ effects, perks, preservedSkills });
    if (repeat && repeat !== first) known[repeat] = (effects = {}) => ({ effects });
    const universes = evalLiteral(text, known) || [];
    const plainConstraints = (c) => Object.fromEntries(Object.entries(c || {})
      .filter(([, v]) => ['number', 'boolean', 'string'].includes(typeof v) || Array.isArray(v)));
    // Effect tables: numbers only (game big-numbers become plain numbers).
    const numbers = (e) => Object.fromEntries(Object.entries(e || {}).map(([k, v]) => [k, v instanceof Num ? v.toNumber() : v])
      .filter(([, v]) => typeof v === 'number' && Number.isFinite(v)));
    out.universes = universes.filter((u) => u && typeof u.id === 'string').map((u) => ({
      id: u.id,
      typeCode: u.typeCode,
      difficulty: u.difficulty,
      ordinal: u.ordinal,
      length: u.length,
      enemyHealthMultiplier: Number(u.enemyHealthMultiplier) || 1,
      enemyAttackMultiplier: Number(u.enemyAttackMultiplier) || 1,
      constraints: plainConstraints(u.constraints),
      artistTool: u.artistUnlockTool && typeof u.artistUnlockTool.currency === 'string' ? u.artistUnlockTool : null,
      firstClearPerks: (u.firstClear && Array.isArray(u.firstClear.perks)) ? u.firstClear.perks.filter((p) => typeof p === 'string') : [],
      preservedSkills: (u.firstClear && Array.isArray(u.firstClear.preservedSkills)) ? u.firstClear.preservedSkills.filter((p) => typeof p === 'string') : [],
      firstClearEffects: numbers(u.firstClear && u.firstClear.effects),
      repeatBase: numbers(u.repeatBase && u.repeatBase.effects),
      // The Artist's fight stats here. Not scaled by the universe multipliers; in standard mode
      // they grow with the Home Artist difficulty level (see artistAt in combat.js).
      artistStats: artistStats(u.artistStats),
    }));
  } catch (err) { log.push(`Universe list not read: ${err.message}`); }
  return out;
}

// ---------- Feat medals ----------
// Each medal in the game is `{id, category, checkTrigger, getProgress}`. The helper keeps the
// text of getProgress (a short expression over the save state) and runs it on the save later,
// with stand-ins for the few game helpers it calls. Their minified names change with every
// game update, so each helper is found by what its code does; a medal whose progress uses a
// helper not found here simply shows no progress bar.
const FEAT_HELPERS = {
  C: /[,;{\s]([\w$]+)=\(e,t,o,a=!1\)=>\(\{current:/,
  Ce: /[,;{\s]([\w$]+)=\(e,t,o,a\)=>[\w$]+\([\w$]+\(e,t\)\.toNumber\(\),o,a,!0\)/,
  jr: /[,;{\s]([\w$]+)=\(e,t,o\)=>[\w$]+\([\w$]+\(e,t\),o,void 0,!0\)/,
  pr: /[,;{\s]([\w$]+)=\(e,t\)=>Math\.max\(e\.runTotalSketchCountsByRarity/,
  Nr: /[,;{\s]([\w$]+)=e=>Math\.max\(e\.playthroughStats\.counters\.maxNoDeathRedrawVictories/,
  da: /[,;{\s]([\w$]+)=e=>\{let t=e\.featMedalTracking\.calendarDays\.weekdaysPlayedMask/,
  Ut: /[,;{\s]([\w$]+)=\(e,t\)=>\{let o=0;for\(const a of [\w$]+\)a\.typeCode\.startsWith\(t\)&&\(e\.multiverse\.totalClearsByUniverse\[a\.id\]\|\|0\)>0/,
  Hr: /[,;{\s]([\w$]+)=\(e,t\)=>\{let o=0;for\(const a of [\w$]+\)a\.typeCode\.startsWith\(t\)&&\(o\+=/,
  la: /[,;{\s]([\w$]+)=e=>\{let t=0;for\(const o of Object\.values\(e\.multiverse\.totalClearsByUniverse\)\)/,
  dt: /[,;{\s]([\w$]+)=e=>\{if\([\w$]+\.id!=="steam"\|\|!e\)return 0;const t=[\w$]+\.get\(e\.cards\)/,
  na: /[,;{\s]([\w$]+)=e=>e\.fundamentals\.roughSketches\+/,
  ca: /[,;{\s]([\w$]+)=e=>Object\.values\(e\.guaranteedSketchSelections/,
  oa: /[,;{\s]([\w$]+)=\(e,t\)=>\{const o=e\.featMedalTracking,a=[\w$]+\(o\.politicalOpusIds\)/,
};

// The top-level `{…}` entries of an array literal's text.
function topLevelObjects(text) {
  const out = [];
  let depth = 0, quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === '{') { if (depth === 1) { const obj = sliceBalanced(text, i); out.push(obj); i += obj.length - 1; } else depth++; }
    else if (c === '}') depth--;
  }
  return out;
}

function extractFeats(treeSrc, storeSrc, strings, sketches, log) {
  const out = { feats: [], featHelpers: {}, featConsts: {}, galleryFeats: [], galleryArtistFeats: [] };
  try {
    const text = findArrayText(treeSrc, /[\w$]+=\[\{id:(?:"\w+"|[\w$]+),category:"General"/);
    if (!text) throw new Error('medal list not found');
    const constOf = (name) => {
      const esc = name.replace(/\$/g, '\\$');
      const s = new RegExp(`[,;{\\s]${esc}="([^"]*)"`).exec(treeSrc);
      if (s) return s[1];
      const n = new RegExp(`[,;{\\s]${esc}=(-?[\\d.]+(?:e[+-]?\\d+)?)[,;]`).exec(treeSrc);
      if (n) return Number(n[1]);
      const r = new RegExp(`[,;{\\s]${esc}=[\\w$]+\\.filter\\(\\w+=>\\w+\\.rarity==="(\\w+)"\\)\\.length`).exec(treeSrc);
      if (r) return sketches.filter((s) => s.rarity === r[1]).length;
      return undefined;
    };
    for (const [k, re] of Object.entries(FEAT_HELPERS)) { const m = re.exec(treeSrc); if (m) out.featHelpers[k] = m[1]; }
    const helperNames = new Set(Object.values(out.featHelpers));
    const t = (key) => (typeof strings[key] === 'string' ? strings[key] : '');
    for (const obj of topLevelObjects(text)) {
      const head = /^\{id:(?:"([^"]+)"|([\w$]+)),category:"([^"]+)"/.exec(obj);
      if (!head) continue;
      const id = head[1] || constOf(head[2]);
      if (typeof id !== 'string') continue;
      let progress = null;
      const at = obj.indexOf('getProgress:');
      if (at !== -1) {
        progress = obj.slice(at + 'getProgress:'.length, -1);
        try { new vm.Script(`(${progress})`); } catch { progress = null; }
      }
      // Names the progress code uses that are module constants (targets like 120 days).
      if (progress) {
        for (const m of progress.matchAll(/(?<![.\w$])([A-Za-z_$][\w$]*)(?![\w$]*\s*:)/g)) {
          const name = m[1];
          if (['e', 't', 'o', 'a', 'Math', 'Object', 'void', 'Number', 'new', 'Set'].includes(name) || helperNames.has(name) || name in out.featConsts) continue;
          const v = constOf(name);
          if (v !== undefined) out.featConsts[name] = v;
        }
      }
      const key = id.toUpperCase();
      out.feats.push({
        id, category: head[3],
        name: t(`MEDAL_${key}_NAME`) || pretty(id),
        task: t(`MEDAL_${key}_TASK`),
        desc: t(`MEDAL_${key}_DESC`),
        auto: /autoPurchase:!0/.test(obj) || undefined,
        progress,
      });
    }
  } catch (err) { log.push(`Feat medals not read: ${err.message}`); }
  // Gallery (Feng Shui) feats are checked when the Gallery list changes: the listed sketches
  // must sit next to each other, in this order. Two more need a run of one artist's art.
  try {
    for (const m of storeSrc.matchAll(/!\w+\.has\("(\w+)"\)&&\w+\(\[((?:"[^"]*",?)+)\]\)/g)) {
      out.galleryFeats.push({ id: m[1], sketches: JSON.parse(`[${m[2]}]`) });
    }
    for (const m of storeSrc.matchAll(/\w+===?"([^"]+)"\?\w+\+1:0,\w+>=(\d+)&&\w+\("(\w+)"\)/g)) {
      out.galleryArtistFeats.push({ id: m[3], artist: m[1], count: Number(m[2]) });
    }
  } catch (err) { log.push(`Gallery feats not read: ${err.message}`); }
  log.push(`Feat medals: ${out.feats.length} (${out.feats.filter((f) => f.progress).length} with progress), helpers ${Object.keys(out.featHelpers).length}/${Object.keys(FEAT_HELPERS).length}, gallery ${out.galleryFeats.length}+${out.galleryArtistFeats.length}`);
  return out;
}

const pretty = (id) => String(id).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

// ---------- number formatting (port of the game's default "standard" notation) ----------

const SUFFIX = { 1: 'K', 2: 'M', 3: 'B', 4: 'T', 5: 'Qa', 6: 'Qi', 7: 'Sx', 8: 'Sp', 9: 'Oc', 10: 'No' };
const trimZeros = (s) => s.replace(/\.0+$/, '').replace(/(\.[0-9]*?)0+$/, '$1');
const short = (x) => {
  const a = Math.abs(x);
  return trimZeros(a >= 100 ? x.toFixed(0) : a >= 10 ? x.toFixed(1) : x.toFixed(2));
};
function scientific(v) {
  let m = v.mantissa, e = v.exponent;
  if (m >= 9.995) { m /= 10; e += 1; }
  return `${short(m)}e${e}`;
}
function formatStandard(v) {
  const n = v.toNumber();
  if (v.mantissa === 0) return '0';
  const a = Math.abs(n);
  if (a < 1e4) return trimZeros(n.toFixed(a >= 1e3 ? 1 : 2));
  let group = Math.floor((v.exponent + 1e-12) / 3);
  let lead = v.mantissa * Math.pow(10, v.exponent - group * 3);
  if (lead >= 999.5) { group += 1; lead /= 1000; }
  if (group >= 10) return scientific(v);
  return short(lead) + (SUFFIX[group] || '');
}
function formatPlain(v) {
  if (v.exponent > 15) return scientific(v);
  return Math.round(v.toNumber()).toLocaleString('en-US');
}

// ---------- main ----------

// Bump when the shape of sketches.json changes, so the app re-extracts.
const DATA_VERSION = 15;
const QUESTION_TYPES = ['rarity', 'name', 'flavor', 'stat', 'artist', 'hp', 'attack'];

const RARITIES = ['scrap', 'rough', 'framed', 'opus', 'masterpiece'];
// Stats the "special stat" question never asks about (from the game's quiz code).
const COMMON_STATS_FALLBACK = ['maxHp', 'attack', 'minDamage', 'maxDamage', 'attackSpeed', 'critChance',
  'critDmg', 'armor', 'accuracy', 'armorPen', 'execute', 'parryDmg', 'glancingBlow', 'immunities', 'vulnerability'];

function extract(gameDir = DEFAULT_GAME_DIR, outDir = DEFAULT_OUT_DIR) {
  const asarPath = asarPathFor(gameDir);
  const artDir = path.join(outDir, 'art');
  if (!fs.existsSync(asarPath)) throw new Error(`Could not find ${asarPath}`);
  const log = [];
  const asar = openAsar(asarPath);
  const assets = asar.dir(['dist', 'assets']);
  const findAsset = (prefix) => {
    const name = Object.keys(assets.files).find((k) => k.startsWith(prefix) && k.endsWith('.js'));
    if (!name) throw new Error(`No ${prefix}*.js in the game bundle; the game layout may have changed.`);
    return asar.read(assets.files[name]).toString('utf8');
  };

  const jsx = { jsx: () => null, jsxs: () => null, Fragment: null };
  const dataExports = evalModule(findAsset('data-sketches-'), { j: jsx, a: Num });
  let skillTreeSrc = null;
  try { skillTreeSrc = findAsset('data-skill-tree-'); } catch (err) { log.push(`Strategy data not read: ${err.message}`); }
  const localeExports = evalModule(findAsset('locale-en-'), {});
  const strings = Object.values(localeExports).find((v) => v && typeof v === 'object' && 'RARITY_SCRAP' in v);
  if (!strings) throw new Error('Could not find the English strings table.');

  const isSketchList = (v) => Array.isArray(v) && v.length > 50 &&
    v.every((s) => s && typeof s.id === 'string' && s.imagePath && Array.isArray(s.artist) && s.stats);
  const lists = Object.values(dataExports).filter(isSketchList).sort((a, b) => b.length - a.length);
  if (!lists.length) throw new Error('Could not find the sketch list in the game data.');
  const sketches = lists[0];
  const statDefs = Object.values(dataExports).find((v) => v && !Array.isArray(v) && typeof v === 'object' && v.maxHp && v.maxHp.label);
  if (!statDefs) throw new Error('Could not find the stat definitions in the game data.');

  let commonStats = COMMON_STATS_FALLBACK;
  const storeSrc = findAsset('game-store-');
  const secretCodes = extractSecretCodes(storeSrc, log);
  const m = /new Set\((\["maxHp","attack"[^\]]*\])\)/.exec(storeSrc);
  if (m) commonStats = JSON.parse(m[1]);
  const common = new Set(commonStats);
  const specialKeys = Object.keys(statDefs).filter((k) => !common.has(k));

  const t = (key, fallback) => (typeof strings[key] === 'string' ? strings[key] : fallback);
  const idKey = (s) => s.id.toUpperCase().replace(/\s/g, '_');
  const artFile = (s, i) => {
    const p = s.imagePath;
    if (s.artist.length <= 1) return path.posix.basename(p);
    const dot = p.lastIndexOf('.');
    return path.posix.basename(dot === -1 ? `${p}_${i}` : `${p.slice(0, dot)}_${i}${p.slice(dot)}`);
  };

  fs.mkdirSync(artDir, { recursive: true });
  for (const f of fs.readdirSync(artDir)) fs.unlinkSync(path.join(artDir, f));
  const artEntries = asar.dir(['dist', 'assets', 'sketches']).files;

  const records = [];
  const missingArt = [];
  for (const s of sketches) {
    if (!RARITIES.includes(s.rarity) || s.id === 'custom_challenge' || s.imagePath.startsWith('data:')) continue;
    const hp = new Num(s.stats.maxHp), atk = new Num(s.stats.attack);
    const specials = specialKeys
      .filter((k) => s.stats[k] !== undefined && new Num(s.stats[k]).toNumber() > 0)
      .map((k) => t(`STAT_${k.toUpperCase()}_FULL`, statDefs[k].label));
    const versions = Math.max(1, s.artist.length);
    for (let i = 0; i < versions; i++) {
      const file = artFile(s, i);
      if (!artEntries[file]) { missingArt.push(file); continue; }
      fs.writeFileSync(path.join(artDir, file), asar.read(artEntries[file]));
      const flavorKey = versions <= 1 ? `SKETCH_${idKey(s)}_FLAVOR` : `SKETCH_${idKey(s)}_FLAVOR_${i}`;
      records.push({
        id: `${s.id}:${i}`,
        sketchId: s.id,
        version: i,
        versions,
        file,
        name: t(`SKETCH_${idKey(s)}_NAME`, s.name),
        rarity: t(`RARITY_${s.rarity.toUpperCase()}`, s.rarity),
        rarityKey: s.rarity,
        flavor: t(flavorKey, s.flavorText[i] ?? s.flavorText[0] ?? ''),
        artist: s.artist[i] || '',
        // The game does not ask the artist question for these two rarities.
        artistAsked: s.rarity !== 'opus' && s.rarity !== 'masterpiece',
        hp: formatStandard(hp),
        hpPlain: formatPlain(hp),
        attack: formatStandard(atk),
        attackPlain: formatPlain(atk),
        specials,
      });
    }
  }
  asar.close();

  // The question sentences, so the overlay can tell which one is on screen.
  const questions = {};
  for (const type of QUESTION_TYPES) {
    const text = strings[`POP_CRITIQUE_QUESTION_${type.toUpperCase()}`];
    if (typeof text === 'string') questions[type] = text;
  }

  // Combat stats and currency rewards per sketch, plus the concept milestone thresholds,
  // for the "what to fight" panel. Thresholds are stored as powers of ten because the
  // later ones are too large for ordinary numbers.
  const finite = (v) => { const x = new Num(v).toNumber(); return Number.isFinite(x) ? x : null; };
  // The game's stat table: base value, categories (which universe multiplier scales an enemy's
  // stat) and whether it is decay-immune (never scaled by category). Used by the fight simulator.
  const statTable = Object.values(statDefs)
    .filter((d) => d && typeof d.key === 'string' && Array.isArray(d.categories) && d.baseValue !== undefined && d.baseValue !== null)
    .map((d) => ({ key: d.key, base: finite(d.baseValue), cats: d.categories.slice(), decayImmune: !!d.isDecayImmune }));
  const sketchInfo = sketches.filter((s) => RARITIES.includes(s.rarity)).map((s) => ({
    id: s.id,
    name: t(`SKETCH_${idKey(s)}_NAME`, s.name),
    rarity: s.rarity,
    // immunities is a list of stat names; vulnerability is [stat, multiplier]. Both stay lists.
    stats: Object.fromEntries(Object.entries(s.stats).map(([k, v]) => [k, Array.isArray(v)
      ? v.map((x) => (typeof x === 'string' ? x : finite(x))).filter((x) => x !== null) : finite(v)]).filter(([, v]) => v !== null)),
    // Stats each win adds to yours ({stat, amount}), e.g. attack, maxHp, armor.
    statRewards: (s.rewards || []).map((r) => ({ stat: r.statName, amount: finite(r.amount) })).filter((r) => typeof r.stat === 'string' && r.amount !== null),
    rewards: (s.currencyRewards || []).map((c) => ({ currency: c.name, amount: finite(c.amount) || 0 })),
  }));
  const thresholds = Object.values(dataExports).find((v) => Array.isArray(v) && v.length >= 5 &&
    v.every((x) => x instanceof Num) && Math.abs(v[0].toNumber() - 1618) < 1);
  const milestonesLog10 = thresholds ? thresholds.map((x) => Math.log10(x.mantissa) + x.exponent) : [];
  const currencyOrder = Object.values(dataExports).find((v) => Array.isArray(v) && v[0] === 'Graphite' && v.includes('Wax')) || [];

  // For the Strategy tab: skills, shop upgrades and universes.
  let progression = { skills: [], shopUpgrades: [], universes: [] };
  try {
    if (skillTreeSrc) progression = extractProgression(skillTreeSrc, log);
  } catch (err) { log.push(`Strategy data not read: ${err.message}`); }
  // Sketch stats come from the Steam data; names of stat-reward sketches are already in sketchInfo.
  let featData = {};
  if (skillTreeSrc) featData = extractFeats(skillTreeSrc, storeSrc, strings, sketches, log);
  log.push(`Strategy data: ${progression.skills.length} skills, ${progression.shopUpgrades.length} shop upgrades, ${progression.universes.length} universes`);

  const out = {
    version: DATA_VERSION,
    generatedAt: new Date().toISOString(),
    gameDir,
    asarMtime: fs.statSync(asarPath).mtimeMs,
    count: records.length,
    questions,
    currencyOrder,
    milestonesLog10,
    sketchInfo,
    statTable,
    ...progression,
    ...featData,
    secretCodes,
    records,
  };
  fs.writeFileSync(path.join(outDir, 'sketches.json'), JSON.stringify(out, null, 1));
  log.push(`Sketch lists found: ${lists.map((l) => l.length).join(', ')} (using ${sketches.length})`);
  log.push(`Special stats tracked: ${specialKeys.length}`);
  log.push(`Wrote ${records.length} artwork records for ${new Set(records.map((r) => r.sketchId)).size} sketches`);
  if (missingArt.length) log.push(`Artwork missing from the bundle (${missingArt.length}): ${missingArt.slice(0, 10).join(', ')}`);
  return { out, log };
}

module.exports = { extract, asarPathFor, DEFAULT_GAME_DIR, DEFAULT_OUT_DIR, DATA_VERSION, openAsar, evalModule, Num };

if (require.main === module) {
  try {
    const gameDir = process.argv[2] || process.env.REJECTED_DRAFT_DIR || DEFAULT_GAME_DIR;
    console.log(extract(gameDir).log.join('\n'));
  } catch (err) {
    console.error(`${err.message}\nPass the game's install folder as the first argument if it is installed elsewhere.`);
    process.exit(1);
  }
}
