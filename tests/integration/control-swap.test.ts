// Assumir o controle de outro personagem: só os papéis trocam (quem é da pessoa, quem é da IA).
import { describe, expect, it } from 'vitest';
import { customHeroDef } from '../../src/data/heroes';
import type { HeroDef } from '../../src/domain/entities/definitions';
import type { VocationId } from '../../src/domain/value-objects/ids';
import type { GameSimulation } from '../../src/game/simulation/GameSimulation';
import { acceptInvite, invite, partyOf } from '../../src/game/social/social';
import { advance, makeCharacter, makeSim, T } from '../helpers';

const HERO = 'hero:other';

function withHero(vocation: VocationId = 'sorcerer', seed = 42) {
  const sim = makeSim('knight', { seed });
  const c = makeCharacter(vocation, 'Outro');
  c.id = 'c-other';
  c.level = 8;
  sim.addHero({ ...customHeroDef(c), id: 'other' }, c);
  return sim;
}
const defOfHuman = (sim: GameSimulation): HeroDef => customHeroDef(sim.world.human.character);

describe('control swap', () => {
  it('swaps the roles and keeps ids, positions and characters', () => {
    const sim = withHero();
    const w = sim.world;
    const me = w.human;
    const other = w.heroes.get(HERO)!;
    const mainBus = w.events;
    const at = { x: other.x, y: other.y };

    expect(sim.controlHero(HERO, defOfHuman(sim))).toBe(true);

    expect(w.human).toBe(other);
    expect(w.player).toBe(other);
    expect(w.ui).toBe(other.scope.ui);
    expect(w.events).toBe(mainBus);
    expect(other.scope.events).toBe(mainBus);
    expect('brain' in other || 'hero' in other).toBe(false);
    expect([...w.heroes.keys()]).toEqual(['player']);
    expect(w.heroes.get('player')).toBe(me);
    expect(w.heroes.get('player')!.scope.events).not.toBe(mainBus);
    expect({ x: other.x, y: other.y }).toEqual(at);
    expect(sim.snapshotCharacter().id).toBe('c-other');
  });

  it('the previous character keeps playing by itself and the new one only obeys', () => {
    const sim = withHero();
    const w = sim.world;
    sim.controlHero(HERO, defOfHuman(sim));
    const mine = { x: w.human.x, y: w.human.y };
    const former = w.heroes.get('player')!;
    const seen = new Set<string>();
    for (let i = 0; i < 90; i++) {
      advance(sim, 1000, 50);
      seen.add(`${former.x},${former.y}`);
    }
    expect(seen.size).toBeGreaterThan(5);
    expect({ x: w.human.x, y: w.human.y }).toEqual(mine);
    sim.setMoveVector(1, 0);
    advance(sim, 1200, 50);
    expect(w.human.x).toBeGreaterThan(mine.x);
  }, 60000);

  it('comes back to the first character without duplicates and with what the AI remembered', () => {
    const sim = withHero();
    const w = sim.world;
    const me = w.human;
    w.heroes.get(HERO)!.brain.affinity['someone'] = -0.7;
    const def = w.heroes.get(HERO)!.hero;
    sim.controlHero(HERO, defOfHuman(sim));
    expect(sim.controlHero('player', def)).toBe(true);
    expect(w.human).toBe(me);
    expect([...w.heroes.keys()]).toEqual([HERO]);
    expect(w.heroes.get(HERO)!.brain.affinity['someone']).toBe(-0.7);
    advance(sim, 5000, 50);
    expect(new Set([w.human.id, ...w.heroes.keys()]).size).toBe(2);
  });

  it('messages reach the interface only from who is being controlled', () => {
    const sim = withHero();
    const w = sim.world;
    sim.controlHero(HERO, defOfHuman(sim));
    const texts: string[] = [];
    w.events.on('message', (m) => texts.push(m.text));
    w.heroes.get('player')!.scope.events.emit('message', { text: 'from the AI', kind: 'info' });
    w.human.scope.events.emit('message', { text: 'mine', kind: 'info' });
    expect(texts).toEqual(['mine']);
  });

  it('keeps the party and turns it into the party of whoever is controlled', () => {
    const sim = withHero();
    const w = sim.world;
    expect(invite(w, 'player', HERO)).toBeNull();
    expect(acceptInvite(w, HERO, 'player')).toBeNull();
    const party = partyOf(w, HERO);
    sim.controlHero(HERO, defOfHuman(sim));
    expect(w.social.party).toBe(party);
    expect(party!.members).toEqual(['player', HERO]);
    advance(sim, 3000, 50);
    expect(partyOf(w, 'player')).toBe(party);
  });

  it('a party left behind becomes a party of the AI', () => {
    const sim = withHero();
    const w = sim.world;
    const c = makeCharacter('druid', 'Terceiro');
    c.id = 'c-third';
    sim.addHero({ ...customHeroDef(c), id: 'third' }, c);
    invite(w, 'player', 'hero:third');
    acceptInvite(w, 'hero:third', 'player');
    const party = w.social.party;
    sim.controlHero(HERO, defOfHuman(sim));
    expect(w.social.party).toBeNull();
    expect(w.social.heroParties).toEqual([party]);
  });

  it('keeps the world mode, the monsters that were chasing and the fight of the new character', () => {
    const sim = withHero();
    const w = sim.world;
    sim.setPvp(true, true);
    const m = [...w.monsters.values()][0]!;
    m.targetId = HERO;
    w.heroes.get(HERO)!.targetId = m.id;
    w.human.targetId = HERO; // (briga entre personagens: não continua sozinha)
    sim.controlHero(HERO, defOfHuman(sim));
    expect(w.social.pvp).toBe(true);
    expect(w.human.character.flags.pvp).toBe(true);
    expect(m.targetId).toBe(HERO);
    expect(w.human.targetId).toBe(m.id);
    expect(w.heroes.get('player')!.targetId).toBeNull();
  });

  it('refuses who is dead or not in the world and changes nothing', () => {
    const sim = withHero();
    const w = sim.world;
    const me = w.human;
    expect(sim.controlHero('hero:nobody', defOfHuman(sim))).toBe(false);
    w.heroes.get(HERO)!.dead = true;
    expect(sim.controlHero(HERO, defOfHuman(sim))).toBe(false);
    expect(w.human).toBe(me);
    expect(w.heroes.has(HERO)).toBe(true);
  });

  it('a dead character left behind respawns by itself', () => {
    const sim = withHero();
    const w = sim.world;
    const me = w.human;
    me.dead = true;
    me.character.health = 0;
    expect(sim.controlHero(HERO, defOfHuman(sim))).toBe(true);
    advance(sim, 9000, 50);
    expect(me.dead).toBe(false);
    expect(me.character.health).toBeGreaterThan(0);
  });

  it('an AI character chases even if the person had left it on "attack standing still"', () => {
    const sim = withHero();
    const w = sim.world;
    const me = w.human;
    sim.setStandAttack(true);
    sim.teleportPlayer(...T(80, 22));
    sim.controlHero(HERO, defOfHuman(sim));
    const xp = me.character.experience;
    advance(sim, 240000, 50);
    expect(me.character.experience).toBeGreaterThan(xp);
  }, 60000);
});
