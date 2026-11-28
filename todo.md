# Ant Colony Sandbox — WorldBox experience checklist

The player can draw a habitat, populate it, let kingdoms develop, then intervene and see who survives. WorldBox gives players freely available creation and destruction powers alongside autonomous civilizations and diplomacy. Here, the world is a living cross-section. The surface connects kingdoms, and zooming in reveals the workers and galleries that sustain them. [WorldBox](https://www.superworldbox.com/) · [Developer’s game description](https://store.steampowered.com/app/1206560/WorldBox__God_Simulator/)

## 1. Create and populate

- [x] Open Living World at a scale that shows all kingdoms. Make its flags selectable with Look and provide a one-click journey between the whole map and a watched nest.
- [x] Put terrain, life, food, and disasters in a grouped powers dock. Give players a visible brush size, a species choice when founding kingdoms, and immediate access to the detailed workbench.
- [x] Make generating another world easy. Offer a fresh seed and keep the existing world sizes, kingdom count, hand-built scenarios, and blank canvas accessible.
- [x] Allow an unclaimed generated world with zero kingdoms. Add meadow and dune stamps that place living plants, soil, and loose sand into the actual simulation.
- [x] Fit the dock on touch screens in both orientations. Preserve keyboard activation of a focused control.

## 2. Intervene and watch

- [x] Add a meteor power. One click should excavate a crater and leave heat and fire that the existing terrain simulation can react to. Undo should rewind the impact as a single edit.
- [x] Give the player direct diplomacy powers. Select two living kingdoms and broker a truce or provoke a rivalry. Show the result in both kingdoms’ relations and let the existing simulation decide what happens next.
- [x] Expose weather and predator world laws and the existing territory and trail overlays directly from play mode.
- [x] Replace the compulsory-looking goal in the main HUD with the watched kingdom’s current need. Keep long-term milestones in the colony sheet and expose each scenario’s intervention from the map.
- [x] Make worker possession respect the watched kingdom. Show who the player is helping and explain when that kingdom has no available worker.

## 3. Remember the world

- [x] Provide a browsable recent world history. Give impacts and floods map coordinates, group repeat flood reports, and let players revisit an event site.
- [x] Restore the watched kingdom, camera, and completed milestone progress with named local saves. Offer a quick way back to the most recent local save on a later visit.
- [x] Verify the full loop with seeded simulation checks and desktop and touch browser play. Exercise powers, diplomacy, inspection, history, saving, and recovery through player-facing controls.

## Verified

Typechecking and all 151 Vitest tests passed. The browser playthrough covers kingdom selection, touch placement, treaties, map layers, a meteor and its rewind, visiting the crater from history, and continuing a named save after refresh. The flood probe confirmed that repeated scans of the same flooded nest produce one alert and that its location survives a save/load. [Browser playthrough](scripts/ui-play-check.mjs) · [Simulation checks](tests/expedition.test.ts)
