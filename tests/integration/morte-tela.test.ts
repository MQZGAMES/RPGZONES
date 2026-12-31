// A tela de morte só fala do saco no chão quando ele existe: a mochila cai toda, a não ser com o Amuleto da Perda.
import { expect, it } from 'vitest';
import { GAME_DATA } from '../../src/data';
import { damagePlayer, monsterSource, respawnPlayer } from '../../src/game/combat/combat';
import { buildSnapshot } from '../../src/integration/game-ui-bridge/snapshot';
import { makeSim } from '../helpers';

const AMULET = Object.values(GAME_DATA.items).find((i) => i.protectsOnDeath)!.id;

it.each([false, true])('morte com amuleto = %s', (amulet) => {
  const sim = makeSim('knight', { seed: 5 });
  const w = sim.world;
  const p = w.human;
  if (amulet) p.character.equipment.amulet = { itemId: AMULET, count: 1 };
  expect(buildSnapshot(sim, 1).player.lostBag).toBe(false);
  p.invulnerableUntil = 0;
  for (let i = 0; i < 20 && !p.dead; i++) damagePlayer(w, 999999, 'physical', monsterSource([...w.monsters.values()][0]!), true);
  expect(p.dead).toBe(true);
  expect(buildSnapshot(sim, 2).player.lostBag).toBe(!amulet);
  respawnPlayer(w);
  expect(buildSnapshot(sim, 3).player.lostBag).toBe(false);
});
