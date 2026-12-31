// "Atacar meu alvo" contra um personagem: o time usava só o ataque básico (a ordem ocupava o turno e a rotina de luta
// nunca rodava) e a ordem era recusada quando o inimigo estava só marcado, sem você já estar atacando ele.
import { describe, expect, it } from 'vitest';
import { GAME_DATA as D } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import { chebyshev } from '../../src/domain/value-objects/position';
import type { HeroEntity } from '../../src/game/entities/types';
import { canEnter, placeOccupant, removeOccupant } from '../../src/game/movement/movement';
import { acceptInvite, configureParty, invite } from '../../src/game/social/social';
import type { World } from '../../src/game/simulation/World';
import { isPz } from '../../src/game/world/GameMap';
import { advance, makeSim } from '../helpers';

function field(w: World, minX = 30): { x: number; y: number } {
  for (const m of w.monsters.values()) {
    m.alive = false;
    m.respawnAt = Infinity;
  }
  const s = w.map.playerStart;
  const free = (x: number, y: number) =>
    canEnter(w, x, y, false, 'x') && !isPz(w.map, x, y) && !w.map.city[y * w.map.width + x];
  for (let r = minX; r < 100; r++)
    for (let dy = -r; dy <= r; dy += 3) {
      let ok = true;
      for (let k = -4; k <= 8 && ok; k++) for (let j = -3; j <= 3 && ok; j++) ok = free(s.x + r + k, s.y + dy + j);
      if (ok) return { x: s.x + r, y: s.y + dy };
    }
  throw new Error('sem campo');
}

function put(w: World, a: { id: string; x: number; y: number }, x: number, y: number) {
  removeOccupant(w, a as never);
  a.x = x;
  a.y = y;
  placeOccupant(w, a as never);
}

/** Você de líder, três vocações no grupo e um inimigo parado (só apanha) a 4 tiles. */
function scene() {
  const sim = makeSim('knight', { seed: 3 });
  const w = sim.world;
  const at = field(w);
  sim.setPvp(true);
  const add = (id: string) => {
    const def = D.heroes[id]!;
    const c = createCharacter(D, { id: def.slotId, name: def.name, vocation: def.vocation, now: 0, position: w.map.playerStart });
    c.level = 30;
    c.inventory[0] = { itemId: 'potion_health', count: 60 };
    c.inventory[1] = { itemId: 'potion_mana', count: 60 };
    const h = sim.addHero(def, c) as HeroEntity;
    h.character.health = h.stats.maxHealth;
    h.character.mana = h.stats.maxMana;
    return h;
  };
  const team = ['boladex', 'maguim', 'distanciado'].map(add);
  const foe = add('mano_cura');
  foe.brain.nextThinkAt = Infinity;
  foe.character.health = foe.stats.maxHealth = 1e6;
  for (const h of team) {
    invite(w, w.human.id, h.id);
    acceptInvite(w, h.id, w.human.id);
  }
  configureParty(w, w.human.id, { formation: 'follow' });
  sim.teleportPlayer(at.x, at.y);
  team.forEach((h, i) => put(w, h, at.x - 1, at.y - 1 + i));
  put(w, foe, at.x + 4, at.y);
  const casts: Record<string, number> = {};
  const hits: Record<string, number> = {};
  const said: string[] = [];
  w.events.on('spellCast', (e) => {
    if (D.spells[e.spellId]?.effect === 'damage') casts[e.casterId] = (casts[e.casterId] ?? 0) + 1;
  });
  w.events.on('damage', (e) => {
    if (e.targetId === foe.id && e.sourceId) hits[e.sourceId] = (hits[e.sourceId] ?? 0) + e.amount;
  });
  w.events.on('message', (e) => said.push(e.text));
  return { sim, w, at, team, foe, casts, hits, said };
}

describe('ordem de atacar um personagem', () => {
  it('todas as vocações lutam com magias, não só com o ataque básico', () => {
    const { sim, team, foe, casts } = scene();
    sim.setTarget(foe.id);
    expect(sim.partyOrder('attack')).toBe(true);
    advance(sim, 10000, 50);
    for (const h of team) expect(casts[h.id] ?? 0, h.character.name).toBeGreaterThanOrEqual(3);
  });

  it('vale para o inimigo só marcado, e você continua sem atacar', () => {
    const { sim, w, team, foe, hits, said } = scene();
    w.ui.selectedActor = foe.id;
    expect(sim.partyOrder('attack')).toBe(true);
    expect(said.some((t) => t.includes(`atacando ${foe.character.name}`))).toBe(true);
    advance(sim, 8000, 50);
    for (const h of team) expect(hits[h.id] ?? 0, h.character.name).toBeGreaterThan(0);
    expect(w.human.targetId).toBeNull();
    expect(hits[w.human.id]).toBeUndefined();
  });

  it('quem está longe caminha até o alvo e luta', () => {
    const { sim, w, at, team, foe, hits } = scene();
    const h = team[2]!;
    // o tile livre mais longe que ainda tem caminho, além do alcance da perseguição da luta
    let spot = null;
    for (let d = 24; d >= 16 && !spot; d--)
      for (let dy = -8; dy <= 8 && !spot; dy++)
        if (canEnter(w, foe.x - d, at.y + dy, false, h.id)) spot = { x: foe.x - d, y: at.y + dy };
    put(w, h, spot!.x, spot!.y);
    expect(chebyshev(h, foe)).toBeGreaterThan(14);
    sim.setTarget(foe.id);
    sim.partyOrder('attack');
    advance(sim, 15000, 50);
    expect(hits[h.id] ?? 0).toBeGreaterThan(0);
  });

  it('quem está na área protegida sai dela para cumprir a ordem', () => {
    const { sim, w, team, foe } = scene();
    const h = team[0]!;
    const s = w.map.playerStart;
    put(w, h, s.x, s.y);
    expect(isPz(w.map, h.x, h.y)).toBe(true);
    const before = chebyshev(h, foe);
    sim.setTarget(foe.id);
    sim.partyOrder('attack');
    advance(sim, 6000, 50);
    expect(h.brain.order?.kind).toBe('attack');
    expect(chebyshev(h, foe)).toBeLessThan(before - 5);
  });

  it('não aceita como alvo alguém do próprio grupo', () => {
    const { sim, w, team, said } = scene();
    w.ui.selectedActor = team[0]!.id;
    expect(sim.partyOrder('attack')).toBe(false);
    expect(said.at(-1)).toContain('é do seu grupo');
  });

  for (const how of ['ordem', 'seguindo o seu alvo'] as const)
    it(`no seu time, ataca mesmo com mais de 4 mortes injustas (${how})`, () => {
      const { sim, w, team, foe, casts, hits } = scene();
      for (const h of team) w.social.unjust.set(h.id, Array.from({ length: 6 }, () => w.now));
      if (how === 'ordem') {
        w.ui.selectedActor = foe.id;
        expect(sim.partyOrder('attack')).toBe(true);
      } else sim.setTarget(foe.id);
      advance(sim, 10000, 50);
      for (const h of team) {
        expect(hits[h.id] ?? 0, h.character.name).toBeGreaterThan(0);
        expect(casts[h.id] ?? 0, h.character.name).toBeGreaterThanOrEqual(3);
      }
    });

  it('sem poção e quase morto, foge em vez de cumprir a ordem', () => {
    const { sim, team, foe } = scene();
    const h = team[0]!;
    sim.setTarget(foe.id);
    sim.partyOrder('attack');
    h.character.inventory = h.character.inventory.map(() => null);
    h.character.health = Math.round(h.stats.maxHealth * 0.2);
    h.brain.nextThinkAt = 0;
    const before = chebyshev(h, foe);
    advance(sim, 3000, 50);
    expect(h.brain.mode).toBe('retreat');
    expect(chebyshev(h, foe)).toBeGreaterThan(before);
  });
});
