const { app, BrowserWindow, desktopCapturer, ipcMain, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const { loadData } = require('./refs');
const { analyze, codeAlerts, featAlerts, predictWin, killPlanInputs, lg, getArtistCache, setArtistCache, getRunShares, setRunShares } = require('./strategy');
const { createFightTracker } = require('./fights');
const { createKillTracker } = require('./artistkills');
const { redrawList, firstWinRemovals, pivotPlan } = require('./redraw');
const { killPlan } = require('./killplan');
const { autoUpdater } = require('electron-updater');

const GAME_WINDOW_TITLE = 'Rejected Draft';
const OVERLAY_TITLE = 'Corrected Draft';

let win = null;
const boundsFile = () => path.join(app.getPath('userData'), 'window.json');

function savedBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'));
    // Only reuse the position if it is still on a connected display.
    const visible = screen.getAllDisplays().some((d) => {
      const a = d.workArea;
      return b.x < a.x + a.width - 40 && b.x + b.width > a.x + 40 && b.y >= a.y - 10 && b.y < a.y + a.height - 40;
    });
    if (visible) return b;
  } catch { /* first run */ }
  const area = screen.getPrimaryDisplay().workArea;
  return { width: 400, height: 640, x: area.x + area.width - 420, y: area.y + 20 };
}

function createWindow() {
  win = new BrowserWindow({
    ...savedBounds(),
    minWidth: 300,
    minHeight: 220,
    title: OVERLAY_TITLE,
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    frame: false,
    alwaysOnTop: true,
    backgroundColor: '#15151a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false, // keep watching while the game has focus
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.removeMenu(); // no menu, so its zoom keys do not fight the overlay's own text size keys
  win.loadFile(path.join(__dirname, 'overlay.html'));
  win.once('ready-to-show', () => win.showInactive());
  const persist = () => {
    try { fs.writeFileSync(boundsFile(), JSON.stringify(win.getBounds())); } catch { /* ignore */ }
  };
  win.on('moved', persist);
  win.on('resized', persist);
  win.on('closed', () => { win = null; });
}

ipcMain.handle('init', () => {
  try {
    const { strategyData: sd, ...rest } = loadData();
    strategyData = sd;
    return { ok: true, ...rest };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Id of the game's window for screen capture, or null when the game is not running.
ipcMain.handle('find-game', async () => {
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 0, height: 0 } });
  const game = sources.find((s) => s.name === GAME_WINDOW_TITLE);
  return game ? game.id : null;
});

ipcMain.on('close', () => app.quit());
ipcMain.on('minimize', () => { if (win) win.minimize(); });
ipcMain.on('set-pinned', (_e, on) => { if (win) win.setAlwaysOnTop(Boolean(on), 'screen-saver'); });

// ---------- Showdown and Meditation cooldowns ----------
//
// The game writes its save (base64-encoded JSON) about every 10 seconds, and it records
// when each cooldown started. The lengths follow the game's own rules:
//   Showdown:   30 minutes minus one minute per level of the Rapid Showdowns skill
//   Meditation: the "Meditation Cooldown" value stored in the save, in seconds
// The save is only ever read here, never written.
const SHOWDOWN_BASE_MS = 30 * 60 * 1000;

function newestSave() {
  const root = path.join(app.getPath('appData'), 'Rejected Draft', 'saves');
  let best = null;
  for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    for (const name of fs.readdirSync(path.join(root, dir.name))) {
      if (!/^slot-\d+\.json$/.test(name)) continue;
      const file = path.join(root, dir.name, name);
      const mtime = fs.statSync(file).mtimeMs;
      if (!best || mtime > best.mtime) best = { file, mtime };
    }
  }
  return best;
}

// The game state from the newest save, or null (no save yet, or caught mid-write).
function readSaveState() {
  const save = newestSave();
  if (!save) return null;
  saveAgeMs = Date.now() - save.mtime;
  saveMtime = save.mtime;
  return JSON.parse(Buffer.from(fs.readFileSync(save.file, 'utf8'), 'base64').toString('utf8')).state;
}

// ---------- Strategy tab ----------
// Advice worked out from the save and the game data (see strategy.js). Read-only, like the timers.
let strategyData = null;
let lastStrategy = null;
let saveAgeMs = 0; // how old the save file was at the last read
let saveMtime = 0; // when the save file read last was written

// Pending-QE and earned-currency readings over the last 40 minutes, for the doubling time on the Strategy tab.
// Fed by every save read (the timers poll every 5 s even while the tab is closed).
// Kept on disk too, so restarting the helper keeps the readings (JSON turns -Infinity into null).
const historyFile = () => path.join(app.getPath('userData'), 'history.json');
const pendingHistory = [];
function loadHistory() {
  try {
    const neg = (v) => (v === null ? -Infinity : v);
    const negAll = (o) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, neg(v)]));
    const now = Date.now();
    for (const h of JSON.parse(fs.readFileSync(historyFile(), 'utf8'))) {
      if (now - h.t > 40 * 60000) continue;
      pendingHistory.push({ ...h, pendingLog: neg(h.pendingLog), earned: negAll(h.earned), concepts: negAll(h.concepts) });
    }
  } catch { /* no saved readings yet */ }
}
function saveHistory() {
  try { fs.writeFileSync(historyFile(), JSON.stringify(pendingHistory)); } catch { /* readings stay in memory */ }
}
function recordPending(state) {
  const now = Date.now();
  // The game saves about every 10 s while it runs. An old save means it is closed, and
  // readings taken then would look like a stall.
  if (saveAgeMs > 90000) return;
  const last = pendingHistory[pendingHistory.length - 1];
  if (!last || now - last.t >= 30000) {
    // Currency earned this Redraw too, for milestone ETAs on the Strategy tab.
    const earned = Object.fromEntries(Object.entries(state.totalEarnedCurrencies || {}).map(([c, v]) => [c, lg(v)]));
    // Concept totals, the equipped brushes and stored skips, so the Strategy tab can time brush
    // swaps from Concept growth measured under one brush with no skip in between.
    const concepts = Object.fromEntries(Object.entries(state.concepts || {}).map(([c, v]) => [c, lg(v)]));
    const col = ((state.multiverse || {}).collectibles) || {};
    pendingHistory.push({ t: now, redrawCount: Number(state.redrawCount) || 0, pendingLog: lg(state.pendingQuintessence),
      victories: Number(state.redrawVictories) || 0, earned, concepts, brushKey: [...(col.equipped || [])].sort().join('|'),
      skips: Number(state.timeSkipCharges) || 0,
      // ATK and HP, for how fast your stats grow (the Beat this universe plan).
      atkLog: lg((state.playerStats || {}).attack), hpLog: lg((state.playerStats || {}).maxHp) });
    saveHistory();
  }
  while (pendingHistory.length && now - pendingHistory[0].t > 40 * 60000) pendingHistory.shift();
  recordDeaths(state, now);
}

// Deaths per sketch. The save only counts deaths in the Redraw as a whole, so each time that
// count rises it is put down to the sketch being fought at that moment. With saves about 10 s
// apart this is approximate, which is enough to notice the same sketch killing you repeatedly.
const deathLog = [];
let lastDeathCount = null;
function recordDeaths(state, now) {
  const redrawCount = Number(state.redrawCount) || 0;
  const n = Number(state.redrawDeaths) || 0;
  if (lastDeathCount && lastDeathCount.redrawCount === redrawCount && n > lastDeathCount.n && state.lastEnemyId) {
    deathLog.push({ t: now, redrawCount, id: state.lastEnemyId, n: n - lastDeathCount.n });
  }
  lastDeathCount = { redrawCount, n };
  while (deathLog.length && now - deathLog[0].t > 30 * 60000) deathLog.shift();
}

// Fight results next to the predicted odds (see fights.js). Watched in the background, every
// save write, whichever tab is open; only read, never written to the save.
let fightTracker = null;
let killTracker = null; // your stats at each Artist win (see artistkills.js)
let fightWatchMtime = -1;
function watchFights() {
  if (!strategyData) return;
  if (!fightTracker) {
    fightTracker = createFightTracker({
      file: path.join(app.getPath('userData'), 'fight-log-2.json'),
      predict: (state, id) => predictWin(state, strategyData, id),
    });
  }
  if (!killTracker) killTracker = createKillTracker({ file: path.join(app.getPath('userData'), 'artist-kills.json'), lg });
  try {
    const save = newestSave();
    if (!save || save.mtime === fightWatchMtime) return;
    const state = JSON.parse(Buffer.from(fs.readFileSync(save.file, 'utf8'), 'base64').toString('utf8')).state;
    fightWatchMtime = save.mtime;
    killTracker.observe(state, save.mtime);
    if (fightTracker.observe(state, save.mtime).length) fightTracker.flush();
  } catch { /* caught mid-write: next time */ }
}

// The Beat tab's Artist simulations (one set per best run), so a restart doesn't redo them.
const artistCacheFile = () => path.join(app.getPath('userData'), 'artist-scores.json');
let artistCacheSaved = null;
function loadArtistCache() {
  try { setArtistCache(JSON.parse(fs.readFileSync(artistCacheFile(), 'utf8'))); artistCacheSaved = getArtistCache() && getArtistCache().value; } catch { /* none yet */ }
  try { setRunShares(JSON.parse(fs.readFileSync(runSharesFile(), 'utf8'))); } catch { /* none yet */ }
}
// Each currency's earnings in battles and in all, this Redraw and the last (for Concept advice).
// JSON turns -Infinity into null; strategy reads null as nothing earned.
const runSharesFile = () => path.join(app.getPath('userData'), 'run-concepts.json');
let runSharesAt = 0;
function saveRunShares() {
  if (Date.now() - runSharesAt < 60000) return;
  runSharesAt = Date.now();
  try { fs.writeFileSync(runSharesFile(), JSON.stringify(getRunShares())); } catch { /* next time */ }
}
function saveArtistCache() {
  const c = getArtistCache();
  if (!c || c.value === artistCacheSaved) return;
  artistCacheSaved = c.value;
  const { worth, ...value } = c.value;
  try { fs.writeFileSync(artistCacheFile(), JSON.stringify({ ...c, value })); } catch { /* next time */ }
}

ipcMain.handle('strategy', (_e, opts) => {
  if (!strategyData) return { ok: false, error: 'Loading the game data…' };
  try {
    const state = readSaveState();
    if (!state) return lastStrategy || { ok: false, error: 'No Rejected Draft save found yet.' };
    recordPending(state);
    let killPlan = null;
    try { const rm = removalsFor(state); killPlan = rm && rm.plan; } catch { /* the Beat tab shows no kill plan this time */ }
    lastStrategy = { ok: true, ...analyze(state, strategyData, Date.now(), pendingHistory, { deaths: deathLog, reset: (opts && opts.reset) || null, fightLog: fightTracker ? fightTracker.entries() : [], kills: killTracker ? killTracker.entries() : [] }), killPlan, readAt: Date.now(), saveAgeMs };
    saveArtistCache();
    saveRunShares();
    return lastStrategy;
  } catch (err) {
    // A save caught mid-write: keep showing the last good reading.
    return lastStrategy || { ok: false, error: `Could not read the save: ${err.message}` };
  }
});

// ---------- Redraw tab ----------
// First-win removals for the Beat tab's kill plan (universes with that rule only). The win chances come
// from the fight simulator, so they are worked out once per save write, not on every 2 s poll.
let chanceCache = { mtime: -1, chances: {} };
// Worked out once per save write: win chances for every unbeaten sketch and the kill plan.
function removalsFor(state) {
  const base = firstWinRemovals(state, strategyData);
  if (!base) return null;
  if (chanceCache.mtime !== saveMtime) {
    let inputs = { chances: {}, tool: null };
    try { inputs = killPlanInputs(state, strategyData, pendingHistory); } catch { /* shown without odds */ }
    let plan = null;
    try { plan = killPlan(state, strategyData, inputs); } catch { /* no plan this time */ }
    chanceCache = { mtime: saveMtime, chances: inputs.chances, plan };
  }
  return { ...firstWinRemovals(state, strategyData, chanceCache.chances), plan: chanceCache.plan };
}

// The Rough-and-up sketches rolled in the current Redraw (see redraw.js). Polled every 2 s while
// the tab is open; the game itself only rewrites the save about every 10 s.
ipcMain.handle('redraw', () => {
  if (!strategyData) return { ok: false, error: 'Loading the game data…' };
  try {
    const state = readSaveState();
    if (!state) return { ok: false, error: 'No Rejected Draft save found yet.' };
    // First-win removals and the kill plan are on the Beat tab; here only whether there is one, for its link.
    let killPlan = false;
    try { const rm = removalsFor(state); killPlan = Boolean(rm && rm.plan); } catch { /* no link this time */ }
    return { ok: true, ...redrawList(state, strategyData.sketchInfo), pivot: pivotPlan(state, strategyData), killPlan, saveAgeMs, readAt: Date.now() };
  } catch (err) {
    return { ok: false, retry: true, error: `Could not read the save: ${err.message}` };
  }
});

ipcMain.handle('cooldowns', () => {
  try {
    const state = readSaveState();
    if (!state) return null;
    recordPending(state);
    const fund = state.fundamentals || {};
    const when = (v) => (typeof v === 'number' ? v : null);
    return {
      showdown: {
        unlocked: Boolean(state.showdownUnlocked),
        start: when(state.showdownCooldownStart),
        cooldownMs: Math.max(0, SHOWDOWN_BASE_MS - (Number(fund.showdownCooldownReduction) || 0) * 60000),
      },
      meditation: {
        unlocked: Boolean(state.preBattleMeditationUnlocked),
        start: when(state.meditationCooldownStart),
        cooldownMs: Math.max(0, (Number(fund.meditationCooldownMax) || 0) * 1000),
      },
      // Date-limited secret codes (e.g. Fridays, days divisible by 5) usable today and not yet redeemed.
      codes: strategyData ? codeAlerts(state, strategyData, Date.now()) : [],
      // Feat medals that became ready to get (Gallery line-ups, progress at the target).
      feats: strategyData ? featAlerts(state, strategyData, Date.now()) : [],
    };
  } catch {
    return null; // no save yet, or caught mid-write; the next poll will retry
  }
});

// Flash the taskbar button briefly, e.g. when Showdown becomes available.
ipcMain.on('attention', () => {
  if (!win) return;
  win.flashFrame(true);
  setTimeout(() => { if (win) win.flashFrame(false); }, 4000);
});

// With --record, the overlay saves frames it could not match and a log of what it saw,
// into the project's debug/ folder (the last 40 frames are kept).
const debugDir = path.join(__dirname, '..', 'debug');
const debugOn = process.argv.includes('--record');
let debugCount = 0;
ipcMain.handle('debug-enabled', () => debugOn);
ipcMain.on('debug-log', (_e, line) => {
  if (!debugOn) return;
  fs.mkdirSync(debugDir, { recursive: true });
  fs.appendFileSync(path.join(debugDir, 'log.txt'), `${new Date().toISOString()} ${line}\n`);
});
ipcMain.on('debug-frame', (_e, png, note) => {
  if (!debugOn) return;
  fs.mkdirSync(debugDir, { recursive: true });
  const name = `frame-${String(debugCount++ % 40).padStart(2, '0')}.png`;
  fs.writeFileSync(path.join(debugDir, name), Buffer.from(png));
  fs.appendFileSync(path.join(debugDir, 'log.txt'), `${new Date().toISOString()} saved ${name} ${note || ''}\n`);
});

// The app used to be called "Pop Critique Companion". Carry its settings (window position,
// chosen game folder, readings) over the first time it runs under the new name.
function migrateOldSettings() {
  const oldDir = path.join(app.getPath('appData'), 'Pop Critique Companion');
  const newDir = app.getPath('userData');
  for (const name of ['window.json', 'config.json', 'history.json']) {
    const from = path.join(oldDir, name);
    const to = path.join(newDir, name);
    try {
      if (fs.existsSync(from) && !fs.existsSync(to)) {
        fs.mkdirSync(newDir, { recursive: true });
        fs.copyFileSync(from, to);
      }
    } catch { /* start fresh */ }
  }
}

// ---------- Automatic updates (opt-in) ----------
// Off until the user turns it on (the overlay asks once, and Settings has the switch). When on,
// it checks GitHub Releases now and every hour; a newer version downloads in the background and
// the overlay shows a banner to restart into it. A downloaded update also installs by itself the
// next time the app closes. "Check now" in Settings works with the switch off too.
autoUpdater.autoDownload = true;
autoUpdater.autoInstallOnAppQuit = true;
const UPDATE_EVERY_MS = 60 * 60 * 1000;
let updateTimer = null;
let updateState = { state: 'idle' };

function sendUpdate(next) {
  updateState = { ...next, at: Date.now() };
  if (win) win.webContents.send('update-status', updateState);
}
autoUpdater.on('checking-for-update', () => sendUpdate({ state: 'checking' }));
autoUpdater.on('update-available', (info) => sendUpdate({ state: 'downloading', version: info.version, percent: 0 }));
autoUpdater.on('download-progress', (p) => sendUpdate({ state: 'downloading', version: updateState.version, percent: p.percent }));
autoUpdater.on('update-not-available', () => sendUpdate({ state: 'current' }));
autoUpdater.on('update-downloaded', (info) => sendUpdate({ state: 'ready', version: info.version }));
autoUpdater.on('error', (err) => sendUpdate({ state: 'error', error: String((err && err.message) || err).split(/\r?\n/)[0] }));

function checkForUpdate() {
  if (!app.isPackaged) { sendUpdate({ state: 'dev' }); return; }
  if (updateState.state === 'ready' || updateState.state === 'downloading' || updateState.state === 'checking') return;
  autoUpdater.checkForUpdates().catch(() => { /* reported through the error event */ });
}

ipcMain.handle('update-info', () => ({ version: app.getVersion(), packaged: app.isPackaged, ...updateState }));
ipcMain.on('set-auto-update', (_e, on) => {
  clearInterval(updateTimer);
  updateTimer = null;
  if (!on) return;
  checkForUpdate();
  updateTimer = setInterval(checkForUpdate, UPDATE_EVERY_MS);
});
ipcMain.on('check-update', () => checkForUpdate());
// Installs silently and starts the new version.
ipcMain.on('install-update', () => { if (updateState.state === 'ready') autoUpdater.quitAndInstall(true, true); });

app.setAppUserModelId('com.rcjuicebox.correcteddraft'); // matches the installer's shortcuts (taskbar grouping)
app.whenReady().then(() => { migrateOldSettings(); loadHistory(); loadArtistCache(); createWindow(); setInterval(watchFights, 3000); });
app.on('window-all-closed', () => app.quit());
