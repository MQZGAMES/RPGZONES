// Mana cheia no tempo ocioso: Sorcerer e Druid viram poção; Cavaleiro e Paladino guardam.
import { describe, expect, it } from 'vitest';
import { GAME_DATA as D } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import { potionsByKind, type PotionKind } from '../../src/domain/rules/potions';
import type { VocationId } from '../../src/domain/value-objects/ids';
import type { HeroEntity } from '../../src/game/entities/types';
import { heroHelpers } from '../../src/game/ai/heroBrain';
import { acceptInvite, configureParty, invite } from '../../src/game/social/social';
import { asActor } from '../../src/game/simulation/World';
import { isPz } from '../../src/game/world/GameMap';
import { advance, makeSim } from '../helpers';

function setup(vocation: VocationId, level = 40) {
  const sim = makeSim('knight', { seed: 9 });
  const w = sim.world;
  const def = Object.values(D.heroes).find((h) => h.vocation === vocation)!;
  const c = createCharacter(D, { id: def.slotId, name: def.name, vocation, now: 0, position: w.map.playerStart });
  c.level = level;
  const h = sim.addHero(def, c) as HeroEntity;
  h.brain.nextThinkAt = Infinity;
  sim.update(16);
  // estoque muito acima da meta: não falta poção nenhuma
  h.character.inventory = h.character.inventory.map(() => null);
  h.character.inventory[0] = { itemId: 'potion_health_supreme', count: 90 };
  h.character.inventory[1] = { itemId: 'potion_mana_supreme', count: 90 };
  h.stats.maxMana = 3000;
  h.character.mana = 3000;
  h.character.health = h.stats.maxHealth;
  const conjure = () => asActor(w, h, () => heroHelpers.conjurePotions(w, h));
  const potions = (kind: PotionKind) => {
    const ids = new Set(potionsByKind(D, kind).map((p) => p.id));
    return h.character.inventory.reduce((s, st) => s + (st && ids.has(st.itemId) ? st.count : 0), 0);
  };
  return { sim, w, h, conjure, potions };
}

describe('mana cheia sem nada para fazer', () => {
  for (const [voc, kind] of [
    ['sorcerer', 'mana'],
    ['druid', 'heal'],
  ] as const)
    it(`${voc} na vila cria poção mesmo com o estoque em dia`, () => {
      const { w, h, conjure, potions } = setup(voc);
      expect(!!w.map.city[h.y * w.map.width + h.x]).toBe(true);
      const before = potions(kind);
      conjure();
      expect(potions(kind)).toBe(before + 1);
      expect(h.character.mana).toBeGreaterThanOrEqual(h.stats.maxMana * 0.5);
    });

  it('com a mana pela metade e o estoque em dia, guarda a mana', () => {
    const { h, conjure, potions } = setup('sorcerer');
    h.character.mana = 2000;
    conjure();
    expect(potions('mana')).toBe(90);
    expect(h.character.mana).toBe(2000);
  });

  it('com criatura por perto fora da vila, guarda a mana para a luta; sem nenhuma, cria', () => {
    const { w, h, conjure, potions } = setup('sorcerer');
    const m = [...w.monsters.values()].find((x) => x.alive && !isPz(w.map, x.x, x.y))!;
    h.x = m.x + 3;
    h.y = m.y;
    conjure();
    expect(potions('mana')).toBe(90);
    for (const x of w.monsters.values()) x.alive = false;
    conjure();
    expect(potions('mana')).toBe(91);
    expect(h.character.mana).toBeGreaterThanOrEqual(h.stats.maxMana * 0.7);
  });

  for (const voc of ['knight', 'paladin'] as const)
    it(`${voc} parado ao lado do líder não gasta mana`, () => {
      const { sim, w, h } = setup(voc);
      for (const x of w.monsters.values()) {
        x.alive = false;
        x.respawnAt = Infinity;
      }
      invite(w, w.human.id, h.id);
      acceptInvite(w, h.id, w.human.id);
      configureParty(w, w.human.id, { formation: 'follow' });
      h.brain.nextThinkAt = 0;
      expect(h.character.health).toBe(h.stats.maxHealth);
      advance(sim, 6000); // chega ao lado do líder
      const casts: string[] = [];
      sim.events.on('spellCast', (e) => e.casterId === h.id && casts.push(e.spellId));
      advance(sim, 75000); // mais que a duração da Corrida (60 s)
      expect(casts).toEqual([]);
    });
});
