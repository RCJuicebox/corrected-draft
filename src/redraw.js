// Redraw tab: the Rough-and-up sketches rolled in the current Redraw, read from the save.
// Read-only, like everything else the helper takes from the save.

const RARITIES = ['rough', 'framed', 'opus', 'masterpiece'];

// The Paragons sit outside the rarity order the game uses for spawn odds (`Sn` in its code).
const PARAGONS = new Set(['nascent_paragon', 'awakened_paragon', 'transcendent_paragon', 'the_false_paragon']);

const asSet = (v) => new Set(Array.isArray(v) ? v : v instanceof Set ? [...v] : []);

function redrawList(state, sketchInfo) {
  const info = new Map(sketchInfo.map((s) => [s.id, s]));
  const unlocked = asSet(state.glossaryUnlocks);
  const unscrambled = asSet(state.unscrambledGlossaryItems);
  const encountered = asSet(state.encounteredGlossaryItems);
  const guaranteed = asSet(state.guaranteedSketchIds);
  const bonus = asSet(state.bonusSketchIds);
  const hidden = asSet(state.hiddenSketches);
  const runWins = state.sketchRunVictories || {};
  const maxVictories = Number((state.fundamentals || {}).maxVictories) || 0;
  const chances = state.rarityChances || {};
  const rolled = asSet(state.availableSketches);

  const groups = RARITIES.map((rarity) => {
    const order = sketchInfo.filter((s) => s.rarity === rarity && !PARAGONS.has(s.id)).map((s) => s.id);
    const place = new Map(order.map((id, i) => [id, i]));
    let furthest = -1;
    order.forEach((id, i) => { if (unlocked.has(id)) furthest = i; });
    const chance = Number(chances[rarity]) || 0;

    const sketches = [...rolled]
      .filter((id) => info.has(id) && info.get(id).rarity === rarity)
      .map((id) => {
        const p = place.has(id) ? place.get(id) : null;
        return {
          id,
          name: info.get(id).name,
          place: p === null ? null : p + 1, // 1-based, as a player would count
          isNew: !unlocked.has(id),
          seen: unscrambled.has(id) ? 'unscrambled' : encountered.has(id) ? 'encountered' : 'never',
          guaranteed: guaranteed.has(id),
          bonus: bonus.has(id),
          hidden: hidden.has(id),
          wins: Number(runWins[id]) || 0,
        };
      })
      .sort((a, b) => (a.place ?? -1) - (b.place ?? -1));

    return {
      rarity,
      chance,
      total: order.length,
      unlockedCount: order.filter((id) => unlocked.has(id)).length,
      furthest: furthest < 0 ? null : { place: furthest + 1, name: info.get(order[furthest]).name },
      sketches,
    };
  });

  return {
    redrawCount: Number(state.redrawCount) || 0,
    maxVictories,
    scrapCount: [...rolled].filter((id) => info.has(id) && info.get(id).rarity === 'scrap').length,
    groups,
  };
}

module.exports = { redrawList };
