# Corrected Draft

A small always-on-top companion card for **Rejected Draft**: Pop Critique answers, plus strategy, brush and skill advice read from your save.

It only ever **reads** your save; it never changes it.

## Install (friends start here)

1. Go to the [latest release](https://github.com/RCJuicebox/corrected-draft/releases/latest) and download `Corrected-Draft-Setup-x.y.z.exe`.
2. Run it. Windows may warn that the app is unrecognised because it is not signed: choose **More info**, then **Run anyway**.
3. Start Rejected Draft, then Corrected Draft (Start menu or desktop shortcut).

**Updates are automatic.** The app checks for a new version when it starts (and every few hours), downloads it in the background, and installs it the next time you close it.

The first time it runs, the app reads the sketch data from your own Rejected Draft install (and again after game updates). If it cannot find the game, it asks you to pick the folder that contains `Rejected Draft.exe`.

## Tabs

- **Critique**: open Pop Critique in the game and the answers appear when a question shows up.
- **Strategy**: what to do next: Concept Milestones to chase or claim, when to Redraw, which sketches you can beat, which Archive skills to buy, which Shop auto-buys to switch off, and the next universes in the Multiverse. **Beat this universe** lays out the route to a clear: what pays for the Artist tool, the ATK and HP each key fight needs, and how long that takes at your current growth. Fight odds come from a rule-for-rule copy of the game's combat (see [docs/game-mechanics.md](docs/game-mechanics.md)), and a **Prediction check** compares them with your real wins and losses.
- **Redraw**: the sketches rolled in the current Redraw. In universes where your first win on a sketch removes another one (PA-4), a **First win removes** list shows, for every sketch not beaten yet this Redraw, what it gives (ATK, HP, Armor and other stats), your win chance, and which sketch its first win would remove right now, flagging removals of ATK/HP/Armor sketches. It refreshes after every kill.
- **Brush**: enter your **time to reset** (minutes into each run, or a countdown you **Start**) and get the swap schedule that leaves the most QE at that moment, named by preset (Shift+number) with clock times and the gain over wearing one brush. Or switch the bar to **Softcap goal** (20 by default) for the fastest brush path to that softcap tier and when you'll get there. It uses the game's own Concept and softcap math, so it works straight away. Also your pending brush and tier chances.
- **Matrix**: every brush effect: the best you own, what you wear, what the next brush brings, and which effects you are missing.
- **Presets**: one Brush preset per effect, each with your best brush for it, which of your in-game presets need changing, and which brushes no preset needs (safe to recycle, with the permanent bonus recycling gives).
- **Uni Skills**: your records to beat on a repeat clear (Earliest Victory, Fastest, Highest QE, with global ranks) for this and every cleared universe; the skills the current universe and each cleared universe let you keep through reincarnation, and whether you have bought each one.
- **Feats**: Feat medals you can get right now (with what to hide, unhide or favorite to line up the Gallery ones), the ones you are close to with progress bars, what each Gallery feat still needs (including which sketches to guarantee before your next Redraw when your guarantee slots can bring in the missing ones), and how many achieved medals are waiting to be enhanced. When a feat becomes ready, an alert appears at the bottom of the window (on any tab) and the taskbar button flashes. Progress uses the game's own formulas from your save.

### Notes

- The game must be in English for the answer banner; other languages still get the full card.
- Keep the game window at least about 640 pixels wide.
- Drag the card by its title bar; it remembers where you put it.

## Development

```
npm install
npm start               # run from source
npm run extract         # refresh data/ from the local game install
npm run selftest        # matcher self-test (needs data/)
npm run dist            # build the installer into dist/ without publishing
npm run pack            # portable zip instead of an installer (no auto-update)
```

### Publishing an update

```
npm version patch       # or minor; bumps the version and makes a git tag
git push --follow-tags
```

The **Release** GitHub Action builds the installer and publishes it as a release; everyone's installed copy picks it up.
