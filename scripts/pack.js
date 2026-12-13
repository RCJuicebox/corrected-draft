// Builds a self-contained copy of the helper to give to someone else:
//
//   npm run pack   ->   dist/Corrected Draft.zip
//
// The package contains only the app. It does not include any game data or artwork;
// each copy reads those from the Rejected Draft install on the PC it runs on.

const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');

async function main() {
  const { packager } = require('@electron/packager');
  const root = path.join(__dirname, '..');
  const out = path.join(root, 'dist');
  const [appDir] = await packager({
    dir: root,
    name: 'Corrected Draft',
    platform: 'win32',
    arch: 'x64',
    out,
    overwrite: true,
    asar: true,
    icon: path.join(root, 'build', 'icon.ico'),
    // Leave out extracted game data, tests (which hold game screenshots) and build output.
    ignore: [/^\/data($|\/)/, /^\/test($|\/)/, /^\/debug($|\/)/, /^\/dist($|\/)/, /^\/\.claude($|\/)/],
  });
  fs.writeFileSync(path.join(appDir, 'READ ME.txt'), [
    'Corrected Draft',
    '',
    'A small always-on-top card that shows the answers for the Pop Critique',
    'mini game in Rejected Draft.',
    '',
    '1. Unzip this whole folder anywhere.',
    '2. Start Rejected Draft.',
    '3. Run "Corrected Draft.exe".',
    '   Windows may warn that the app is unrecognised because it is not signed:',
    '   choose "More info", then "Run anyway".',
    '4. Open Pop Critique in the game. The card fills in when a question appears.',
    '',
    'Strategy tab',
    'The Strategy tab reads your save (read-only, every few seconds) and lists',
    'what to do next: Concept Milestones to chase or claim, when to Redraw,',
    'which sketches you can beat, which Archive skills to buy, which Shop',
    'auto-buys to switch off, whether to Redraw now or wait for a milestone,',
    'and the next universes in the Multiverse. Fight odds are simulated from',
    'the game rules for combat.',
    '',
    'Brush tab',
    'Your pending brush, which brush to wear now, and when to swap Concept and',
    'QE brushes as the run goes on.',
    '',
    'Matrix tab',
    'Every brush effect: the best you own, what you wear, what the next brush',
    'brings, and which effects you are missing.',
    '',
    'Presets tab',
    'One Brush preset per effect (battle rewards, then QE, then Concepts), each',
    'with your best brush for it, and which of your in-game presets need changing.',
    '',
    'Uni Skills tab',
    'The skills the current universe and each universe you have cleared let you',
    'keep through reincarnation, and whether you have purchased each one (a skill',
    'you never bought is not kept).',
    '',
    'The helper only ever reads your save; it never changes it.',
    '',
    'The helper reads the sketch data from your own Rejected Draft install the',
    'first time it runs (and again after game updates). If it cannot find the',
    'game it asks you to pick the folder that contains "Rejected Draft.exe".',
    '',
    'Notes',
    '- The game must be in English for the answer banner; other languages still',
    '  get the full card.',
    '- Keep the game window at least about 640 pixels wide.',
    '- Drag the card by its title bar; it remembers where you put it.',
    '',
  ].join('\r\n'));
  const zip = path.join(out, 'Corrected Draft.zip');
  fs.rmSync(zip, { force: true });
  execFileSync('powershell', ['-NoProfile', '-Command',
    `Compress-Archive -Path '${appDir.replace(/'/g, "''")}' -DestinationPath '${zip.replace(/'/g, "''")}'`], { stdio: 'inherit' });
  console.log(`Folder: ${appDir}`);
  console.log(`Zip:    ${zip} (${(fs.statSync(zip).size / 1048576).toFixed(0)} MB)`);
}

main().catch((err) => { console.error(err); process.exit(1); });
