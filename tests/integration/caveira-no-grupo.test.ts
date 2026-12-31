// Dentro do mesmo grupo não existe caveira: magia de área não fere nem marca o colega, e com o ataque entre membros
// ligado o dano vale, mas sem caveira amarela/branca, PZ lock ou morte injusta.
import { describe, expect, it } from 'vitest';
import { GAME_DATA } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import { castSpell } from '../../src/game/abilities/spells';
import { actorSource, damagePlayer } from '../../src/game/combat/combat';
import type { HeroEntity, PlayerEntity } from '../../src/game/entities/types';
import { refreshStats } from '../../src/game/progression/progression';
import { asActor } from '../../src/game/simulation/World';
import {
  acceptInvite,
  armPk,
  configureParty,
  invite,
  isPzLocked,
  leaveParty,
  registerAggression,
  skullOf,
  skullSeenBy,
} from '../../src/game/social/social';
import { isPz } from '../../src/game/world/GameMap';
import { makeSim } from '../helpers';

/** Humano (líder), um mago e um cavaleiro no mesmo grupo, lado a lado fora da cidade, com o PK do mundo ligado. */
function team(friendlyFire: boolean) {
  const sim = makeSim('knight', { seed: 5 });
  const w = sim.world;
  sim.setPvp(true);
  const spot = w.map.spawns.find((s) => !isPz(w.map, s.x, s.y))!;
  for (const m of w.monsters.values()) {
    m.alive = false;
    m.respawnAt = Infinity;
  }
  const add = (vocation: 'sorcerer' | 'knight', dx: number) => {
    const def = Object.values(GAME_DATA.heroes).find((x) => x.vocation === vocation)!;
    const c = createCharacter(GAME_DATA, { id: def.slotId, name: def.name, vocation, now: 0, position: w.map.playerStart });
    c.level = 60;
    c.skills.magic.level = 60;
    const h = sim.addHero(def, c) as HeroEntity;
    h.brain.nextThinkAt = Infinity;
    asActor(w, h, () => refreshStats(w));
    h.character.health = h.stats.maxHealth;
    h.character.mana = h.stats.maxMana;
    h.x = spot.x + dx;
    h.y = spot.y;
    h.invulnerableUntil = 0;
    invite(w, w.human.id, h.id);
    acceptInvite(w, h.id, w.human.id);
    return h;
  };
  const mage = add('sorcerer', 0);
  const knight = add('knight', 1);
  configureParty(w, w.human.id, { friendlyFire, sparMode: 'duel' });
  const skull = (a: PlayerEntity, kind: 'white' | 'red') =>
    w.social.skulls.set(a.id, { kind, until: w.now + 3_600_000 });
  const unjust = (a: PlayerEntity) => w.social.unjust.get(a.id)?.length ?? 0;
  const area = () => {
    armPk(w, mage.id); // modo PK ligado: a área pega todo mundo que puder
    return asActor(w, mage, () => castSpell(w, 'fire_nova'));
  };
  return { sim, w, mage, knight, skull, unjust, area };
}

const monster = { id: 'm-x', name: 'Goblin', kind: 'monster' } as never;

describe('caveiras dentro do grupo', () => {
  for (const kind of ['white', 'red'] as const)
    it(`magia de área ao lado do colega com caveira ${kind}: não fere e não marca ninguém`, () => {
      const { w, mage, knight, skull, area } = team(false);
      skull(knight, kind);
      expect(area()).toBe(true);
      expect(knight.character.health).toBe(knight.stats.maxHealth);
      expect(skullOf(w, mage.id)).toBeNull();
      expect(isPzLocked(w, mage.id)).toBe(false);
      expect(skullOf(w, knight.id)?.kind).toBe(kind);
    });

  it('os dois com caveira branca: a área não muda a caveira de nenhum', () => {
    const { w, mage, knight, skull, area } = team(false);
    skull(knight, 'white');
    skull(mage, 'white');
    expect(area()).toBe(true);
    expect(skullOf(w, mage.id)?.kind).toBe('white');
    expect(knight.character.health).toBe(knight.stats.maxHealth);
  });

  it('ataque entre membros ligado: a área fere o colega com caveira, sem caveira amarela nem PZ lock', () => {
    const { w, mage, knight, skull, area } = team(true);
    skull(knight, 'white');
    expect(area()).toBe(true);
    expect(knight.character.health).toBeLessThan(knight.stats.maxHealth);
    expect(skullOf(w, mage.id)).toBeNull();
    expect(isPzLocked(w, mage.id)).toBe(false);
  });

  it('matar o colega no duelo não é morte injusta', () => {
    const { w, mage, knight, unjust } = team(true);
    registerAggression(w, mage.id, knight.id);
    asActor(w, knight, () => damagePlayer(w, 999999, 'fire', actorSource(mage), true));
    expect(knight.dead).toBe(true);
    expect(unjust(mage)).toBe(0);
    expect(skullOf(w, mage.id)).toBeNull();
  });

  it('duelo em que uma criatura dá o golpe final: também não é morte injusta, nem vira vingança', () => {
    const { w, mage, knight, unjust } = team(true);
    registerAggression(w, mage.id, knight.id);
    asActor(w, knight, () => damagePlayer(w, 50, 'fire', actorSource(mage), true));
    asActor(w, knight, () => damagePlayer(w, 999999, 'physical', monster, true));
    expect(knight.dead).toBe(true);
    expect(unjust(mage)).toBe(0);
    expect(skullOf(w, mage.id)).toBeNull();
    expect(isPzLocked(w, mage.id)).toBe(false);
    expect(skullSeenBy(w, knight.id, mage.id)).toBeNull();
  });

  it('o grupo se desfaz logo depois do duelo: o dano do treino continua sem contar', () => {
    const { w, mage, knight, unjust } = team(true);
    asActor(w, knight, () => damagePlayer(w, 50, 'fire', actorSource(mage), true));
    leaveParty(w, knight.id);
    asActor(w, knight, () => damagePlayer(w, 999999, 'physical', monster, true));
    expect(knight.dead).toBe(true);
    expect(unjust(mage)).toBe(0);
  });

  it('a vingança antiga não pinta de amarelo quem hoje é do mesmo grupo; fora dele, volta a valer', () => {
    const { w, mage, knight } = team(false);
    w.social.revenge.set(`${knight.id}>${mage.id}`, w.now + 600_000);
    expect(skullSeenBy(w, knight.id, mage.id)).toBeNull();
    leaveParty(w, knight.id);
    expect(skullSeenBy(w, knight.id, mage.id)).toBe('yellow');
  });

  it('fora do grupo nada muda: matar quem não tem caveira segue injusto', () => {
    const { w, mage, knight, unjust } = team(false);
    leaveParty(w, knight.id);
    registerAggression(w, mage.id, knight.id);
    asActor(w, knight, () => damagePlayer(w, 999999, 'fire', actorSource(mage), true));
    expect(unjust(mage)).toBe(1);
  });
});
