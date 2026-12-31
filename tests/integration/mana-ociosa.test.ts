// Mana que sobra: Sorcerer e Druid viram poção para a próxima caça, sem ter de beber depois para repor; Cavaleiro e Paladino guardam.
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

/** Em descanso com o grupo, fora da PZ e sem criatura viva por perto. */
function resting(voc: VocationId) {
  const s = setup(voc);
  const m = [...s.w.monsters.values()].find((x) => !isPz(s.w.map, x.x, x.y) && !s.w.map.city[x.y * s.w.map.width + x.x])!;
  s.h.x = m.x;
  s.h.y = m.y;
  for (const x of s.w.monsters.values()) x.alive = false;
  s.h.brain.mode = 'follow';
  s.h.lastAttackAt = -Infinity;
  s.h.targetId = null;
  return s;
}

describe('mana que sobra', () => {
  for (const [voc, kind] of [
    ['sorcerer', 'mana'],
    ['druid', 'heal'],
  ] as const) {
    it(`${voc} descansando com o grupo cria sem esperar a mana encher, e guarda 60%`, () => {
      const { h, conjure, potions } = resting(voc);
      h.character.mana = 2700; // 90%: a regra antiga ficava parada até encher
      const before = potions(kind);
      conjure();
      expect(potions(kind)).toBe(before + 1);
      expect(h.character.mana).toBeGreaterThanOrEqual(h.stats.maxMana * 0.6);
      h.character.mana = h.stats.maxMana * 0.6;
      h.cooldowns = {};
      conjure();
      expect(potions(kind)).toBe(before + 1);
    });

    it(`${voc} que bebeu poção de mana há pouco não cria nada, nem com a mana cheia`, () => {
      const { w, h, conjure, potions } = resting(voc);
      h.brain.manaLog.push({ at: w.now - 60000 } as (typeof h.brain.manaLog)[number]);
      const before = potions(kind);
      conjure();
      expect(potions(kind)).toBe(before);
      h.brain.manaLog[h.brain.manaLog.length - 1]!.at = w.now - 121000;
      conjure();
      expect(potions(kind)).toBe(before + 1);
    });

    it(`${voc} saindo da vila para caçar guarda a mana cheia, mesmo com poucas poções`, () => {
      const { w, h, conjure, potions } = setup(voc);
      expect(!!w.map.city[h.y * w.map.width + h.x]).toBe(true);
      h.character.gold = 100000;
      h.character.inventory[0] = { itemId: 'potion_health_supreme', count: 5 };
      h.character.inventory[1] = { itemId: 'potion_mana_supreme', count: 5 };
      for (const mode of ['decide', 'town', 'hunt'] as const) {
        h.brain.mode = mode;
        h.brain.huntStartedAt = w.now;
        conjure();
      }
      expect(potions(kind)).toBe(5);
      expect(h.character.mana).toBe(3000);
    });

    it(`${voc} caçando só cria com a mana cheia e a caça já andando sem poção de mana`, () => {
      const { w, h, conjure, potions } = resting(voc);
      h.brain.mode = 'hunt';
      h.brain.huntStartedAt = w.now - 60000;
      const before = potions(kind);
      conjure();
      expect(potions(kind)).toBe(before); // caça recém-começada
      h.brain.huntStartedAt = w.now - 121000;
      h.character.mana = 2700;
      conjure();
      expect(potions(kind)).toBe(before); // mana ainda não encheu
      h.character.mana = 3000;
      conjure();
      expect(potions(kind)).toBe(before + 1);
      expect(h.character.mana).toBeGreaterThanOrEqual(h.stats.maxMana * 0.7);
    });
  }

  it('com criatura por perto, guarda a mana para a luta', () => {
    const { w, h, conjure, potions } = resting('sorcerer');
    const m = [...w.monsters.values()][0]!;
    m.alive = true;
    m.x = h.x + 3;
    m.y = h.y;
    conjure();
    expect(potions('mana')).toBe(90);
  });

  it('druid sem poção de vida e sem dinheiro cria mesmo no meio da caça', () => {
    const { w, h, conjure, potions } = setup('druid');
    h.character.inventory[0] = null;
    h.character.gold = 0;
    h.brain.mode = 'hunt';
    h.brain.huntStartedAt = w.now;
    conjure();
    expect(potions('heal')).toBe(1);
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
