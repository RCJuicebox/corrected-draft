// Loads the extracted sketch data and builds the matching thumbnails.
// Main-process only (uses Electron's nativeImage to decode the artwork).

const fs = require('original-fs'); // plain fs would treat the game's app.asar as a folder
const path = require('path');
const { execFileSync } = require('child_process');
const { app, dialog, nativeImage } = require('electron');
const Matcher = require('./matcher');
const { extract, asarPathFor, DEFAULT_GAME_DIR, DEFAULT_OUT_DIR, DATA_VERSION } = require('../scripts/extract-data');

const GAME_FOLDER = 'Rejected Draft';

// A packaged copy cannot write inside its own folder, so it keeps the data in the user's profile.
const outDir = () => (app.isPackaged ? path.join(app.getPath('userData'), 'data') : DEFAULT_OUT_DIR);
const configFile = () => path.join(app.getPath('userData'), 'config.json');

function readConfig() {
  try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch { return {}; }
}

const hasGame = (dir) => Boolean(dir) && fs.existsSync(asarPathFor(dir));

// Every Steam library on this PC, read from Steam's own list of library folders.
function steamLibraries() {
  const roots = new Set(['C:\\Program Files (x86)\\Steam', 'C:\\Program Files\\Steam']);
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8', windowsHide: true });
    const m = /SteamPath\s+REG_SZ\s+(.+)/.exec(out);
    if (m) roots.add(path.normalize(m[1].trim()));
  } catch { /* Steam not in the registry */ }
  const libraries = new Set(roots);
  for (const root of roots) {
    try {
      const vdf = fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
      for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) libraries.add(path.normalize(m[1].replace(/\\\\/g, '\\')));
    } catch { /* no library list here */ }
  }
  return [...libraries];
}

// Finds the game's install folder: a saved choice, a Steam library, or by asking.
function findGameDir(allowAsk) {
  const config = readConfig();
  const candidates = [process.env.REJECTED_DRAFT_DIR, config.gameDir, DEFAULT_GAME_DIR,
    ...steamLibraries().map((lib) => path.join(lib, 'steamapps', 'common', GAME_FOLDER))];
  const found = candidates.find(hasGame);
  if (found) return found;
  if (!allowAsk) return null;
  const picked = dialog.showOpenDialogSync({
    title: 'Corrected Draft: select the Rejected Draft install folder',
    message: 'Select the folder that contains "Rejected Draft.exe"',
    properties: ['openDirectory'],
  });
  if (picked && hasGame(picked[0])) {
    try {
      fs.mkdirSync(path.dirname(configFile()), { recursive: true });
      fs.writeFileSync(configFile(), JSON.stringify({ ...config, gameDir: picked[0] }));
    } catch { /* not saved; will ask again next time */ }
    return picked[0];
  }
  return null;
}

// Returns { records, refs, notes, artDir, questions }. Re-extracts when the game has been updated.
function loadData() {
  const notes = [];
  const dataDir = outDir();
  const artDir = path.join(dataDir, 'art');
  let data = null;
  try { data = JSON.parse(fs.readFileSync(path.join(dataDir, 'sketches.json'), 'utf8')); } catch { /* not extracted yet */ }

  const gameDir = findGameDir(!data);
  if (gameDir) {
    const mtime = fs.statSync(asarPathFor(gameDir)).mtimeMs;
    if (!data || data.asarMtime !== mtime || data.version !== DATA_VERSION) {
      try {
        data = extract(gameDir, dataDir).out;
        notes.push('Game data refreshed from the installed game.');
      } catch (err) {
        notes.push(`Could not read the game data: ${err.message}`);
      }
    }
  } else if (!data) {
    throw new Error('Rejected Draft was not found. Restart the helper and select the folder that contains "Rejected Draft.exe".');
  } else {
    notes.push('Game install not found; using previously extracted data.');
  }
  if (!data) throw new Error('No sketch data available.');

  const records = [];
  const refs = [];
  for (const rec of data.records) {
    const img = nativeImage.createFromPath(path.join(artDir, rec.file));
    const { width, height } = img.getSize();
    if (!width || !height) continue;
    const ref = Matcher.buildRef({ data: img.toBitmap(), width, height, bgr: true });
    if (!ref) continue;
    records.push(rec);
    refs.push(ref);
  }
  if (records.length < data.records.length) {
    notes.push(`${data.records.length - records.length} artworks could not be loaded.`);
  }
  return {
    records, refs, notes, artDir,
    questions: data.questions || {},
    sketchInfo: data.sketchInfo || [],
    milestonesLog10: data.milestonesLog10 || [],
    currencyOrder: data.currencyOrder || [],
    // Used only by the Strategy tab, in the main process.
    strategyData: {
      sketchInfo: data.sketchInfo || [],
      statTable: data.statTable || [],
      tools: data.tools || [],
      milestonesLog10: data.milestonesLog10 || [],
      currencyOrder: data.currencyOrder || [],
      skills: data.skills || [],
      shopUpgrades: data.shopUpgrades || [],
      universes: data.universes || [],
      secretCodes: data.secretCodes || [],
      feats: data.feats || [],
      featHelpers: data.featHelpers || {},
      featConsts: data.featConsts || {},
      galleryFeats: data.galleryFeats || [],
      galleryArtistFeats: data.galleryArtistFeats || [],
      // Artist of each art version, by sketch: for the Gallery feats that need one artist's art.
      sketchArtists: data.records.reduce((m, r) => { (m[r.sketchId] = m[r.sketchId] || [])[r.version] = r.artist; return m; }, {}),
    },
  };
}

module.exports = { loadData };
