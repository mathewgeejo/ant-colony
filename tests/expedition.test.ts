import { describe, expect, it } from 'vitest';
import { createSim } from '../src/sim/scenarios.ts';
import { M } from '../src/sim/materials.ts';
import { restore, snapshot } from '../src/sim/persist.ts';
import { learnFromMove, newWildlife } from '../src/sim/wildlife.ts';

describe('worker expeditions and wildlife settlements', () => {
  it('counts actual deliveries once and persists the completed pantry run', () => {
    const sim = createSim({ scenario: 'living-world', seed: 2 });
    sim.applyNow({ t: 'playWorker', id: 0 });
    const i = sim.a.findById(sim.player.id);
    expect(i).toBeGreaterThanOrEqual(0);
    const col = sim.colonies[sim.a.colony[i]]!;
    const before = col.store.sugar;
    for (let trip = 0; trip < 3; trip++) {
      sim.a.carry[i] = M.SUGAR;
      sim.carriedFood[0]++;
      sim.applyNow({ t: 'workerStep', dx: 0, dy: 0 });
    }
    expect(sim.player.deliveries).toBe(3);
    expect(col.store.sugar).toBe(before + 3);
    sim.applyNow({ t: 'playWorker', id: -1 });
    sim.applyNow({ t: 'workerStep', dx: 0, dy: 0 });
    expect(restore(snapshot(sim)).player).toEqual({ ...sim.player, id: 0, deliveries: 3 });
  });

  it('forms settlements through contact and preserves their membership across loading', () => {
    const sim = createSim({ scenario: 'living-world', seed: 2 });
    expect(sim.critters.settlements).toHaveLength(0);
    for (let t = 0; t < 60; t++) sim.step();
    expect(sim.critters.settlements.length).toBeGreaterThan(0);
    const copy = restore(snapshot(sim));
    expect(copy.critters.settlements).toEqual(sim.critters.settlements);
    expect(copy.critters.list.map(c => c.community)).toEqual(sim.critters.list.map(c => c.community));
  });

  it('learns from the cost of its last movement', () => {
    const animal = newWildlife(1, 2, 0, 0, 0);
    learnFromMove(animal);
    animal.lastChoice = 2;
    animal.hp -= .2;
    learnFromMove(animal);
    expect(animal.learned[2]).toBeLessThan(0);
    expect(animal.learned[1]).toBe(0);
  });
});
