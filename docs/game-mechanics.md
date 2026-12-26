# Rejected Draft: game mechanics reference

What Corrected Draft knows about how the game works. Everything here was read from the game's own
bundled code (`resources/app.asar`, `dist/assets/game-store-*.js` and `data-skill-tree-*.js`), not
guessed from play. Function names in `code` are the minified names in the build this was read from;
they change between game versions, so treat them as a guide to where to look, not as stable names.

The helper only reads the save. It never writes it.

## The save

- `%APPDATA%\Rejected Draft\saves\steam\slot-1.json`. The whole file is base64. Decode it, parse
  the JSON, and read `.state`.
- There is no fight in progress in the save (no combat state). Fights are only visible through
  counters:
  - `lastEnemyId`
  - `redrawDeaths` and `redrawVictories`
  - `totalVictories`
  - `sketchRunVictories` (per sketch, this Redraw)
  - `sketchVictories` (per sketch, all time)
- `playerStats` holds your final stats (ATK, HP, armor and so on), with Meditation buffs included.
  `battleStats` holds the raw stats from sketch rewards.
- `fundamentals` holds the reward rules:
  - `extraVictoriesPerWin`
  - `rewardDecay`
  - `maxVictories`
  - `<currency>RewardMultiplier` and `<currency>RewardExponent`
  - `featMedalMultiplier`
  - `timeAcceleration`
  - `inspirationCapBonus`
- `multiverse` holds:
  - `currentUniverseId`
  - `homeArtistDifficulty`
  - `currentUniverseArtistUnlocked` and `currentUniverseArtistDefeated`
  - `resolvedEffects` (universe and first-clear perks such as `hasteStackCapBonus`,
    `inspirationStackCapBonus` and `timeAccelerationBonus`)

## Combat

The helper's simulator, `src/combat.js`, is a rule-for-rule port of the game's combat. Each part
names the game function it copies.

### Timing (main loop)

- Your attack interval is `attackSpeed / ta × (1 + Slow × 0.001) / (1 + Haste × 0.001)`, doubled
  while Banana Slip is on you. `ta` is the time acceleration.
- The enemy follows the same rule with its own stats.
- The regen tick runs every `1001 / ta` ms. The status tick runs every `1002 / ta` ms.
- A counter-attack is queued `200 / ta` ms after the attack that triggered it.
- When events fall on the same moment, they run in this order: pending counters, you, the enemy,
  regen, then status.
- The enemy's death is checked before yours, so a trade where both reach 0 HP is a win.

### One attack, in order (`Do`)

1. Remedy
2. Paralysis
3. Hinder
4. Banana peel
5. Hypnotize (you hit yourself)
6. Multistrike count
7. Opacity
8. Hot Potato
9. The strikes. For each strike, in this order:
   1. Dodge, then block, then armor
   2. The on-hit statuses
   3. Leap blocking
   4. Grapple
   5. Elemental Manipulation
   6. Hot Potato pass
   7. Balloon pop
   8. Brittle growth
   9. Thorns
   10. Self buffs
10. After the strikes: Exacerbate, Resonance, Purge, Bleed recoil, Curse, and Lifesteal last.

### Stacks

- Your stacks are capped. The caps are Haste 1000, Inspiration 100, Leap 1000 and Energy Wave
  1000, plus universe and fundamentals bonuses.
- **Enemy stacks are not capped.** A long fight against a stacking enemy gets worse without limit.
- Intercept constants: `Ha = 10` and `Ga = 1000`.
- Execute triggers below 30% HP (`Un = 0.3`). Berserk triggers below 25% HP (`Fn = 0.25`).

### Status tick (`$c`) and regen tick (`Jc`)

- The status tick handles, in order:
  - Burn, Plague, Poison and Black Flame
  - Energy Wave (both sides)
  - Inspiration
  - Balloon
  - Irradiate
- **Energy Wave**:
  - Each tick spends `max(1, floor(stacks × 0.1))` stacks.
  - It deals `attack × spent × (1 + Inspiration%)` damage.
  - **It ignores dodge, armor and block.** This is what makes Mega Pan deadly.
- **Inspiration**:
  - Each tick adds stacks equal to the owner's Inspiration chance.
  - It multiplies base damage and Energy Wave damage.
- **Regen**:
  - Each regen tick heals `min(regen × (1 − Freeze% × 0.01), missing HP)`.
  - While frozen, it is reduced, and Shatter can break the freeze.

### Hot Potato

The attacker holding Hot Potato rolls on each attack:

| Roll | Effect |
|---|---|
| below 0.50 | +1 stack |
| 0.50 to 0.60 | +5 stacks |
| 0.60 to 0.65 | +10 stacks |
| 0.65 to 0.75 | stacks ×2 |
| 0.75 to 0.78 | stacks ×3 |
| 0.78 to 0.80 | stacks ×4 |
| 0.80 to 0.95 | explodes on the holder for `stacks ×` the holder's vulnerability |
| 0.95 and above | passes to the target |

### Enemy scaling (`oa = j0(B0(stats))`)

- Every sketch stat is scaled by the universe's constraint keys for that stat's category. For
  example, ATK uses the attack multipliers. Stats marked decay-immune skip decay.
- The vulnerability is then multiplied by `vulnerabilityEffectMultiplier`.
- `npm run extract` writes the category table to `data/sketches.json` as `statTable`.

### The Artist (`H0`)

- The Artist is built from `universe.artistStats` and the Artist level `L` (`mi`):

  | Stat | Change per level |
  |---|---|
  | ATK | ×1.02^L |
  | HP | ×1.03^L |
  | Armor and block amount | ×1.025^L |
  | Attack speed | ÷1.001^L |
  | Block chance | ×1.001^L |

- In standard mode, `L` is `multiverse.homeArtistDifficulty`.
- **The Artist is not scaled by the universe's multipliers.** Its listed stats are what you fight.

## Rewards

### One victory's currency (`Ca`, then the multipliers)

```
base  = amount × (1 + RewardMultiplier/100) × featMedalMultiplier
value = base ^ (1 + RewardExponent)                  (the exponent only applies if base > 1)
      × universe currency/all-reward multipliers
      × brush reward:<currency> effect
      × booster (if the sketch is boosted)
      × decay
```

- Decay: victory number `k` on a sketch in this Redraw pays `1 / (1 + k × rewardDecay)`.
- After `maxVictories` victories, a sketch pays nothing more.
- One fight can grant several victories, through `extraVictoriesPerWin` and overkill. Win counts
  read from the save are therefore approximate.
- The reward exponent compounds. One level of `<Currency> Resonance` (+0.01 exponent) multiplies
  every victory by `10^(0.01 × log10(base))`. On a large base, such as Mega Pan's 9e6 Acrylic,
  that is about ×1.19 a level.
- Generators:
  - A scaling generator's source is `totalBattleEarnedCurrencies`: without battle earnings in a
    currency it makes nothing. A full run's total is close to battles × generator.
  - The Acrylic generator tool costs 1e16 Marker.
  - Each second, it makes 0.01% of the Acrylic you have won in battle this Redraw.
  - `data/sketches.json` → `tools` lists every tool, with its cost and unlock key.

### Feat medal prices (`getMedalCost`, `purchaseMedal`)

- The n-th enhancement costs `10 × 1.1^(n(n−1)/2)`, paid from your largest currency, only in 00-0000.
- `n` leaves out the medals the game enhances by itself (`autoPurchase`), although the save lists
  them in `purchasedMedals` too. The "below 50 medals" warning on PR-Ȧ7Ø9 uses the same count.

### Stats (`_e`, `bh`)

- Final stat = (base + battle stats) × the product of the multiplicative shop upgrades, plus the
  additive shop upgrades, then:
  - × the fundamentals `*Increase` percentages
  - × the glossary multiplier and the universe stat multipliers (ATK and HP only)
  - × the Meditation buffs
- Attack speed works the other way. It is divided by these multipliers, with a floor of 50 ms
  before the speed cap and `speedCap` (default 500) after.

## Creative Pivot (`useSketchSwapper`)

- Each Redraw rolls up to 2 replacements per rarity (Rough to Masterpiece) into
  `preSelectedPivotSketches`, before the tool is bought. They exclude sketches already in the
  Gallery, banished ones and retired ones.
- A swap takes the first replacement still valid for that rarity and rolls at random only when none
  is left. Which sketch you swap out does not matter beyond its rarity.
- Uses per Redraw: 1 + `fundamentals.swapperUses`. Not allowed on a sketch with a win, a
  guaranteed, bonus or already swapped one, or a Paragon. Masterpieces need `masterpieceSwapper`;
  Scraps need a universe with `creativePivotHigherRarityChance` or a lowered `scrapRarityChance`.
- `creativePivotHigherRarityChance` 1 takes the next rarity's replacement instead.

## Universe-specific rules

- **mv-medium-2, `removeZeroVictorySketchOnFirstVictory`.**
  - The first win on a sketch in a Redraw removes one other sketch that has 0 wins and a rarity no
    higher than the one beaten.
  - The pick is deterministic: a reservoir sample seeded by FNV-1a of the beaten id and
    `sketchRemovalSeed`.
  - Removed sketches come back at the next Redraw.
  - The Beat tab's Kill plan orders first wins so removals land on junk.
- **Preserved skills on reincarnation.** Each universe in `completedUniverseIds` keeps its
  `firstClear.preservedSkills` at the higher of the current level and the stored level.

## How the helper checks itself

- `src/fights.js` watches the save every 3 seconds.
- Each loss (from `redrawDeaths`) and each win (from `sketchRunVictories`) is logged to
  `fight-log-2.json` with the win chance the simulator gave beforehand.
- One win adds 1 victory + overkill (`floor(damage past 0 × overkillMultiplier ÷ enemy max HP)`) +
  Victory Lap (1 + `extraVictoriesPerWin`, only while it is on), up to the sketch's max victories.
- Under Auto Challenge the next fight starts with the HP and debuffs left from the win
  (`challengeSketch(id, true)`). A death gives a fresh start. The logged odds follow this
  (`series` in `src/combat.js`); the Fight plan's odds are for a fresh start.
- Erased sketches are predicted at their erased HP.
- The Plan tab's **Prediction check** compares the predictions with what happened and flags any
  sketch where the two disagree.
- If a sketch is flagged, the simulator is missing a rule for that sketch's stats. That is the
  place to look next.
