/* global Matcher, api */

const $ = (id) => document.getElementById(id);
const video = $('video');
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });

let records = [];
let artDir = '';
let matcher = null;
let stream = null;
let shownIndex = -1;
let shownQuestion = '';
let questionFor = { index: -1, type: '' }; // last question read for the artwork on screen
let lastMatchAt = 0;

$('close').addEventListener('click', () => api.close());
$('minimize').addEventListener('click', () => api.minimize());

function setStatus(kind, text) {
  $('dot').className = `dot ${kind}`;
  $('status').textContent = text;
}

function showIdle(text, hint = '') {
  $('card').hidden = true;
  $('idle').hidden = false;
  $('idle-text').textContent = text;
  $('idle-hint').textContent = hint;
  shownIndex = -1;
  shownQuestion = '';
}

const QUESTION_LABELS = {
  rarity: 'Rarity', name: 'Name', flavor: 'Flavor text', stat: 'Special stat',
  artist: 'Artist', hp: 'Base HP', attack: 'Base Attack',
};

// Shows the answer to the question being asked, or hides the banner when it is not known.
function showAnswer(rec, type) {
  const card = $('card');
  card.classList.toggle('has-question', Boolean(type));
  for (const el of card.querySelectorAll('[data-q]')) el.classList.toggle('asked', el.dataset.q === type);
  $('answer').hidden = !type;
  if (!type) return;
  let text = '', sub = '';
  if (type === 'rarity') text = rec.rarity;
  else if (type === 'name') text = rec.name;
  else if (type === 'flavor') text = rec.flavor;
  else if (type === 'artist') text = rec.artist;
  else if (type === 'hp') { text = rec.hp; sub = rec.hpPlain !== rec.hp ? rec.hpPlain : ''; }
  else if (type === 'attack') { text = rec.attack; sub = rec.attackPlain !== rec.attack ? rec.attackPlain : ''; }
  else if (type === 'stat') {
    text = rec.specials.join(' · ');
    sub = rec.specials.length > 1 ? 'Only one of these will be among the options.' : '';
  }
  $('answer-q').textContent = `Answer · ${QUESTION_LABELS[type]}`;
  $('answer-text').textContent = text || '—';
  $('answer-sub').textContent = sub;
}

function fileUrl(file) {
  return `file:///${artDir.replace(/\\/g, '/')}/${encodeURIComponent(file)}`;
}

function showMatch(result) {
  const rec = records[result.index];
  if (result.index !== shownIndex) {
    // A quiz question is on screen: bring the answers forward.
    if (activeTab !== 'critique') selectTab('critique');
    shownIndex = result.index;
    shownQuestion = '?'; // force the answer banner to refresh for the new artwork
    $('idle').hidden = true;
    $('card').hidden = false;
    $('art').src = fileUrl(rec.file);
    $('name').textContent = rec.name;
    $('rarity').textContent = rec.rarity;
    $('hp').textContent = rec.hp;
    $('hp-plain').textContent = rec.hpPlain !== rec.hp ? rec.hpPlain : '';
    $('attack').textContent = rec.attack;
    $('attack-plain').textContent = rec.attackPlain !== rec.attack ? rec.attackPlain : '';

    const specials = $('specials');
    specials.textContent = rec.specials.length ? rec.specials.join(' · ') : 'None (not asked for this sketch)';
    specials.classList.toggle('muted', !rec.specials.length);

    const artist = $('artist');
    artist.textContent = rec.artistAsked ? rec.artist : `${rec.artist} (not asked for ${rec.rarity})`;
    artist.classList.toggle('muted', !rec.artistAsked);

    $('flavor').textContent = `“${rec.flavor}”`;

    // Artworks that look almost identical: list what would differ.
    const others = result.lookalikes.map((i) => records[i]);
    const altRow = $('alt-row');
    altRow.hidden = !others.length;
    if (others.length) {
      $('alt').textContent = others
        .map((o) => (o.sketchId === rec.sketchId
          ? `${o.artist}: “${o.flavor}”`
          : `${o.name} (${o.rarity}, HP ${o.hp}, ATK ${o.attack})`))
        .join('  |  ');
    }
  }
  // Keep the last question read for this artwork if a frame's reading fails.
  if (questionFor.index !== result.index) questionFor = { index: result.index, type: '' };
  if (result.question) questionFor.type = result.question.type;
  if (questionFor.type !== shownQuestion) {
    shownQuestion = questionFor.type;
    showAnswer(rec, shownQuestion);
  }
  const version = rec.versions > 1 ? ` · artwork ${rec.version + 1} of ${rec.versions}` : '';
  $('foot').textContent = `Match ${(result.score * 100).toFixed(0)}%${version}`;
  setStatus('match', 'Matched');
}

async function connect() {
  const id = await api.findGame();
  if (!id) return false;
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id, maxWidth: 4096, maxHeight: 4096, maxFrameRate: 8 } },
  });
  const track = stream.getVideoTracks()[0];
  track.addEventListener('ended', () => { stream = null; });
  video.srcObject = stream;
  await video.play();
  return true;
}

function grabFrame() {
  const w = video.videoWidth, h = video.videoHeight;
  if (!w || !h || video.readyState < 2) return null;
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  ctx.drawImage(video, 0, 0);
  const image = ctx.getImageData(0, 0, w, h);
  return { data: image.data, width: w, height: h, bgr: false };
}

// --record only: log what the matcher saw and keep a frame whenever the screen changes.
let debug = false;
let debugLast = '';
let debugFrameAt = 0;
let debugSig = null;

// Coarse brightness map of the middle of the frame; changes when a dialog opens or a question changes.
function frameSignature(frame) {
  const n = 8, sig = new Float32Array(n * n);
  const x0 = frame.width * 0.2, y0 = frame.height * 0.1, cw = (frame.width * 0.6) / n, ch = (frame.height * 0.8) / n;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      let sum = 0, count = 0;
      for (let y = Math.floor(y0 + j * ch); y < y0 + (j + 1) * ch; y += 6) {
        for (let x = Math.floor(x0 + i * cw); x < x0 + (i + 1) * cw; x += 6) {
          const p = (y * frame.width + x) * 4;
          sum += frame.data[p] + frame.data[p + 1] + frame.data[p + 2];
          count++;
        }
      }
      sig[j * n + i] = sum / (3 * count);
    }
  }
  return sig;
}

function debugRecord(frame, result) {
  if (!debug) return;
  const rec = result.state === 'match' ? records[result.index] : null;
  const asked = result.state === 'match' && result.question ? result.question.type : 'unknown';
  const key = result.state === 'match' ? `match ${rec ? rec.file : `index ${result.index}`} question=${asked}` : result.state;
  const d = result.dialog ? ` dialog=${result.dialog.x0},${result.dialog.y0}-${result.dialog.x1},${result.dialog.y1}` : '';
  const m = result.state === 'match' ? ` score=${result.score.toFixed(3)} rect=${Math.round(result.rect.x)},${Math.round(result.rect.y)} size=${Math.round(result.rect.size)}` : '';
  const b = result.state === 'searching' ? ` best=${result.bestScore.toFixed(3)}` : '';
  const line = `${key}${m}${b}${d}`;
  if (key !== debugLast) {
    debugLast = key;
    api.debugLog(`${line} frame=${frame.width}x${frame.height}`);
  }
  const sig = frameSignature(frame);
  let diff = 255;
  if (debugSig) { diff = 0; for (let i = 0; i < sig.length; i++) diff = Math.max(diff, Math.abs(sig[i] - debugSig[i])); }
  if (diff > 5 && performance.now() - debugFrameAt > 700) {
    debugSig = sig;
    debugFrameAt = performance.now();
    canvas.toBlob(async (blob) => { if (blob) api.debugFrame(await blob.arrayBuffer(), line); }, 'image/png');
  }
}

async function tick() {
  let delay = 250;
  try {
    if (!stream) {
      matcher.reset();
      showIdle('Rejected Draft is not running', 'Waiting for the game window…');
      setStatus('', 'No game');
      if (!(await connect())) delay = 2500;
    } else {
      const frame = grabFrame();
      if (frame) {
        let result;
        try {
          result = matcher.process(frame);
          debugRecord(frame, result);
        } catch (err) {
          // A matching bug must not look like a capture failure.
          if (debug) api.debugLog(`matcher error: ${err.stack || err}`);
          matcher.reset();
          result = { state: 'idle' };
        }
        if (result.state === 'match') {
          lastMatchAt = performance.now();
          showMatch(result);
        } else if (result.state === 'searching') {
          // Keep the last card briefly so it does not flicker between questions.
          if (performance.now() - lastMatchAt > 700) {
            showIdle('Pop Critique is open', 'Waiting for artwork to appear…');
          }
          setStatus('watching', 'Quiz open');
        } else {
          showIdle('Watching the game', 'Open Pop Critique and the answers will appear here.');
          setStatus('watching', 'Watching');
        }
      }
    }
  } catch (err) {
    if (debug) api.debugLog(`capture error: ${err.stack || err}`);
    stream = null;
    setStatus('error', 'Capture error');
    showIdle('Could not capture the game window', String(err.message || err));
    delay = 2500;
  }
  setTimeout(tick, delay);
}

// ---------- Tabs ----------

let activeTab = 'critique';
const READS_SAVE = new Set(['strategy', 'brush', 'matrix', 'presets', 'uni']); // tabs filled from the save

function selectTab(name) {
  activeTab = name;
  for (const btn of document.querySelectorAll('.tab')) btn.classList.toggle('active', btn.dataset.tab === name);
  $('tab-critique').hidden = name !== 'critique';
  $('tab-strategy').hidden = name !== 'strategy';
  $('tab-redraw').hidden = name !== 'redraw';
  $('tab-brush').hidden = name !== 'brush';
  $('tab-matrix').hidden = name !== 'matrix';
  $('tab-presets').hidden = name !== 'presets';
  $('tab-uni').hidden = name !== 'uni';
  try { localStorage.setItem('tab', name); } catch { /* not remembered */ }
  if (READS_SAVE.has(name)) { strategyShown = ''; pollStrategy(); }
  if (name === 'redraw') { redrawShown = ''; pollRedraw(); }
}

for (const btn of document.querySelectorAll('.tab')) btn.addEventListener('click', () => selectTab(btn.dataset.tab));

// ---------- Strategy tab ----------

const sectionOpen = {};   // section title -> open/closed, as the user left it
let strategyShown = '';   // last rendered content, to avoid redrawing (and losing scroll) for nothing
let strategyTimer = null;

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderStrategy(result) {
  const key = JSON.stringify([result.sections || result.error, result.matrix]);
  const foot = $('strategy-foot');
  if (result.ok && result.readAt) {
    foot.textContent = `From your save at ${new Date(result.readAt).toLocaleTimeString()}${result.universe ? ` · universe ${result.universe}` : ''} · fight odds are simulated`;
  }
  if (key === strategyShown) return;
  strategyShown = key;
  // Sections marked tab: 'brush', 'presets' or 'uni' go to those tabs, the rest to Strategy.
  for (const [tab, keep] of [['strategy', (s) => !s.tab], ['brush', (s) => s.tab === 'brush'], ['presets', (s) => s.tab === 'presets'], ['uni', (s) => s.tab === 'uni']]) {
    $(`${tab}-empty`).hidden = result.ok;
    if (!result.ok) { $(`${tab}-empty`).textContent = result.error; $(`${tab}-body`).replaceChildren(); continue; }
    renderSections(tab, result.sections.filter(keep));
  }
  $('matrix-empty').hidden = Boolean(result.ok && result.matrix);
  if (!result.ok) $('matrix-empty').textContent = result.error;
  else if (!result.matrix) $('matrix-empty').textContent = 'No brushes yet.';
  renderMatrix(result.ok ? result.matrix : null);
}

// Matrix tab: one table per effect group (best owned, worn, next brush), then each brush.
const fmtX = (v) => `×${v >= 1e4 ? `${Math.round(v / 100) / 10}K` : v}`;
function badge(text, cls) { return el('span', `badge ${cls}`, text); }

function renderMatrix(m) {
  const body = el('div');
  body.id = 'matrix-body';
  if (m) {
    const open = (title, fallback) => (title in sectionOpen ? sectionOpen[title] : fallback);
    const section = (title, content, isOpen = true, extra) => {
      const details = el('details');
      details.open = open(`matrix:${title}`, isOpen);
      details.addEventListener('toggle', () => { sectionOpen[`matrix:${title}`] = details.open; });
      const summary = el('summary', '', title);
      if (extra) summary.append(extra);
      details.append(summary, content);
      body.append(details);
    };

    // Summary.
    const top = el('div', 'items');
    const head = el('div', 'item kind-ok');
    head.append(el('div', 'item-text', `You have ${m.counts.owned} of ${m.counts.total} brush effects`));
    if (m.counts.missing.length) head.append(el('div', 'item-sub', `Missing: ${m.counts.missing.join(', ')}`));
    top.append(head);
    section('Overview', top);

    // Effect tables.
    for (const g of m.groups) {
      const table = el('table', 'fx');
      const hr = el('tr');
      for (const [t, c] of [['Effect', 'name'], ['Best owned', ''], ['Worn', ''], ['Next brush', '']]) hr.append(el('th', c, t));
      table.append(hr);
      for (const r of g.rows) {
        const tr = el('tr', r.works ? '' : 'dead');
        const name = el('td', 'name', r.label);
        if (!r.works) name.append(el('span', 'muted-tag', 'no effect here'));
        const best = el('td');
        if (r.best) {
          best.append(el('div', 'val', fmtX(r.best.value)), el('div', 'src', `${r.best.name} · Tier ${r.best.tier}`));
        } else best.append(badge('Missing', 'bad'));
        const worn = el('td', r.worn ? 'val' : 'none', r.worn ? fmtX(r.worn) : '–');
        const next = el('td', r.next ? 'val' : 'none', r.next ? fmtX(r.next) : '–');
        if (r.next && r.upgrade) next.append(badge(r.best ? 'Upgrade' : 'New', 'good'));
        tr.append(name, best, worn, next);
        table.append(tr);
      }
      const wrap = el('div', 'items');
      wrap.append(table);
      const missing = g.rows.filter((r) => !r.best).length;
      section(g.title, wrap, true, missing ? el('span', 'count', `${missing} missing`) : null);
    }

    // Each brush.
    const list = el('div', 'items');
    for (const b of m.brushes) {
      const row = el('div', `item brush-row${b.equipped ? ' kind-do' : ''}${b.staged ? ' staged' : ''}`);
      const title = el('div', 'item-text', `${b.name} · Tier ${b.tier}${b.plus}`);
      if (b.equipped) title.append(badge('Equipped', 'good'));
      if (b.locked) title.append(badge('Locked', 'plain'));
      if (b.staged) title.append(badge('Staged for recycling', 'plain'));
      const fx = el('div', 'item-sub');
      b.effects.forEach((e, i) => {
        if (i) fx.append(document.createTextNode(' · '));
        const span = el('span', `${e.best ? 'is-best' : ''}${e.works ? '' : ' is-dead'}`, `${e.label} ${fmtX(e.value)}`);
        if (e.best) span.title = 'Your best for this effect';
        if (!e.works) span.title = 'No effect in this universe';
        fx.append(span);
      });
      row.append(title, fx);
      list.append(row);
    }
    section(`Your Brushes (${m.brushes.length})`, list, true);

    if (m.pending.length) {
      const pl = el('div', 'items');
      for (const p of m.pending) {
        const row = el('div', 'item kind-focus');
        row.append(el('div', 'item-text', `Tier ${p.tier}${p.plus} Brush`));
        const fx = el('div', 'item-sub');
        p.effects.forEach((e, i) => {
          if (i) fx.append(document.createTextNode(' · '));
          fx.append(el('span', e.upgrade ? 'is-best' : '', `${e.label} ${fmtX(e.value)}${e.upgrade ? ' ▲' : ''}`));
        });
        row.append(fx);
        pl.append(row);
      }
      section('Next Brush', pl, true);
    }

    const ranges = el('div', 'items');
    const rt = el('table', 'fx ranges');
    const r1 = el('tr'), r2 = el('tr');
    for (const r of m.ranges) { r1.append(el('th', '', `Tier ${r.tier}`)); r2.append(el('td', '', `${fmtX(r.lo)}–${fmtX(r.hi).slice(1)}`)); }
    rt.append(r1, r2);
    ranges.append(rt, el('div', 'item-sub', 'Value range of one effect on a Brush of each Tier. Green marks your best for an effect; greyed effects do nothing in this universe.'));
    section('Tier Ranges', ranges, false);
  }
  $('matrix-body').replaceWith(body);
}

function renderSections(tab, sections) {
  const body = el('div');
  for (const section of sections) {
    const details = el('details');
    details.open = section.title in sectionOpen ? sectionOpen[section.title] : !section.collapsed;
    details.addEventListener('toggle', () => { sectionOpen[section.title] = details.open; });
    const summary = el('summary', '', section.title);
    const todo = section.items.filter((i) => i.kind === 'do').length;
    if (todo && section.title !== 'Do now') summary.append(el('span', 'count', `${todo} to do`));
    details.append(summary);
    const list = el('div', 'items');
    for (const item of section.items) {
      const row = el('div', `item kind-${item.kind}`);
      row.append(el('div', 'item-text', item.text));
      if (item.sub) row.append(el('div', 'item-sub', item.sub));
      if (typeof item.bar === 'number') {
        const meter = el('div', 'meter');
        const fill = el('span');
        fill.style.width = `${Math.round(Math.max(0, Math.min(1, item.bar)) * 100)}%`;
        meter.append(fill);
        row.append(meter);
      }
      list.append(row);
    }
    details.append(list);
    body.append(details);
  }
  const main = $(tab);
  const scroll = main.scrollTop;
  $(`${tab}-body`).replaceWith(body);
  body.id = `${tab}-body`;
  main.scrollTop = scroll;
}

// The game saves about every 10 seconds; re-read while the tab is open.
async function pollStrategy() {
  clearTimeout(strategyTimer);
  if (!READS_SAVE.has(activeTab)) return;
  try {
    renderStrategy(await api.strategy());
  } catch (err) {
    renderStrategy({ ok: false, error: String(err.message || err) });
  }
  strategyTimer = setTimeout(pollStrategy, 5000);
}

// ---------- Redraw tab ----------
// The Rough-and-up sketches in the current Redraw, from the save. Sketches you have never beaten
// are marked New, and the taskbar flashes once when a Redraw brings one.

const RARITY_NAME = { rough: 'Rough', framed: 'Framed', opus: 'Opus', masterpiece: 'Masterpiece' };
let redrawShown = '';
let redrawTimer = null;
let flashedRedraw = null; // Redraw number the taskbar last flashed for (null until the first reading)

function redrawRow(s, maxVictories) {
  const row = el('div', `item ${s.isNew ? 'kind-do' : 'kind-ok'}`);
  const text = el('div', 'item-text', `${s.place ? `#${s.place} ` : ''}${s.name}`);
  if (s.isNew) text.append(badge('New', 'good'));
  if (s.guaranteed) text.append(badge('Guaranteed', 'plain'));
  if (s.bonus) text.append(badge('Bonus', 'plain'));
  if (s.hidden) text.append(badge('Hidden', 'plain'));
  if (s.wins > 0) text.append(badge(maxVictories ? `Beaten ${s.wins}/${maxVictories}` : `Beaten ${s.wins}`, 'plain'));
  row.append(text);
  if (s.isNew) {
    const seen = { unscrambled: 'Unscrambled, never beaten', encountered: 'Encountered, never beaten', never: 'Never seen before' }[s.seen];
    row.append(el('div', 'item-sub', seen));
  }
  return row;
}

function renderRedraw(r) {
  const foot = $('redraw-foot');
  $('redraw-empty').hidden = r.ok;
  if (!r.ok) {
    // A save caught mid-write: keep what is on screen and try again on the next poll.
    if (r.retry && redrawShown) return;
    $('redraw-empty').textContent = r.error;
    $('redraw-body').replaceChildren();
    foot.textContent = '';
    redrawShown = '';
    return;
  }
  const secs = Math.round(r.saveAgeMs / 1000);
  foot.textContent = `From your save at ${new Date(r.readAt).toLocaleTimeString()} · saved ${secs < 2 ? 'just now' : `${secs}s ago`} · the game saves about every 10s`;

  const newCount = r.groups.reduce((n, g) => n + g.sketches.filter((s) => s.isNew).length, 0);
  if (flashedRedraw !== null && r.redrawCount !== flashedRedraw && newCount > 0) api.attention();
  flashedRedraw = r.redrawCount;

  const key = JSON.stringify([r.redrawCount, r.scrapCount, r.groups]);
  if (key === redrawShown) return;
  redrawShown = key;

  const body = el('div');
  const head = el('div', 'item kind-note');
  const total = r.scrapCount + r.groups.reduce((n, g) => n + g.sketches.length, 0);
  head.append(el('div', 'item-text', `Redraw ${r.redrawCount} · ${total} sketches (${r.scrapCount} Scrap)${newCount ? ` · ${newCount} new` : ''}`));
  body.append(head);

  for (const g of r.groups) {
    const title = RARITY_NAME[g.rarity];
    const details = el('details');
    const id = `redraw:${title}`;
    details.open = id in sectionOpen ? sectionOpen[id] : g.chance > 0 || g.sketches.length > 0;
    details.addEventListener('toggle', () => { sectionOpen[id] = details.open; });
    const summary = el('summary', '', `${title} (${g.sketches.length})`);
    const fresh = g.sketches.filter((s) => s.isNew).length;
    if (fresh) summary.append(el('span', 'count', `${fresh} new`));
    details.append(summary);
    const list = el('div', 'items');
    const about = el('div', 'item kind-note');
    about.append(el('div', 'item-sub', `${Math.round(g.chance * 10) / 10}% roll chance · unlocked ${g.unlockedCount}/${g.total}`
      + (g.furthest ? ` · furthest #${g.furthest.place} ${g.furthest.name}` : '')));
    list.append(about);
    if (!g.sketches.length) {
      const none = el('div', 'item kind-skip');
      none.append(el('div', 'item-text', 'None this Redraw'));
      list.append(none);
    }
    for (const s of g.sketches) list.append(redrawRow(s, r.maxVictories));
    details.append(list);
    body.append(details);
  }

  const main = $('redraw');
  const scroll = main.scrollTop;
  $('redraw-body').replaceWith(body);
  body.id = 'redraw-body';
  main.scrollTop = scroll;
}

async function pollRedraw() {
  clearTimeout(redrawTimer);
  if (activeTab !== 'redraw') return;
  try {
    renderRedraw(await api.redraw());
  } catch (err) {
    renderRedraw({ ok: false, error: String(err.message || err) });
  }
  redrawTimer = setTimeout(pollRedraw, 2000);
}

// ---------- Cooldown strips (Showdown, Meditation) ----------

const TIMERS = ['showdown', 'meditation'];
let cooldowns = null;          // latest reading from the game's save
const timerWasReady = {};

// Date-limited secret codes usable today. Flashes the taskbar once per code per day.
let codesShown = '';
function renderCodeAlerts(codes) {
  const key = codes.map((c) => c.text).join('|');
  if (key === codesShown) return;
  codesShown = key;
  const box = $('code-alerts');
  box.replaceChildren(...codes.map((c) => {
    const row = el('div', 'code-alert');
    const line = el('div', '', 'Code usable today: ');
    line.append(el('span', 'code', c.text), ` (${c.reward})`);
    row.append(line, el('div', 'sub', "Redeem it in the game's Secret Codes window."));
    return row;
  }));
  box.hidden = !codes.length;
  const today = new Date().toDateString();
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem('codeAlertsSeen') || '{}'); } catch { /* none yet */ }
  const fresh = codes.filter((c) => seen[c.text] !== today);
  if (fresh.length) {
    api.attention();
    for (const c of fresh) seen[c.text] = today;
    try { localStorage.setItem('codeAlertsSeen', JSON.stringify(seen)); } catch { /* flash again next time */ }
  }
}

function renderTimers() {
  $('timers').hidden = !cooldowns;
  if (!cooldowns) return;
  renderCodeAlerts(cooldowns.codes || []);
  for (const name of TIMERS) {
    const t = cooldowns[name];
    const row = $(`timer-${name}`);
    const time = row.querySelector('.timer-time');
    const fill = row.querySelector('.timer-bar span');
    row.classList.toggle('locked', !t.unlocked);
    if (!t.unlocked) {
      row.classList.remove('ready');
      time.textContent = 'Locked';
      fill.style.width = '0';
      timerWasReady[name] = null;
      continue;
    }
    const left = t.start === null ? 0 : t.start + t.cooldownMs - Date.now();
    const ready = left <= 0;
    row.classList.toggle('ready', ready);
    if (ready) {
      time.textContent = 'Ready';
      fill.style.width = '100%';
    } else {
      const secs = Math.ceil(left / 1000);
      time.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
      fill.style.width = `${Math.max(0, Math.min(100, 100 * (1 - left / t.cooldownMs)))}%`;
    }
    // Draw attention once, at the moment a cooldown runs out.
    if (ready && timerWasReady[name] === false) api.attention();
    timerWasReady[name] = ready;
  }
}

async function pollCooldowns() {
  try {
    const reading = await api.cooldowns();
    if (reading) cooldowns = reading;
  } catch { /* keep the last reading */ }
  setTimeout(pollCooldowns, 5000);
}

function startTimers() {
  pollCooldowns();
  setInterval(renderTimers, 500);
}

async function start() {
  startTimers();
  // Reopen on the tab used last; it fills in once the game data has loaded.
  try { const t = localStorage.getItem('tab'); if (READS_SAVE.has(t) || t === 'redraw') selectTab(t); } catch { /* default tab */ }
  const init = await api.init();
  if (!init.ok) {
    setStatus('error', 'No data');
    showIdle('Could not load the sketch data', init.error);
    return;
  }
  records = init.records;
  artDir = init.artDir;
  matcher = Matcher.create(init.refs, { questions: init.questions });
  pollStrategy(); // the game data is loaded now, so the Strategy tab can work
  pollRedraw();
  window.__debug = { records, matcher, notes: init.notes };
  debug = await api.debugEnabled();
  tick();
}

start();
