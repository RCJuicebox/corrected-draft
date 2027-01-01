# How the card is organised

The card exists to help a player beat the universe they are in. Its pages follow that job, not
how the helper is built: **Requirements** (what beating this universe takes), **Strategy** (how
to do it) and **Execution** (what is done and what is left), with a command centre on top and
the optional tools after.

```
Now        command centre
Goal       Requirements
Plan       Strategy     Run · Fights · Grow · Redraw
Progress   Execution    Universe · Feats (module)
Brushes    module       Advice · Presets · Effects
Critique   module
```

Each page is a panel `tab-<page>` in `src/overlay.html`; `NAV` in `src/overlay.js` says which
pages sit under which tab. Advice sections come from `analyze()` in `src/strategy.js`, and each
names its page in `tab`. The order of the `run(...)` calls there is the order on the page.

## Pages

| Page | What it answers | Sections (from `analyze()` unless noted) |
|---|---|---|
| Now | Which universe, its rules, how far along, what next, what needs attention | Universe and rules (from *This universe*), *Clear checklist*, **Next up**: *Do now* then every `do` line from every page, each linked to where it lives; **Needs attention**: every `warn` line, *Game data incomplete* |
| Goal | What beating this universe takes | *This universe* (every rule in the game's own words, first-clear rewards, player tips, QE exponent), *Clear this universe* (the route and the ATK/HP the Artist takes), *Skills this universe keeps*, *Records to beat here*, *Not beatable yet* |
| Plan › Run | How to set up and play each run | *Every run*, Kill plan (`killPlan` from the main process), *Concept Milestones* |
| Plan › Fights | What to fight and how far to trust the odds | *Fight plan*, *Prediction check* |
| Plan › Grow | What to spend on between runs | *Grow between runs*, *Skills to buy (Quintessence)*, *Shop auto-buy*, *Principles* |
| Plan › Redraw | When to Redraw, what this Redraw rolled | *When to Redraw*, then what Creative Pivot swaps to and this Redraw's sketches (`api.redraw()`, polled every 2 s while open) |
| Progress › Universe | What is done and what is left; what comes after | *Clear checklist*, *Universe records* (a table: highest QE, earliest win, and your ATK and HP when the Artist died, from `artistkills.js`), *Multiverse* (medals, tier gates, next universes, codes for later, universes to hold off on), *Next kept skill ranks* (the cheapest ranks still to buy and how far your QE is), *Skills kept from …* |
| Progress › Feats | Side goals | *Feats you can do now*, *Close to a feat*, *Gallery feats*, *Medal enhancing*, *Other feats* |
| Brushes › Advice | Brush swaps | reset / softcap goal bar, *QE plan…*, *Pending brush*, *Brush tier chances*, *Brush to wear* |
| Brushes › Presets | Preset slots | *Reward presets*, *QE and Concept presets*, *Brushes you can recycle* |
| Brushes › Effects | Every brush effect | `matrix` |
| Critique | Pop Critique answers | screen capture and matcher |

The bottom dock: feat-ready alerts, secret codes usable today, Showdown and Meditation timers.
The title bar: status, Settings (updates, keep on top, modules, text size), minimise, close.

## Where everything went (from the tabs before)

| Before | Now |
|---|---|
| Critique | Critique (module) |
| Plan › Do now | Now › Next up |
| Plan › Concept Milestones | Plan › Run |
| Plan › Redraw | Plan › Redraw, as *When to Redraw* |
| Plan › Fight plan, Prediction check | Plan › Fights |
| Plan › Skills to buy, Shop auto-buy, Principles | Plan › Grow |
| Plan › Multiverse | split: this universe's part to Goal › *This universe*, the rest to Progress › *Multiverse* |
| Beat › Goal | Goal › *Clear this universe* |
| Beat › Every run, Kill plan | Plan › Run |
| Beat › Grow between runs | Plan › Grow |
| Beat › Not beatable yet | Goal |
| Redraw (sketch list) | Plan › Redraw |
| Brushes › Advice, Effects, Presets | Brushes (module), same three |
| Skills › Records to beat here, Skills this universe keeps | Goal |
| Skills › Universe records, Skills kept from … | Progress › Universe |
| Feats | Progress › Feats (module) |
| (new) | Now; Goal › rules in the game's words; *Clear checklist*; links between pages; modules |

A saved tab from before opens where its content went (`OLD_PAGES` in `overlay.js`).

## Modules

`MODULES` in `overlay.js`, switched in Settings and kept in `localStorage` (`modules`).

| Module | Off means |
|---|---|
| Pop Critique answers | no Critique tab, no screen capture, no status pill |
| Brushes | no Brushes tab; its lines in Do now (marked `module: 'brushes'`) leave Now |
| Feats | no Feats sub-tab, no feat alerts or taskbar flash |
| Cooldown timers | no Showdown / Meditation row |
| Secret code alerts | no code alerts or taskbar flash for them (Do now still lists codes to redeem) |

A module's own settings (reset time, softcap goal, dismissed feat alerts, open sections) are
separate keys, so they survive switching it off and on. Now, Goal, Plan and Progress are core.
A link to a page whose module is off is not drawn.

## Conventions

- One section = one collapsible group; its open state is remembered by title.
- Line kinds and colours: violet = do this · green = done · amber = needs attention (and universe
  rules) · red = problem · blue = tip or in progress · grey = locked, skipped or background.
- A line can link to another page (`item.link = { page, section?, label? }`); `goTo()` opens the
  page, the section and the line, and marks it for a moment.
- Each page under a tab starts with one line saying whether it is Requirements, Strategy or
  Execution (hidden with Details off).
- Text that points at another page names it as the tabs do: "Plan › Run", "Brushes › Presets".
