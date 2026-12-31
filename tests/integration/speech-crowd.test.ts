// Entering the world with every hero around: they take turns to talk and do not echo each other.
import { describe, expect, it } from 'vitest';
import { GAME_DATA } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import { chebyshev } from '../../src/domain/value-objects/position';
import type { HeroEntity } from '../../src/game/entities/types';
import { heroSay } from '../../src/game/ai/hero/voice';
import { advance, makeSim } from '../helpers';

const D = GAME_DATA;
const CHATTER = new Set(['greetPlayer', 'comment', 'followLeader', 'idle']);

function crowd() {
  const sim = makeSim('knight', { seed: 7 });
  const w = sim.world;
  const heroes = Object.values(D.heroes).map((def) => {
    const c = createCharacter(D, { id: def.slotId, name: def.name, vocation: def.vocation, now: 0, position: w.map.playerStart });
    return sim.addHero(def, c) as HeroEntity;
  });
  const said: { at: number; x: number; y: number; key: string; text: string }[] = [];
  w.events.on('speech', (e) => said.push({ at: w.now, ...e.position, key: e.key ?? '', text: e.text }));
  return { sim, w, heroes, said };
}

describe('speech in a crowd', () => {
  it('at most two unprompted lines every 4 s within earshot, right after entering', () => {
    const { sim, w, said } = crowd();
    advance(sim, 15_000);
    const near = said.filter((s) => CHATTER.has(s.key) && chebyshev(s, w.human) <= 4);
    for (const s of near) expect(near.filter((o) => o.at >= s.at && o.at < s.at + 4000).length).toBeLessThanOrEqual(2);
  });

  it('the same line is not repeated nearby; an answer to the player always comes out', () => {
    const { w, heroes, said } = crowd();
    const player = w.human.character.name;
    for (const h of heroes) {
      w.now += 5000 / heroes.length;
      heroSay(w, h, 'followLeader', { player });
    }
    expect(said.length).toBeGreaterThan(0);
    expect(said.length).toBeLessThanOrEqual(2);
    const before = said.length;
    for (const h of heroes.slice(0, 6)) {
      h.brain.lastSpokeAt = -Infinity;
      expect(heroSay(w, h, 'inviteDecline', { player })).toBe(true);
    }
    expect(said.length).toBe(before + 6);
  });
});
