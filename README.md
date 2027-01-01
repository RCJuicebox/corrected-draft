# Corrected Draft

A small always-on-top companion card for **Rejected Draft** that helps you plan and beat the universe you are in: its requirements, a strategy, and your progress, read from your save. Plus Pop Critique answers.

It only ever **reads** your save; it never changes it.

## Install (friends start here)

1. Go to the [latest release](https://github.com/RCJuicebox/corrected-draft/releases/latest) and download `Corrected-Draft-Setup-x.y.z.exe`.
2. Run it. Windows may warn that the app is unrecognised because it is not signed: choose **More info**, then **Run anyway**.
3. Start Rejected Draft, then Corrected Draft (Start menu or desktop shortcut).

**Updates are automatic.** The app checks for a new version when it starts (and every few hours), downloads it in the background, and installs it the next time you close it.

The first time it runs, the app reads the sketch data from your own Rejected Draft install (and again after game updates). If it cannot find the game, it asks you to pick the folder that contains `Rejected Draft.exe`.

## How it is organised

The card is built around beating the universe you are in, in three steps: **Requirements** (what it takes), **Strategy** (how you will do it) and **Execution** (what is done and what is left). See [docs/ui-structure.md](docs/ui-structure.md) for the full map.

- **Now**: the command centre. Which universe you are in and its special rules, the clear checklist (Artist unlocked, Artist beaten, kept skills maxed), **Next up** (every to-do from every page, each with a link to where it lives) and anything that needs attention.
- **Goal** (Requirements): every rule of this universe in the game's own words (with a link where the helper plans around one, such as the Kill plan for first-win removals), the route to a clear and the ATK and HP the Artist takes, the skills this universe keeps (level them before you leave), your records to beat here, and the sketches you can't beat yet.
- **Plan** (Strategy):
  - **Run**: what to set up every run (guarantees, Reward Boosters, Meditation, Precise Eraser, Shop), with each sketch's rewards scored by simulated win chance against the Artist, or against your hardest unreliable fights once the Artist is a sure win, the **Kill plan** (which first wins, in what order, at what priority), and Concept Milestones.
  - **Fights**: which sketches you can beat and which to skip, from a rule-for-rule copy of the game's combat (see [docs/game-mechanics.md](docs/game-mechanics.md)), and the **Prediction check** that compares those odds with your real wins and losses.
  - **Grow**: what to spend on between runs: ATK and HP skills, Archive skills to buy with Quintessence, Shop auto-buys to switch off, and the principles behind it all.
  - **Redraw**: when to Redraw, then the sketches rolled in the current Redraw by rarity, with new ones marked (the taskbar flashes when a Redraw brings one).
- **Progress** (Execution):
  - **Universe**: the clear checklist, a table of your records in every universe (highest QE, earliest win, and your ATK and HP when the Artist died; the game doesn't save those last two, so the helper logs them while it runs), what comes next in the Multiverse (medals, which universes unlock, the next universes and what their first clear gives, which to hold off on), the cheapest kept skill ranks still to buy (and how close your QE is), and the skills each cleared universe keeps.
  - **Feats**: Feat medals you can get right now, the ones you are close to, what each Gallery feat still needs, and medals waiting to be enhanced. When a feat becomes ready an alert appears at the bottom and the taskbar flashes.
- **Brushes** (module):
  - **Advice**: enter your **time to reset** (minutes into each run, or a countdown you **Start**) for the swap schedule that leaves the most QE then, or switch to **Softcap goal** for the fastest path to a softcap tier. Each swap gives the minutes to type into that preset’s **Equip in X minutes** timer (all counted from now) and its clock times. Also your pending brush and tier chances.
  - **Presets**: one Brush preset per effect with your best brush for it, which in-game presets need changing, and which brushes are safe to recycle.
  - **Effects**: every brush effect: the best you own, what you wear, what the next brush brings, and what you are missing.
- **Critique** (module): open Pop Critique in the game and the answers appear when a question shows up.

Along the bottom: Showdown and Meditation cooldowns, secret codes usable today and feats ready to get.

### Modules

Settings (the sliders button) lists the optional modules: **Pop Critique answers**, **Brushes**, **Feats**, **Cooldown timers** and **Secret code alerts**. Switching one off removes its tab and alerts (Critique also stops capturing the game window, and Brushes drops its advice from Now); its own settings are kept for when you switch it back on. Now, Goal, Plan and Progress are always on.

### Keys

- Ctrl + and Ctrl −: text size (Ctrl 0 resets).
- Left and Right on a focused tab: move between tabs.
- Escape: close Settings.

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
