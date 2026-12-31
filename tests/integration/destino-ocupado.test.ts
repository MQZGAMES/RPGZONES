// Caminho que termina numa casa ocupada por uma criatura parada: o herói já chegou, não espera a casa vagar.
import { expect, it } from 'vitest';
import { GAME_DATA as D } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import type { HeroEntity } from '../../src/game/entities/types';
import { teleport } from '../../src/game/movement/movement';
import { planWalk } from '../../src/game/movement/walk';
import { asActor } from '../../src/game/simulation/World';
import { isPz, isSolid } from '../../src/game/world/GameMap';
import { advance, makeSim } from '../helpers';

it('destino ocupado por uma criatura: larga o caminho ao lado dela', () => {
  const sim = makeSim('knight', { seed: 9 });
  const w = sim.world;
  const def = Object.values(D.heroes).find((h) => h.vocation === 'knight')!;
  const h = sim.addHero(def, createCharacter(D, { id: def.slotId, name: def.name, vocation: 'knight', now: 0, position: w.map.playerStart })) as HeroEntity;
  h.brain.nextThinkAt = Infinity;
  sim.update(16);
  const free = (x: number, y: number) => !isSolid(w.map, x, y) && !isPz(w.map, x, y) && !w.occupancy.has(y * w.map.width + x);
  const m = [...w.monsters.values()].find((o) => [0, 1, 2, 3, 4, 5].every((i) => i === 0 || free(o.x - i, o.y)))!;
  // criatura mansa e parada: não passeia nem persegue
  m.nextWanderAt = Infinity;
  m.def = { ...m.def, aggroRadius: 0 };
  teleport(w, h, m.x - 5, m.y);
  expect(asActor(w, h, () => planWalk(w, m.x, m.y, { quiet: true }))).toBe(true);
  advance(sim, 6000);
  expect(Math.max(Math.abs(h.x - m.x), Math.abs(h.y - m.y))).toBeLessThanOrEqual(1);
  expect(m.alive).toBe(true);
  expect(h.path?.length ?? 0).toBe(0);
});
