import { describe, expect, it } from 'vitest';
import { createSim } from '../src/sim/scenarios.ts';
import { M } from '../src/sim/materials.ts';
import { restore, snapshot } from '../src/sim/persist.ts';
import { treatyBetween } from '../src/sim/society.ts';
import { learnFromMove, newWildlife } from '../src/sim/wildlife.ts';

describe('worker expeditions and wildlife settlements', () => {
  it('can possess a worker of the watched kingdom', () => {
    const sim = createSim({ scenario: 'living-world', seed: 42 });
    const [, kingdom] = sim.aliveColonies();
    sim.applyNow({ t: 'playWorker', id: 0, colonyId: kingdom.id });
    expect(sim.a.colony[sim.a.findById(sim.player.id)]).toBe(kingdom.slot);
  });

  it('applies diplomacy to both kingdoms and records a meteor at the altered cells', () => {
    const sim = createSim({ scenario: 'living-world', seed: 42 });
    const [a, b] = sim.aliveColonies();
    sim.applyNow({ t: 'diplomacy', from: a.id, to: b.id, action: 'truce' });
    expect(treatyBetween(a, b.id, sim.tick)?.kind).toBe('peace');
    expect(treatyBetween(b, a.id, sim.tick)?.kind).toBe('peace');
    sim.applyNow({ t: 'diplomacy', from: a.id, to: b.id, action: 'rivalry' });
    for (const [from,to] of [[a,b],[b,a]]) {
      expect(treatyBetween(from, to.id, sim.tick)).toBeUndefined();
      expect(from.war?.relations.find(r => r.id === to.id)?.hostility).toBeGreaterThan(1.2);
    }
    const x = 14, y = sim.w.surface[x] + 8;
    const before = sim.w.tempAt(x, y);
    sim.applyNow({ t: 'meteor', x, y, r: 4 });
    expect(sim.w.get(x, y)).toBe(M.AIR);
    expect(sim.w.get(x, y + 4)).toBe(M.FIRE);
    expect(sim.w.tempAt(x, y)).toBeGreaterThan(before);
    expect(restore(snapshot(sim)).events.at(-1)?.site).toEqual({ x, y });
  });

  it('lets the player landscape and populate an unclaimed generated world', () => {
    const sim = createSim({ scenario: 'living-world', seed: 42, world:{colonies:0} });
    expect(sim.aliveColonies()).toHaveLength(0);
    sim.applyNow({t:'habitat', kind:'meadow', x:40, y:10, r:2});
    expect(sim.w.get(40,9)).toBe(M.TOPSOIL);
    expect(sim.w.get(40,8)).toBe(M.PLANT);
    sim.applyNow({t:'habitat', kind:'dune', x:64, y:10, r:2});
    expect(sim.w.get(64,7)).toBe(M.SAND);
    sim.applyNow({t:'colony', species:'lasius-niger', x:140, y:sim.w.surface[140]-1, workers:35});
    expect(sim.aliveColonies()).toHaveLength(1);
  });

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
