/* global Matcher, api, icon */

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

// Small persisted preferences (text size, pin, details, open sections, last tab).
const prefs = {
  get(key, fallback) {
    try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not remembered */ }
  },
};

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

function pill(text, cls = '') { return el('span', `pill ${cls}`, text); }

let toastTimer = null;
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1400);
}

// ---------- Title bar ----------

$('close').addEventListener('click', () => api.close());
$('minimize').addEventListener('click', () => api.minimize());

// ---------- Settings (title bar button) ----------

const settings = $('settings');
function openSettings(open) {
  settings.hidden = !open;
  $('settings-btn').setAttribute('aria-expanded', String(open));
  if (open) renderUpdateStatus();
}
$('settings-btn').addEventListener('click', (e) => { e.stopPropagation(); openSettings(settings.hidden); });
document.addEventListener('click', (e) => { if (!settings.hidden && !settings.contains(e.target)) openSettings(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') openSettings(false); });

function setSwitch(node, on) { node.setAttribute('aria-checked', String(on)); }

// Text size.
const ZOOMS = [0.85, 0.95, 1, 1.1, 1.25, 1.4];
let zoomIndex = ZOOMS.indexOf(prefs.get('zoom', 1));
if (zoomIndex < 0) zoomIndex = ZOOMS.indexOf(1);
function applyZoom(step, announce) {
  zoomIndex = step === 0 ? ZOOMS.indexOf(1) : Math.max(0, Math.min(ZOOMS.length - 1, zoomIndex + (step || 0)));
  document.documentElement.style.zoom = String(ZOOMS[zoomIndex]);
  prefs.set('zoom', ZOOMS[zoomIndex]);
  $('zoom-value').textContent = `${Math.round(ZOOMS[zoomIndex] * 100)}%`;
  if (announce) toast(`Text size ${Math.round(ZOOMS[zoomIndex] * 100)}%`);
}
applyZoom(null, false);
$('zoom-in').addEventListener('click', () => applyZoom(1, false));
$('zoom-out').addEventListener('click', () => applyZoom(-1, false));
document.addEventListener('keydown', (e) => {
  if (!e.ctrlKey) return;
  if (e.key === '=' || e.key === '+') { applyZoom(1, true); e.preventDefault(); }
  else if (e.key === '-') { applyZoom(-1, true); e.preventDefault(); }
  else if (e.key === '0') { applyZoom(0, true); e.preventDefault(); }
});

// Always on top.
let pinned = prefs.get('pinned', true);
function applyPin() {
  setSwitch($('pin'), pinned);
  api.setPinned(pinned);
  prefs.set('pinned', pinned);
}
applyPin();
$('pin').addEventListener('click', () => { pinned = !pinned; applyPin(); });

// ---------- Updates ----------
// Opt-in: null = not asked yet, then true or false. While on, the main process checks every
// hour and downloads a newer version; when it is ready, a banner offers to restart into it.

let autoUpdate = prefs.get('autoUpdate', null);
let update = { state: 'idle', version: '' }; // latest status from the main process
let appVersion = '';
let packaged = false;
let dismissedReady = ''; // version whose "ready" banner was put off with Later (this session)

function setAutoUpdate(on) {
  autoUpdate = on;
  prefs.set('autoUpdate', on);
  setSwitch($('auto-update'), on === true);
  api.setAutoUpdate(on === true);
  renderNotice();
  renderUpdateStatus();
}
$('auto-update').addEventListener('click', () => setAutoUpdate(autoUpdate !== true));

const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function renderUpdateStatus() {
  const box = $('update-text').parentElement;
  const text = $('update-text');
  const action = $('update-action');
  const v = appVersion ? `Version ${appVersion}` : 'Version …';
  box.className = 'pop-status';
  action.hidden = false;
  action.textContent = 'Check now';
  switch (update.state) {
    case 'checking': text.textContent = 'Checking for updates…'; action.hidden = true; break;
    case 'downloading': text.textContent = `Downloading version ${update.version}… ${Math.round(update.percent || 0)}%`; action.hidden = true; break;
    case 'ready': text.textContent = `Version ${update.version} is ready to install`; action.textContent = 'Restart now'; box.classList.add('ready'); break;
    case 'current': text.textContent = `${v} · up to date (checked ${clock(update.at)})`; break;
    case 'error': text.textContent = 'Couldn’t check for updates. Are you offline?'; action.textContent = 'Try again'; box.classList.add('error'); break;
    case 'dev': text.textContent = `${v} · running from source, so updates are off`; action.hidden = true; break;
    default: text.textContent = autoUpdate === true ? `${v} · checks every hour` : `${v} · automatic updates are off`;
  }
}
$('update-action').addEventListener('click', () => {
  if (update.state === 'ready') api.installUpdate();
  else api.checkUpdate();
});

// The banner under the tabs: either the one-time offer, or "update ready".
let noticeMode = '';
function renderNotice() {
  const ready = update.state === 'ready' && update.version !== dismissedReady;
  const offer = !ready && autoUpdate === null && packaged;
  const mode = ready ? 'ready' : offer ? 'offer' : '';
  $('notice').hidden = !mode;
  if (mode === noticeMode && mode !== 'ready') return;
  noticeMode = mode;
  if (!mode) return;
  $('notice').className = `notice ${mode}`;
  $('notice-icon').replaceChildren(icon(ready ? 'sparkle' : 'download'));
  if (ready) {
    $('notice-title').textContent = `Update ready: version ${update.version}`;
    $('notice-sub').textContent = 'Restart to use it now, or it installs when you close the app.';
    $('notice-yes').textContent = 'Restart now';
    $('notice-no').textContent = 'Later';
  } else {
    $('notice-title').textContent = 'Keep Corrected Draft up to date?';
    $('notice-sub').textContent = 'Checks for a new version every hour and downloads it in the background. You can change this in Settings.';
    $('notice-yes').textContent = 'Turn on';
    $('notice-no').textContent = 'Not now';
  }
}
$('notice-yes').addEventListener('click', () => {
  if (noticeMode === 'ready') api.installUpdate();
  else { setAutoUpdate(true); toast('Automatic updates on'); }
});
$('notice-no').addEventListener('click', () => {
  if (noticeMode === 'ready') { dismissedReady = update.version; renderNotice(); }
  else { setAutoUpdate(false); toast('You can turn updates on in Settings'); }
});

api.onUpdate((status) => {
  update = status;
  renderUpdateStatus();
  renderNotice();
});

async function startUpdates() {
  try {
    const info = await api.updateInfo();
    appVersion = info.version;
    packaged = info.packaged;
    if (info.state) update = info;
  } catch { /* shown as Version … */ }
  setAutoUpdate(autoUpdate);
}

function setStatus(kind, text) {
  $('status-pill').className = `status ${kind}`;
  $('status').textContent = text;
}

// ---------- Critique tab ----------

let idleMode = '';
const IDLE_ICONS = { off: 'gamepad', watching: 'eye', quiz: 'search', error: 'alert', loading: 'picture' };
function showIdle(text, hint = '', mode = 'watching') {
  $('card').hidden = true;
  $('idle').hidden = false;
  $('idle-text').textContent = text;
  $('idle-hint').textContent = hint;
  if (mode !== idleMode) {
    idleMode = mode;
    $('idle').className = `empty ${mode}`;
    $('idle-icon').replaceChildren(icon(IDLE_ICONS[mode] || 'picture'));
  }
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
  for (const node of card.querySelectorAll('[data-q]')) node.classList.toggle('asked', node.dataset.q === type);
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
    text = rec.specials.join('  ·  ');
    sub = rec.specials.length > 1 ? 'Only one of these will be among the options.' : '';
  }
  $('answer-q').textContent = `ANSWER · ${QUESTION_LABELS[type].toUpperCase()}`;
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
    const rarity = $('rarity');
    rarity.textContent = rec.rarity;
    rarity.className = `rarity r-${String(rec.rarity).toLowerCase()}`;
    $('hp').textContent = rec.hp;
    $('hp-plain').textContent = rec.hpPlain !== rec.hp ? rec.hpPlain : '';
    $('attack').textContent = rec.attack;
    $('attack-plain').textContent = rec.attackPlain !== rec.attack ? rec.attackPlain : '';

    const specials = $('specials');
    specials.textContent = rec.specials.length ? rec.specials.join('  ·  ') : 'None (not asked for this sketch)';
    specials.classList.toggle('muted', !rec.specials.length);

    const artist = $('artist');
    artist.textContent = rec.artistAsked ? rec.artist : `${rec.artist} (not asked for ${rec.rarity})`;
    artist.classList.toggle('muted', !rec.artistAsked);

    $('flavor').textContent = `“${rec.flavor}”`;

    // Artworks that look almost identical: list what would differ.
    const others = result.lookalikes.map((i) => records[i]).filter(Boolean);
    $('alt-row').hidden = !others.length;
    $('alt').replaceChildren(...others.map((o) => el('li', '', o.sketchId === rec.sketchId
      ? `${o.artist}: “${o.flavor}”`
      : `${o.name} (${o.rarity}, HP ${o.hp}, ATK ${o.attack})`)));
  }
  // Keep the last question read for this artwork if a frame's reading fails.
  if (questionFor.index !== result.index) questionFor = { index: result.index, type: '' };
  if (result.question) questionFor.type = result.question.type;
  if (questionFor.type !== shownQuestion) {
    shownQuestion = questionFor.type;
    showAnswer(rec, shownQuestion);
  }
  const version = rec.versions > 1 ? ` · artwork ${rec.version + 1} of ${rec.versions}` : '';
  $('foot').textContent = `Match confidence ${(result.score * 100).toFixed(0)}%${version}`;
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
      showIdle('Rejected Draft isn’t running', 'Start the game and this card connects to it by itself.', 'off');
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
            showIdle('Pop Critique is open', 'Looking for the artwork…', 'quiz');
          }
          setStatus('quiz', 'Quiz open');
        } else {
          showIdle('Watching the game', 'Open Pop Critique in the game and the answer appears here as soon as a question shows.', 'watching');
          setStatus('watching', 'Watching');
        }
      }
    }
  } catch (err) {
    if (debug) api.debugLog(`capture error: ${err.stack || err}`);
    stream = null;
    setStatus('error', 'Capture error');
    showIdle('Couldn’t capture the game window', String(err.message || err), 'error');
    delay = 2500;
  }
  setTimeout(tick, delay);
}

// ---------- Tabs ----------
// Top tabs: critique, strategy (Plan), beat, redraw, brushes, uni (Skills), feats.
// Brushes holds three sub-tabs: brush (Advice), matrix (Effects), presets.

const PANELS = ['critique', 'strategy', 'beat', 'redraw', 'brush', 'matrix', 'presets', 'uni', 'feats'];
const BRUSH_SUBS = new Set(['brush', 'matrix', 'presets']);
const READS_SAVE = new Set(['strategy', 'beat', 'brush', 'matrix', 'presets', 'uni', 'feats']); // filled from the save's strategy reading
let activeTab = 'critique';
let brushSub = prefs.get('brushSub', 'brush');
if (!BRUSH_SUBS.has(brushSub)) brushSub = 'brush';

function selectTab(name) {
  if (name === 'brushes') name = brushSub;
  if (!PANELS.includes(name)) name = 'critique';
  activeTab = name;
  if (BRUSH_SUBS.has(name)) { brushSub = name; prefs.set('brushSub', name); }
  const top = BRUSH_SUBS.has(name) ? 'brushes' : name;
  for (const btn of document.querySelectorAll('.tab')) {
    const on = btn.dataset.tab === top;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-selected', String(on));
  }
  for (const btn of document.querySelectorAll('.subtab')) btn.classList.toggle('active', btn.dataset.sub === name);
  $('subtabs').hidden = top !== 'brushes';
  for (const p of PANELS) $(`tab-${p}`).hidden = p !== name;
  $('savebar').hidden = name === 'critique';
  $('details-toggle').hidden = name === 'redraw' || name === 'matrix';
  updateSavebar();
  prefs.set('tab', name);
  if (READS_SAVE.has(name)) { strategyShown = ''; pollStrategy(); }
  if (name === 'redraw') { redrawShown = ''; setTabDot('redraw', false); pollRedraw(); }
}

for (const btn of document.querySelectorAll('.tab')) btn.addEventListener('click', () => selectTab(btn.dataset.tab));
for (const btn of document.querySelectorAll('.subtab')) btn.addEventListener('click', () => selectTab(btn.dataset.sub));

function setTabDot(tab, on) {
  const btn = document.querySelector(`.tab[data-tab="${tab}"]`);
  const dot = btn.querySelector('.badge-dot');
  if (on && !dot) btn.append(el('span', 'badge-dot'));
  if (!on && dot) dot.remove();
}

// ---------- Save bar: how fresh the reading is, plus view controls ----------

let saveReading = null; // { readAt, saveAgeMs, universe }
function updateSavebar() {
  const text = $('savebar-text');
  if (!saveReading) { text.textContent = 'Reading your save…'; text.classList.remove('stale'); return; }
  const age = saveReading.saveAgeMs + (Date.now() - saveReading.readAt);
  const secs = Math.round(age / 1000);
  const stale = secs > 120;
  const ago = secs < 5 ? 'just now' : secs < 90 ? `${secs}s ago` : secs < 5400 ? `${Math.round(secs / 60)} min ago` : `${Math.round(secs / 3600)} h ago`;
  const where = saveReading.universe ? ` · Universe ${saveReading.universe}` : '';
  text.textContent = stale ? `Save is from ${ago}. Is the game running?` : `Game saved ${ago}${where}`;
  text.classList.toggle('stale', stale);
}

let showDetails = prefs.get('details', true);
function applyDetails() {
  document.body.classList.toggle('compact', !showDetails);
  $('details-toggle').classList.toggle('on', showDetails);
  $('details-toggle').textContent = showDetails ? 'Details on' : 'Details off';
  prefs.set('details', showDetails);
}
applyDetails();
$('details-toggle').addEventListener('click', () => { showDetails = !showDetails; applyDetails(); });

$('collapse-all').addEventListener('click', () => {
  for (const d of $(`tab-${activeTab}`).querySelectorAll('details.group')) d.open = false;
});

// Clicking a line with details hidden shows its explanation.
document.addEventListener('click', (e) => {
  if (showDetails || (window.getSelection && String(window.getSelection()))) return;
  const item = e.target.closest('.item.has-sub');
  if (item) item.classList.toggle('open');
});

// ---------- Sections ----------

const sectionOpen = prefs.get('sections', {}); // section id -> open/closed, as the user left it
function group(id, title, { open = true, hero = false, pills = [], dot = null } = {}) {
  const details = el('details', `group${hero ? ' hero' : ''}`);
  details.open = id in sectionOpen ? sectionOpen[id] : open;
  details.addEventListener('toggle', () => { sectionOpen[id] = details.open; prefs.set('sections', sectionOpen); });
  const summary = el('summary');
  summary.append(icon('chevron', 'ico chev'));
  if (dot) summary.append(el('span', `rar-dot ${dot}`));
  summary.append(el('span', 'title', title), ...pills);
  details.append(summary);
  return details;
}

const KIND_ICONS = {
  do: 'arrow', focus: 'target', farm: 'repeat', have: 'check', partial: 'half', ok: 'check',
  risky: 'alert', missing: 'cross', warn: 'alert', tip: 'bulb', skip: 'dash', locked: 'lock', meter: 'meter', step: 'clock',
};

// One line of advice: an icon for its kind, a headline, the explanation and an optional progress bar.
function itemRow(item) {
  const text = String(item.text || '').replace(/^[✓✗]\s*/, '');
  if (item.kind === 'note') {
    const p = el('p', 'note');
    if (item.sub) { p.append(el('b', '', text), document.createElement('br'), item.sub); } else p.textContent = text;
    return p;
  }
  const row = el('div', `item k-${item.kind || 'ok'}${item.sub ? ' has-sub' : ''}`);
  const kind = el('span', 'kind');
  kind.append(icon(KIND_ICONS[item.kind] || 'dash'));
  const main = el('div', 'item-main');
  main.append(el('div', 'item-title', text));
  if (item.sub) main.append(el('div', 'item-sub', item.sub));
  if (typeof item.bar === 'number') {
    const meter = el('div', 'bar');
    const fill = el('span');
    fill.style.width = `${Math.round(Math.max(0, Math.min(1, item.bar)) * 100)}%`;
    meter.append(fill);
    main.append(meter);
  }
  row.append(kind, main);
  return row;
}

function sectionPills(section) {
  const count = (k) => section.items.filter((i) => i.kind === k).length;
  const pills = [];
  const todo = count('do');
  if (todo) pills.push(pill(section.title === 'Do now' ? String(todo) : `${todo} to do`, 'accent'));
  const missing = count('missing');
  if (missing) pills.push(pill(`${missing} missing`, 'warn'));
  const partial = count('partial');
  if (partial) pills.push(pill(`${partial} in progress`, 'info'));
  if (section.complete) pills.push(pill('complete', 'good'));
  const warn = count('warn');
  if (warn) pills.push(pill(`${warn} problem${warn > 1 ? 's' : ''}`, 'bad'));
  return pills;
}

// Re-render without losing the scroll position.
function swapBody(tab, body) {
  const panel = $(`tab-${tab}`);
  const scroll = panel.scrollTop;
  body.id = `${tab}-body`;
  $(`${tab}-body`).replaceWith(body);
  panel.scrollTop = scroll;
}

// `extra` puts another group (the Beat tab's kill plan) right after the section titled extra.after.
function renderSections(tab, sections, extra = null) {
  const body = el('div');
  for (const section of sections) {
    const details = group(section.title, section.title, {
      open: !section.collapsed, hero: section.title === 'Do now', pills: sectionPills(section),
    });
    const list = el('div', 'items');
    for (const item of section.items) list.append(itemRow(item));
    details.append(list);
    body.append(details);
    if (extra && extra.node && section.title === extra.after) body.append(extra.node);
  }
  if (!sections.length) body.append(el('p', 'empty-line', 'Nothing here yet.'));
  swapBody(tab, body);
}

// ---------- Plan / Brushes / Skills (from the save) ----------

let strategyShown = '';   // last rendered content, to avoid redrawing (and losing scroll) for nothing
let strategyTimer = null;

function renderStrategy(result) {
  if (result.ok && result.readAt) {
    saveReading = { readAt: result.readAt, saveAgeMs: result.saveAgeMs || 0, universe: result.universe };
    updateSavebar();
  }
  const key = JSON.stringify([result.sections || result.error, result.matrix, result.killPlan]);
  if (key === strategyShown) return;
  strategyShown = key;
  // Sections marked tab: 'beat', 'brush', 'presets', 'uni' or 'feats' go to those tabs, the rest to Plan.
  for (const [tab, keep] of [['strategy', (s) => !s.tab], ['beat', (s) => s.tab === 'beat'], ['brush', (s) => s.tab === 'brush'], ['presets', (s) => s.tab === 'presets'], ['uni', (s) => s.tab === 'uni'], ['feats', (s) => s.tab === 'feats']]) {
    $(`${tab}-empty`).hidden = result.ok;
    if (!result.ok) { $(`${tab}-empty`).textContent = result.error; $(`${tab}-body`).replaceChildren(); continue; }
    const extra = tab === 'beat' && result.killPlan ? { after: 'Every run', node: killPlanGroup(result.killPlan, 'beat:killplan', false) } : null;
    renderSections(tab, result.sections.filter(keep), extra);
  }
  $('matrix-empty').hidden = Boolean(result.ok && result.matrix);
  if (!result.ok) $('matrix-empty').textContent = result.error;
  else if (!result.matrix) $('matrix-empty').textContent = 'No brushes yet.';
  renderMatrix(result.ok ? result.matrix : null);
}

// ---------- Time to reset / softcap goal (Brush tab) ----------
// The QE plan on the Brush tab works toward one of two goals, picked in the bar's title:
//  - Time to reset: minutes until the player's next Redraw, "from now" or "into each run"
//    (minutes after each Redraw). "From now" counts down once Start is pressed; until then the
//    plan assumes the clock starts now. The plan finds the most QE by then.
//  - Softcap goal: a softcap tier to reach (20 by default). The plan finds the fastest brush
//    path there.

let reset = prefs.get('reset', null); // { mode, minutes, setAt } (setAt null: not started)
let resetGoal = prefs.get('resetGoal', 'time'); // 'time' | 'softcap'
let softcapGoal = prefs.get('softcapGoal', 20);
const resetSetting = () => {
  if (resetGoal === 'softcap') return { mode: 'softcap', softcap: softcapGoal };
  return reset && reset.minutes > 0 ? reset : null;
};
const resetEnd = (r) => (r.mode === 'now' && r.setAt ? r.setAt + r.minutes * 60000 : null);

function renderResetHint() {
  const hint = $('reset-hint'), start = $('reset-start');
  const soft = resetGoal === 'softcap';
  for (const id of ['reset-min', 'reset-min-unit', 'reset-mode']) $(id).hidden = soft;
  for (const id of ['reset-tier', 'reset-tier-unit']) $(id).hidden = !soft;
  if (soft) {
    start.hidden = true;
    hint.replaceChildren('Fastest brush path to ', el('b', null, `softcap ${softcapGoal}`), ' this run.');
    return;
  }
  const r = resetSetting();
  start.hidden = $('reset-mode').value === 'run';
  start.disabled = !r;
  const at = r ? resetEnd(r) : null;
  start.textContent = at && at > Date.now() ? 'Restart' : 'Start';
  if (!r) { hint.textContent = 'Set it to plan brush swaps for the most QE by then.'; return; }
  if (r.mode === 'run') { hint.replaceChildren('Reset ', el('b', null, `${r.minutes} min`), ' into each run (after each Redraw).'); return; }
  if (!at) { hint.replaceChildren('Not started: planning for ', el('b', null, `${r.minutes} min`), ' from now. Press Start when your countdown begins.'); return; }
  const left = Math.round((at - Date.now()) / 60000);
  hint.replaceChildren(left > 0 ? 'Reset at ' : 'Reset time passed at ', el('b', null, clock(at)), left > 0 ? ` (in ${left} min).` : '. Press Start to count down again.');
}

function initReset() {
  const input = $('reset-min'), mode = $('reset-mode'), start = $('reset-start');
  const goal = $('reset-goal'), tier = $('reset-tier');
  if (reset) {
    mode.value = reset.mode === 'run' ? 'run' : 'now';
    input.value = String(reset.minutes);
  }
  goal.value = resetGoal === 'softcap' ? 'softcap' : 'time';
  tier.value = String(softcapGoal);
  const replan = () => {
    prefs.set('reset', reset);
    renderResetHint();
    if (activeTab === 'brush') { strategyShown = ''; pollStrategy(); }
  };
  let timer = null;
  const commit = () => {
    const v = Math.round(Number(input.value));
    // A new length keeps a running countdown's start; switching mode stops it.
    const keep = reset && reset.mode === mode.value && mode.value === 'now' ? reset.setAt || null : null;
    reset = v > 0 ? { mode: mode.value, minutes: v, setAt: keep } : null;
    replan();
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(commit, 500); });
  input.addEventListener('change', () => { clearTimeout(timer); commit(); });
  for (const box of [input, tier]) box.addEventListener('keydown', (e) => { if (e.key === 'Enter') box.blur(); });
  mode.addEventListener('change', commit);
  goal.addEventListener('change', () => {
    resetGoal = goal.value === 'softcap' ? 'softcap' : 'time';
    prefs.set('resetGoal', resetGoal);
    replan();
  });
  const commitTier = () => {
    const v = Math.round(Number(tier.value));
    if (!(v >= 1)) return;
    softcapGoal = Math.min(999, v);
    prefs.set('softcapGoal', softcapGoal);
    replan();
  };
  tier.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(commitTier, 500); });
  tier.addEventListener('change', () => {
    clearTimeout(timer);
    if (!(Math.round(Number(tier.value)) >= 1)) tier.value = String(softcapGoal);
    commitTier();
  });
  start.addEventListener('click', () => {
    clearTimeout(timer);
    const v = Math.round(Number(input.value));
    if (!(v > 0)) { input.focus(); return; }
    reset = { mode: 'now', minutes: v, setAt: Date.now() };
    replan();
    toast(`Countdown started: reset at ${clock(reset.setAt + v * 60000)}.`);
  });
  renderResetHint();
  setInterval(renderResetHint, 30000);
}

// The game saves about every 10 seconds; re-read while a tab that uses it is open.
async function pollStrategy() {
  clearTimeout(strategyTimer);
  if (!READS_SAVE.has(activeTab)) return;
  try {
    renderStrategy(await api.strategy({ reset: resetSetting() }));
  } catch (err) {
    renderStrategy({ ok: false, error: String(err.message || err) });
  }
  strategyTimer = setTimeout(pollStrategy, 5000);
}

// ---------- Effects (brush matrix) ----------

const fmtX = (v) => `×${v >= 1e4 ? `${Math.round(v / 100) / 10}K` : v}`;

function renderMatrix(m) {
  const body = el('div');
  if (m) {
    // Overview: how many effects you own.
    const ov = group('matrix:Overview', 'Overview');
    const box = el('div', 'overview');
    box.append(el('div', 'big', `${m.counts.owned} of ${m.counts.total} brush effects owned`));
    const bar = el('div', 'bar');
    const fill = el('span');
    fill.style.width = `${Math.round((m.counts.owned / Math.max(1, m.counts.total)) * 100)}%`;
    bar.append(fill);
    box.append(bar);
    if (m.counts.missing.length) {
      const miss = el('div', 'missing', 'Missing:');
      for (const name of m.counts.missing) miss.append(pill(name, 'warn'));
      box.append(miss);
    }
    ov.append(box);
    body.append(ov);

    // One table per effect group.
    for (const g of m.groups) {
      const table = el('table', 'fx');
      const cols = el('colgroup');
      cols.append(el('col', 'c-name'), el('col', 'c-best'), el('col'), el('col'));
      const hr = el('tr');
      for (const t of ['Effect', 'Best owned', 'Worn', 'Next']) hr.append(el('th', '', t));
      table.append(cols, hr);
      for (const r of g.rows) {
        const tr = el('tr', r.works ? '' : 'dead');
        const name = el('td', 'fx-name', r.label);
        if (!r.works) name.append(el('span', 'muted-tag', 'no effect here'));
        const best = el('td');
        if (r.best) best.append(el('div', 'val best', fmtX(r.best.value)), el('div', 'src', `${r.best.name} · Tier ${r.best.tier}`));
        else best.append(pill('Missing', 'warn'));
        const worn = el('td', r.worn ? 'val' : 'none', r.worn ? fmtX(r.worn) : '–');
        const next = el('td', r.next ? 'val' : 'none', r.next ? fmtX(r.next) : '–');
        if (r.next && r.upgrade) { next.append(document.createElement('br'), pill(r.best ? 'Upgrade' : 'New', 'accent')); }
        tr.append(name, best, worn, next);
        table.append(tr);
      }
      const missing = g.rows.filter((r) => !r.best).length;
      const upgrades = g.rows.filter((r) => r.next && r.upgrade).length;
      const pills = [];
      if (upgrades) pills.push(pill(`${upgrades} upgrade${upgrades > 1 ? 's' : ''} next`, 'accent'));
      if (missing) pills.push(pill(`${missing} missing`, 'warn'));
      const details = group(`matrix:${g.title}`, g.title, { pills });
      const wrap = el('div', 'fx-wrap');
      wrap.append(table);
      details.append(wrap);
      body.append(details);
    }

    // The next brush.
    if (m.pending.length) {
      const details = group('matrix:Next Brush', 'Next brush', { pills: [pill(`${m.pending.length}`, 'accent')] });
      const list = el('div', 'items');
      for (const p of m.pending) {
        const card = el('div', 'brush-card');
        const head = el('div', 'bc-head');
        head.append(el('span', 'bc-name', `Tier ${p.tier}${p.plus} Brush`));
        const fx = el('div', 'bc-fx');
        for (const e of p.effects) {
          const chip = el('span', `fx-chip${e.upgrade ? ' best' : ''}`, e.label);
          chip.append(el('b', '', `${fmtX(e.value)}${e.upgrade ? ' ▲' : ''}`));
          if (e.upgrade) chip.title = 'Better than your best for this effect';
          fx.append(chip);
        }
        card.append(head, fx);
        list.append(card);
      }
      details.append(list);
      body.append(details);
    }

    // Each brush you own.
    const list = el('div', 'items');
    for (const b of m.brushes) {
      const card = el('div', `brush-card${b.equipped ? ' equipped' : ''}${b.staged ? ' staged' : ''}`);
      const head = el('div', 'bc-head');
      head.append(el('span', 'bc-name', b.name), pill(`Tier ${b.tier}${b.plus}`));
      if (b.equipped) head.append(pill('Equipped', 'accent'));
      if (b.locked) head.append(pill('Locked'));
      if (b.staged) head.append(pill('Staged for recycling'));
      const fx = el('div', 'bc-fx');
      for (const e of b.effects) {
        const chip = el('span', `fx-chip${e.best ? ' best' : ''}${e.works ? '' : ' dead'}`, e.label);
        chip.append(el('b', '', fmtX(e.value)));
        if (e.best) chip.title = 'Your best for this effect';
        if (!e.works) chip.title = 'No effect in this universe';
        fx.append(chip);
      }
      card.append(head, fx);
      list.append(card);
    }
    const brushes = group('matrix:Your Brushes', 'Your brushes', { pills: [pill(String(m.brushes.length))] });
    brushes.append(list);
    body.append(brushes);

    // Tier ranges.
    const ranges = el('div', 'fx-wrap');
    const rt = el('table', 'fx ranges');
    const r1 = el('tr'), r2 = el('tr');
    for (const r of m.ranges) { r1.append(el('th', '', `Tier ${r.tier}`)); r2.append(el('td', '', `${fmtX(r.lo)}–${fmtX(r.hi).slice(1)}`)); }
    rt.append(r1, r2);
    ranges.append(rt, el('p', 'foot-note', 'Value range of one effect on a brush of each tier. Green marks your best for an effect; faded effects do nothing in this universe.'));
    const rg = group('matrix:Tier Ranges', 'Tier ranges', { open: false });
    rg.append(ranges);
    body.append(rg);
  }
  swapBody('matrix', body);
}

// ---------- Redraw tab ----------
// The Rough-and-up sketches in the current Redraw, from the save. Sketches you have never beaten
// are marked New, and the taskbar flashes once when a Redraw brings one.

const RARITY_NAME = { rough: 'Rough', framed: 'Framed', opus: 'Opus', masterpiece: 'Masterpiece' };
let redrawShown = '';
let redrawTimer = null;
let flashedRedraw = null; // Redraw number the taskbar last flashed for (null until the first reading)

function redrawRow(s, maxVictories) {
  const row = el('div', `sketch-row${s.isNew ? ' new' : ''}`);
  row.append(el('span', 'rank', s.place ? `#${s.place}` : ''));
  const name = el('span', 'sk-name', s.name);
  if (s.isNew) {
    const seen = { unscrambled: 'Unscrambled, never beaten', encountered: 'Encountered, never beaten', never: 'Never seen before' }[s.seen];
    if (seen) name.append(el('span', 'sk-sub', seen));
  }
  const tags = el('span', 'tags');
  if (s.isNew) tags.append(pill('New', 'accent'));
  if (s.guaranteed) tags.append(pill('Guaranteed', 'info'));
  if (s.bonus) tags.append(pill('Bonus', 'info'));
  if (s.hidden) tags.append(pill('Hidden'));
  if (s.wins > 0) {
    const full = maxVictories && s.wins >= maxVictories;
    tags.append(pill(maxVictories ? `${s.wins}/${maxVictories}` : `${s.wins} wins`, full ? 'good' : ''));
  }
  row.append(name, tags);
  return row;
}

// First-win removals (universes where the first win on a sketch removes another one).
const STAT_SHORT = { attack: 'ATK', maxHp: 'HP', armor: 'Armor' };
const statShort = (stat) => STAT_SHORT[stat] || stat.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
const gainText = (gains) => gains.map((g) => `${statShort(g.stat)} ${g.amount < 0 ? '' : '+'}${Number(g.amount.toPrecision(3)).toLocaleString('en-US')}`).join(' · ');
const chanceText = (c) => (c === null ? '' : c >= 0.995 ? '100%' : c > 0 && c < 0.01 ? '<1%' : `${Math.round(c * 100)}%`);

function removalRow(r) {
  const row = el('div', 'sketch-row');
  row.append(el('span', `rar-dot r-${r.rarity}`));
  const name = el('span', 'sk-name', r.name);
  if (r.gains.length) name.append(el('span', 'sk-sub', gainText(r.gains)));
  const gone = el('span', 'sk-sub removes');
  if (r.removes) {
    const x = r.removes;
    gone.append('→ removes ', el('b', x.key ? 'hit' : '', x.name), ` (${x.rarity}${x.gains.length ? ` · ${gainText(x.gains)}` : ''}${x.chance !== null ? ` · ${chanceText(x.chance)} win` : ''})`);
  } else gone.append('→ removes nothing');
  name.append(gone);
  const tags = el('span', 'tags');
  if (r.removes && r.removes.key) tags.append(pill(`Removes ${r.removes.gains.filter((g) => STAT_SHORT[g.stat]).map((g) => STAT_SHORT[g.stat]).join('/')}`, 'warn'));
  if (r.chance !== null) tags.append(pill(`${chanceText(r.chance)} win`, r.chance >= 0.9 ? 'good' : r.chance >= 0.35 ? 'info' : ''));
  if (r.hidden) tags.append(pill('Hidden'));
  row.append(name, tags);
  return row;
}

function removalsGroup(rm) {
  const hits = rm.rows.filter((r) => r.removes && r.removes.key).length;
  const pills = [pill(String(rm.rows.length))];
  if (hits) pills.push(pill(`${hits} remove ATK/HP/Armor`, 'warn'));
  const details = group('redraw:removals', 'First win removes', { open: true, pills });
  const list = el('div', 'items');
  list.append(el('div', 'meta-line', 'Each sketch not beaten yet this Redraw, and the sketch its first win would remove right now. '
    + 'It changes after every first win; ATK/HP/Armor sketches are listed first.'
    + (rm.removedSoFar ? ` ${rm.removedSoFar} removed so far this Redraw.` : '')));
  if (!rm.rows.length) list.append(el('div', 'sketch-row none', 'Every sketch is beaten this Redraw'));
  for (const r of rm.rows) list.append(removalRow(r));
  details.append(list);
  return details;
}

// Kill plan (killplan.js): what to kill next, in what order, and the priorities that make
// auto-challenge do it.
function planSketchRow(r, lead, note) {
  const row = el('div', 'sketch-row');
  row.append(el('span', `rar-dot r-${r.rarity}`));
  const name = el('span', 'sk-name', `${lead}${r.name}`);
  const gains = r.gains.filter((g) => STAT_SHORT[g.stat] || r.gains.length <= 2);
  if (gains.length) name.append(el('span', 'sk-sub', gainText(gains)));
  if (note) name.append(note);
  const tags = el('span', 'tags');
  if (r.toolSource) tags.append(pill('Artist tool', 'accent'));
  if (r.isNew) tags.append(pill('New', 'accent'));
  for (const q of r.qe || []) tags.append(pill(q, 'good'));
  if (r.chance !== null) tags.append(pill(`${chanceText(r.chance)} win`, r.chance >= 0.9 ? 'good' : r.chance >= 0.35 ? 'info' : ''));
  if (r.hidden) tags.append(pill('Hidden: unhide', 'warn'));
  row.append(name, tags);
  return row;
}

function removesNote(x, prefix = '→ removes ', worth = 0.03) {
  const n = el('span', 'sk-sub removes');
  if (!x) { n.append(`${prefix}nothing`); return n; }
  n.append(prefix, el('b', x.value >= worth ? 'hit' : '', x.name), ` (${x.rarity}${x.value < worth ? ', junk' : ''})`);
  return n;
}
const pctOf = (c) => `${Math.round((c || 0) * 100)}%`;

// Why a sketch is held back (what its first win would cost you now) and what ends the wait.
function waitNote(h) {
  const n = el('span', 'sk-sub removes');
  const r = h.removes;
  if (!r) return n;
  const worth = [...r.qe, ...(r.toolSource ? ['pays for the Artist tool'] : []), ...(r.isNew ? ['new to your Glossary'] : []), ...(r.gains.length ? [gainText(r.gains)] : [])];
  n.append(el('b', '', 'Why: '), 'its first win now would remove ', el('b', 'hit', r.name), ` for this Redraw${worth.length ? ` (${worth.join(' · ')})` : ''}, ${r.value >= h.value ? 'worth more to you than this one' : 'too much to lose for this one'}.`);
  const chance = r.chance || 0;
  const odds = chance >= 0.9 ? `you win it ${pctOf(chance)}` : chance >= 0.01 ? `you win it ${pctOf(chance)} now, and the plan tries it after the sure kills` : "you can't win it yet, so it needs more stats too";
  const until = h.until === 'held' ? `another first win. ${r.name} is waiting too, and each first win changes which sketch goes next.`
    : `a win on ${r.name}, because a sketch with a win can't be removed. ${h.until === 'shown' ? `It is past the end of your Gallery list, so more first wins have to bring it into view; ${odds}.` : `${odds[0].toUpperCase()}${odds.slice(1)}.`}`;
  const u = el('span', 'sk-sub removes');
  u.append(el('b', '', 'Waiting for: '), until);
  n.append(u);
  if (h.until !== 'held' && chance < 0.01) n.append(el('span', 'sk-sub removes', `If ${r.name} stays out of reach this Redraw, fight this one last and take the loss.`));
  return n;
}

// In the Beat tab the Redraw line is part of "Every run", so it is left out here (withSoftcap false).
function killPlanGroup(kp, id = 'redraw:killplan', withSoftcap = true) {
  const pills = [];
  if (kp.steps.length) pills.push(pill(`${kp.steps.length} kills`, 'accent'));
  if (kp.changes.length) pills.push(pill(`${kp.changes.length} to set to 1`, 'warn'));
  const details = group(id, 'Kill plan', { open: true, pills });
  const list = el('div', 'items');
  const worth = kp.scored === 'artist'
    ? `Kills what builds this run's ATK and HP and raises your chance against the Artist most (each sketch's full run of rewards, simulated; new Glossary entries count too)${kp.measuring ? `, still measuring ${kp.measuring} sketches` : ''}, `
    : 'Kills what gives ATK, HP or Armor (or is new to your Glossary, or pays for the Artist tool), ';
  list.append(el('div', 'meta-line', worth
    + 'in an order whose removals land on junk. Junk stays unbeaten on purpose: every unbeaten sketch is somewhere a removal can land. '
    + 'Junk is only killed when that shows more of the list or stops a removal hitting something you want. Once those are done it lists the other sure kills (90%+) that still add something, then long shots: a loss costs only time. Redone after every save.'));
  if (kp.softcap && withSoftcap) {
    const row = el('div', 'sketch-row');
    const name = el('span', 'sk-name', kp.softcap.text);
    name.append(el('span', 'sk-sub', kp.softcap.sub));
    const tags = el('span', 'tags');
    tags.append(pill('Redraw', 'info'));
    row.append(name, tags);
    list.append(row);
  }

  // Priorities: every planned kill at 1, nothing else touched (the plan is redone after each save).
  if (kp.changes.length) {
    const row = el('div', 'sketch-row');
    const name = el('span', 'sk-name', `Set to priority 1 (${kp.changes.length})`);
    name.append(el('span', 'sk-sub', `${kp.changes.map((c) => `${c.name}${c.hidden ? ' (hidden)' : ''}`).join(', ')}. ${kp.lead ? 'Fight this one first, with nothing else unbeaten at 1: it does more for your stats than the rest together, and they go faster after it' : 'The planned kills all go to 1; leave the rest as they are'}.`));
    const tags = el('span', 'tags');
    tags.append(pill('Priority 1', 'accent'));
    row.append(name, tags);
    list.append(row);
  } else if (kp.steps.length) {
    list.append(el('div', 'sketch-row none', kp.lead ? `${kp.steps[0].name} is at priority 1: fight it before the rest` : 'Every planned kill is at priority 1'));
  }

  kp.steps.slice(0, 12).forEach((s, i) => {
    const note = s.kind === 'stone'
      ? removesNote(s.removes, `Kill to see ${s.reveals} more sketch${s.reveals === 1 ? '' : 'es'} · removes `, kp.worth)
      : s.kind === 'try' ? removesNote(s.removes, `Long shot: you win ${pctOf(s.chance)}. ${i === 0 ? `Keep fighting it${kp.stillPaying ? ' once your beaten sketches are maxed' : ''}, a loss costs only time` : 'Try it after the ones above'} · removes `, kp.worth)
      : s.kind === 'free' ? removesNote(s.removes, `Kill so ${s.frees}'s first win stops removing something you want · removes `, kp.worth)
        : s.kind === 'loss' ? removesNote(s.removes, 'Worth more than what it costs · removes ', kp.worth)
          : s.kind === 'least' ? removesNote(s.removes, 'Every first win here costs something you want, and nothing else is left to fight; this costs least · removes ', kp.worth)
            : removesNote(s.removes, undefined, kp.worth);
    // How much it multiplies this run's ATK and HP, when that is why it is here.
    const rise = s.raises ? [s.raises.atk >= 1.1 ? `ATK ×${Number(s.raises.atk.toPrecision(2))}` : '', s.raises.hp >= 1.1 ? `HP ×${Number(s.raises.hp.toPrecision(2))}` : ''].filter(Boolean).join(', ') : '';
    if (rise && note) note.prepend(el('b', '', `This run: ${rise} · `));
    list.append(planSketchRow(s, `${i + 1}. `, note));
  });
  if (kp.steps.length > 12) list.append(el('div', 'meta-line', `+${kp.steps.length - 12} more kills after these.`));
  // Held back: worth having, but its first win now would remove something else worth having.
  for (const h of kp.holds) list.append(planSketchRow(h, 'Wait: ', waitNote(h)));
  for (const l of kp.later.slice(0, 6)) {
    const n = el('span', 'sk-sub');
    // What it is waiting for, so the row says what would change it.
    const stats = l.need ? `about ${l.need}× your ATK and HP to beat it` : l.need === null ? 'something other than ATK and HP to beat it (30× both still loses)' : 'more stats to beat it';
    const show = 'more first wins, to bring it into view past the end of your Gallery list';
    const risk = l.atRisk ? '; a planned kill could still remove it' : '';
    n.append(l.toolSource
      ? `Later: one win pays for the Artist tool. Leave it fought last${kp.tool && kp.tool.brush ? ` and wear your ${kp.tool.cur} reward ×${Number(kp.tool.brush.toPrecision(3))} brush when it is the only one left` : ''}.`
      : (l.chance || 0) >= 0.02 ? `Waiting for: ${show} (you win it ${pctOf(l.chance)})${risk}.`
        : `Waiting for: ${stats}${l.shown ? '' : `, and ${show}`}${risk}.`);
    list.append(planSketchRow(l, '', n));
  }
  if (!kp.steps.length && !kp.later.length && !kp.holds.length) list.append(el('div', 'sketch-row none', 'Nothing left worth a first win this Redraw'));
  if (kp.junkCount) list.append(el('div', 'meta-line', `${kp.junkCount} junk sketch${kp.junkCount === 1 ? '' : 'es'} left unbeaten as decoys.`));
  details.append(list);
  return details;
}

function statChip(n, label, hot) {
  const c = el('div', `stat-chip${hot ? ' hot' : ''}`);
  c.append(el('span', 'n', String(n)), el('span', 'l', label));
  return c;
}

function renderRedraw(r) {
  $('redraw-empty').hidden = r.ok;
  if (!r.ok) {
    // A save caught mid-write: keep what is on screen and try again on the next poll.
    if (r.retry && redrawShown) return;
    $('redraw-empty').textContent = r.error;
    $('redraw-body').replaceChildren();
    redrawShown = '';
    return;
  }
  saveReading = { readAt: r.readAt, saveAgeMs: r.saveAgeMs || 0, universe: saveReading && saveReading.universe };
  updateSavebar();

  const newCount = r.groups.reduce((n, g) => n + g.sketches.filter((s) => s.isNew).length, 0);
  if (flashedRedraw !== null && r.redrawCount !== flashedRedraw && newCount > 0) {
    api.attention();
    if (activeTab !== 'redraw') setTabDot('redraw', true);
  }
  flashedRedraw = r.redrawCount;

  const key = JSON.stringify([r.redrawCount, r.scrapCount, r.groups, r.removals]);
  if (key === redrawShown) return;
  redrawShown = key;

  const body = el('div');
  const total = r.scrapCount + r.groups.reduce((n, g) => n + g.sketches.length, 0);
  const chips = el('div', 'summary-chips');
  chips.append(statChip(r.redrawCount, 'Redraw'), statChip(total, 'Sketches'), statChip(r.scrapCount, 'Scrap'), statChip(newCount, 'New', newCount > 0));
  body.append(chips);
  if (r.removals && r.removals.plan) body.append(killPlanGroup(r.removals.plan));
  if (r.removals) body.append(removalsGroup(r.removals));

  for (const g of r.groups) {
    const title = RARITY_NAME[g.rarity];
    const fresh = g.sketches.filter((s) => s.isNew).length;
    const pills = [pill(String(g.sketches.length))];
    if (fresh) pills.push(pill(`${fresh} new`, 'accent'));
    const details = group(`redraw:${title}`, title, { open: g.chance > 0 || g.sketches.length > 0, pills, dot: `r-${g.rarity}` });
    const list = el('div', 'items');
    list.append(el('div', 'meta-line', `${Math.round(g.chance * 10) / 10}% roll chance · ${g.unlockedCount}/${g.total} unlocked`
      + (g.furthest ? ` · furthest #${g.furthest.place} ${g.furthest.name}` : '')));
    if (!g.sketches.length) list.append(el('div', 'sketch-row none', 'None this Redraw'));
    for (const s of g.sketches) list.append(redrawRow(s, r.maxVictories));
    details.append(list);
    body.append(details);
  }
  swapBody('redraw', body);
}

async function pollRedraw() {
  clearTimeout(redrawTimer);
  try {
    renderRedraw(await api.redraw());
  } catch (err) {
    renderRedraw({ ok: false, error: String(err.message || err) });
  }
  // Every 2 s while the tab is open; slower in the background, just to notice new sketches.
  redrawTimer = setTimeout(pollRedraw, activeTab === 'redraw' ? 2000 : 10000);
}

// ---------- Cooldown dock (Showdown, Meditation) and secret codes ----------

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
    const main = el('div', 'ca-main');
    main.append(el('div', 'ca-title', 'CODE USABLE TODAY'), el('div', 'code', c.text),
      el('div', 'ca-sub', `${c.reward} · redeem it in the game’s Secret Codes window`));
    const copy = el('button', 'copy');
    copy.append(icon('copy'), 'Copy');
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(c.text); toast('Code copied'); } catch { toast('Could not copy'); }
    });
    row.append(main, copy);
    return row;
  }));
  box.hidden = !codes.length;
  const today = new Date().toDateString();
  const seen = prefs.get('codeAlertsSeen', {});
  const fresh = codes.filter((c) => seen[c.text] !== today);
  if (fresh.length) {
    api.attention();
    for (const c of fresh) seen[c.text] = today;
    prefs.set('codeAlertsSeen', seen);
  }
}

// Feat medals that just became ready to get. Flashes the taskbar once when one appears; each can
// be dismissed, and comes back only if it stops being ready and later becomes ready again.
let featsShown = '';
function renderFeatAlerts(list) {
  const readyIds = new Set(list.map((f) => f.id));
  const keepOnly = (key) => {
    const all = prefs.get(key, []);
    const v = all.filter((id) => readyIds.has(id));
    if (v.length !== all.length) prefs.set(key, v);
    return new Set(v);
  };
  const dismissed = keepOnly('featAlertsDismissed');
  const seen = keepOnly('featAlertsSeen');
  const fresh = list.filter((f) => !seen.has(f.id));
  if (fresh.length) {
    api.attention();
    prefs.set('featAlertsSeen', [...seen, ...fresh.map((f) => f.id)]);
  }
  const open = list.filter((f) => !dismissed.has(f.id));
  setTabDot('feats', open.length > 0 && activeTab !== 'feats');
  // On the Feats tab the same feats head the page, so the dock stays quiet there.
  const show = activeTab === 'feats' ? [] : open;
  const key = show.map((f) => f.id + f.sub).join('|');
  if (key === featsShown) return;
  featsShown = key;
  const box = $('feat-alerts');
  box.replaceChildren(...show.map((f) => {
    const row = el('div', 'code-alert feat-alert');
    const main = el('div', 'ca-main');
    const [name, ...rest] = f.title.split(': ');
    main.append(el('div', 'ca-title', 'FEAT READY'), el('div', 'fa-name', name), el('div', 'ca-sub', rest.join(': ') || f.sub));
    main.title = f.sub;
    const go = el('button', 'copy', 'Show me');
    go.addEventListener('click', () => selectTab('feats'));
    const close = el('button', 'fa-close');
    close.title = 'Dismiss';
    close.setAttribute('aria-label', 'Dismiss');
    close.append(icon('x'));
    close.addEventListener('click', () => {
      prefs.set('featAlertsDismissed', [...prefs.get('featAlertsDismissed', []), f.id]);
      featsShown = '';
      renderFeatAlerts(list);
    });
    row.append(main, go, close);
    return row;
  }));
  box.hidden = !show.length;
}

function renderTimers() {
  updateSavebar();
  $('timers').hidden = !cooldowns;
  if (!cooldowns) return;
  renderFeatAlerts(cooldowns.feats || []);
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
  initReset();
  startUpdates();
  showIdle('Loading the game data…', 'The first run reads the sketches from your Rejected Draft install, which takes a moment.', 'loading');
  // Reopen on the tab used last; it fills in once the game data has loaded.
  selectTab(prefs.get('tab', 'critique'));
  const init = await api.init();
  if (!init.ok) {
    setStatus('error', 'No data');
    showIdle('Couldn’t load the sketch data', init.error, 'error');
    return;
  }
  records = init.records;
  artDir = init.artDir;
  matcher = Matcher.create(init.refs, { questions: init.questions });
  pollStrategy(); // the game data is loaded now, so the save tabs can work
  pollRedraw();
  window.__debug = { records, matcher, notes: init.notes };
  debug = await api.debugEnabled();
  tick();
}

start();
