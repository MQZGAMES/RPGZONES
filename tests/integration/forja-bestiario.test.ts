// Forja no ferreiro (jogador e herói), abates por espécie e os dois no save.
import { describe, expect, it } from 'vitest';
import { GAME_DATA as D } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import { addItem, countItem } from '../../src/domain/rules/inventory';
import { evolveRecipe } from '../../src/domain/rules/evolve';
import { forgePlan, forgeReady, forgeReserve, isForge, visitForge } from '../../src/game/ai/hero/forge';
import { asActor } from '../../src/game/simulation/World';
import { damageMonster } from '../../src/game/combat/combat';
import { parseSave, toSaveFile } from '../../src/game/persistence/saveSchema';
import { makeSim } from '../helpers';

const smith = (w: ReturnType<typeof makeSim>['world']) => [...w.npcs.values()].find(isForge)!;

function rich(vocation: 'knight' | 'sorcerer' = 'knight') {
  const sim = makeSim(vocation, { seed: 5 });
  const def = D.heroes.boladex!;
  const c = createCharacter(D, { id: def.slotId, name: def.name, vocation: def.vocation, now: 0, position: sim.world.map.playerStart });
  c.level = 8; // (nível perto do das peças iniciais: as muito abaixo ele não evolui, vai trocar)
  const h = sim.addHero(def, c);
  h.brain.goal = null;
  c.bankGold = 500_000;
  c.inventory.fill(null);
  addItem(D, c.inventory, 'potion_health', 100);
  return { sim, w: sim.world, h, c };
}

describe('forja', () => {
  it('existe um ferreiro com a opção de evoluir', () => {
    expect(smith(makeSim('knight', { seed: 1 }).world)).toBeDefined();
  });

  it('só evolui com a janela do ferreiro aberta', () => {
    const sim = makeSim('knight', { seed: 1 });
    const c = sim.world.player.character;
    const [slot, st] = Object.entries(c.equipment).find(([, s]) => s && evolveRecipe(D, s.itemId))! as ['mainHand', { itemId: string }];
    const r = evolveRecipe(D, st.itemId)!;
    for (const m of r.materials) addItem(D, c.depot, m.itemId, m.count);
    c.bankGold = r.gold;
    sim.evolveGear({ from: 'slot', slot });
    expect(c.equipment[slot]!.itemId).toBe(r.from);
    sim.world.ui.forge = { npcId: smith(sim.world).id };
    sim.evolveGear({ from: 'slot', slot });
    expect(c.equipment[slot]!.itemId).toBe(r.to);
  });

  it('o herói escolhe uma peça, guarda os materiais dela e evolui quando pode pagar', () => {
    const { w, h, c } = rich();
    asActor(w, h, () => {
      const plan = forgePlan(w, h)!;
      expect(plan).not.toBeNull();
      expect(forgeReady(w, h)).toBe(false);
      for (const m of plan.recipe.materials) {
        addItem(D, c.inventory, m.itemId, m.count);
        expect(forgeReserve(w, h, m.itemId)).toBe(m.count);
      }
      expect(forgeReady(w, h)).toBe(true);
      visitForge(w, h, smith(w));
      expect(c.equipment[plan.slot]!.itemId).toBe(plan.recipe.to);
      for (const m of plan.recipe.materials) expect(countItem(c.inventory, m.itemId)).toBe(0);
      expect(w.ui.forge).toBeNull();
    });
  });

  it('as poções vêm antes: sem ouro sobrando, o herói não evolui', () => {
    const { w, h, c } = rich();
    asActor(w, h, () => {
      const plan = forgePlan(w, h)!;
      for (const m of plan.recipe.materials) addItem(D, c.inventory, m.itemId, m.count);
      c.inventory = c.inventory.map((s) => (s?.itemId.startsWith('potion') ? null : s));
      c.bankGold = plan.recipe.gold;
      c.gold = 0;
      expect(forgeReady(w, h)).toBe(false);
    });
  });
});

describe('bestiário: abates por espécie', () => {
  it('conta quem você vence, e o save guarda só espécies que existem', () => {
    const sim = makeSim('knight', { seed: 3 });
    const w = sim.world;
    const alive = [...w.monsters.values()].filter((m) => m.alive);
    const id = alive[0]!.def.id;
    const [a, b] = alive.filter((m) => m.def.id === id);
    for (const m of [a!, b!]) damageMonster(w, m, 9999, 'physical', w.player.id);
    const c = w.player.character;
    expect(c.stats.kills?.[id]).toBe(2);
    c.stats.kills!.criatura_inexistente = 9;
    const back = parseSave(D, toSaveFile(c));
    expect(JSON.stringify(back)).toContain(`"kills":{"${id}":2}`);
  });
});
