# Extending

Adding a drone kind or a module kind touches only a few registries.

## Adding a drone kind

The simulation tick, network layer, and HUD don't change.

1. **`packages/shared/src/kinds.ts`**: register stats in `UNIT_KIND_META`. `role` (attack, mine, repair, escort) decides when it launches.
2. **`packages/server/src/behaviors.ts`**: register a behavior in `kindBehaviors`.
3. **`packages/client/src/render/units.ts`**: write a `draw<Kind>(tint)` function that returns the hull, and add it to `UNIT_BODIES`.
4. Bind a key in `game.ts` (`net.spawnUnit("yourkind")`).

`pnpm test && pnpm typecheck && pnpm lint` should stay green.

## Adding a module kind

1. **`packages/shared/src/modules.ts`**: add an entry to `MODULE_KIND_META`.
   `maxPerPlayer`, `healHps`/`healRange` and `abilityRange`/`abilityDamage`/
   `abilityCooldownSeconds` are optional, so most modules are a few lines.
2. **`packages/client/src/render/modules.ts`**: draw it to fill one 32u cell.
3. **`packages/client/src/hud/BuildHud.svelte`** and **`kindInfo.ts`**: add its card and blurb.
4. Bind a placement key in `game.ts`.
