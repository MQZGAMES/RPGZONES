// Troca de itens entre personagens: ver e enviar para qualquer um, pegar só de quem está no grupo.
import { beforeEach, describe, expect, it } from 'vitest';
import { GAME_DATA } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import { addItem, countItem } from '../../src/domain/rules/inventory';
import type { TradeLine } from '../../src/domain/rules/trade';
import type { HeroEntity } from '../../src/game/entities/types';
import { teleport } from '../../src/game/movement/movement';
import type { GameSimulation } from '../../src/game/simulation/GameSimulation';
import { acceptInvite, invite } from '../../src/game/social/social';
import { buildSnapshot } from '../../src/integration/game-ui-bridge/snapshot';
import { advance, makeSim } from '../helpers';

let sim: GameSimulation;
let h: HeroEntity;
const me = () => sim.world.human;
const bagOf = (who: 'me' | 'hero') => (who === 'me' ? me() : h).character.inventory;
const line = (who: 'me' | 'hero', itemId: string, count = 1): TradeLine => ({
  index: bagOf(who).findIndex((s) => s?.itemId === itemId),
  itemId,
  count,
});
const party = () => {
  expect(invite(sim.world, me().id, h.id)).toBeNull();
  expect(acceptInvite(sim.world, h.id)).toBeNull();
};
const view = () => buildSnapshot(sim, 1).trade;

beforeEach(() => {
  sim = makeSim('knight', { seed: 5 });
  const hero = GAME_DATA.heroes.boladex!;
  h = sim.addHero(
    hero,
    createCharacter(GAME_DATA, { id: hero.slotId, name: hero.name, vocation: hero.vocation, now: 0, position: sim.world.map.playerStart }),
  );
  h.brain.nextThinkAt = Infinity;
  for (const a of [me(), h]) {
    a.character.inventory.fill(null);
    a.character.level = 40;
  }
  addItem(GAME_DATA, bagOf('me'), 'potion_health', 10);
  addItem(GAME_DATA, bagOf('hero'), 'slime_gel', 8);
});

describe('troca de itens entre personagens', () => {
  it('fora do grupo: vê a mochila dele e envia, mas não pega nada', () => {
    expect(sim.openTrade(h.id)).toBe(true);
    expect(view()).toMatchObject({ name: 'Boladex', inParty: false, near: true });
    expect(view()!.theirs[0]).toMatchObject({ itemId: 'slime_gel', count: 8 });
    expect(sim.trade([], [line('hero', 'slime_gel')])).toBe(false);
    // nem misturado com um presente: nada muda
    expect(sim.trade([line('me', 'potion_health', 3)], [line('hero', 'slime_gel')])).toBe(false);
    expect(countItem(bagOf('me'), 'potion_health')).toBe(10);
    expect(sim.trade([line('me', 'potion_health', 3)], [])).toBe(true);
    expect(countItem(bagOf('me'), 'potion_health')).toBe(7);
    expect(countItem(bagOf('hero'), 'potion_health')).toBe(3);
  });

  it('no grupo: troca dos dois lados e os dois personagens são salvos', () => {
    party();
    sim.openTrade(h.id);
    expect(view()!.inParty).toBe(true);
    const saved: string[] = [];
    sim.events.on('saveRequested', () => saved.push('eu'));
    sim.events.on('heroSaveRequested', (e) => saved.push(e.heroId));
    expect(sim.trade([line('me', 'potion_health', 2)], [line('hero', 'slime_gel', 5)])).toBe(true);
    expect(countItem(bagOf('me'), 'slime_gel')).toBe(5);
    expect(countItem(bagOf('hero'), 'slime_gel')).toBe(3);
    expect(saved).toEqual(expect.arrayContaining(['eu', 'boladex']));
  });

  it('o herói veste na hora o que ganhou de melhor, agradece e gosta mais de você', () => {
    addItem(GAME_DATA, bagOf('me'), 'sword_steel', 1);
    const said: string[] = [];
    sim.events.on('speech', (e) => e.entityId === h.id && said.push(e.key ?? ''));
    sim.openTrade(h.id);
    expect(view()!.mine.find((i) => i?.itemId === 'sword_steel')!.better).toBe(true);
    const before = h.brain.affinity[me().id] ?? 0.15;
    expect(sim.trade([line('me', 'sword_steel')], [])).toBe(true);
    expect(h.character.equipment.mainHand?.itemId).toBe('sword_steel');
    expect(said).toContain('tradeThanks');
    expect(h.brain.affinity[me().id]).toBeGreaterThan(before);
  });

  it('longe demais não troca; mais longe ainda, ou se ele morre, a janela fecha', () => {
    sim.openTrade(h.id);
    teleport(sim.world, h, me().x, me().y + 10);
    expect(view()!.near).toBe(false);
    expect(sim.trade([line('me', 'potion_health')], [])).toBe(false);
    teleport(sim.world, h, me().x, me().y + 30);
    advance(sim, 50);
    expect(view()).toBeNull();
    expect(sim.openTrade(h.id)).toBe(false);
    teleport(sim.world, h, me().x, me().y + 1);
    expect(sim.openTrade(h.id)).toBe(true);
    h.dead = true;
    advance(sim, 50);
    expect(view()).toBeNull();
  });

  it('com a janela aberta o herói espera parado; ao fechar, volta à vida dele', () => {
    h.brain.nextThinkAt = 0;
    sim.openTrade(h.id);
    advance(sim, 600);
    const at = { x: h.x, y: h.y };
    advance(sim, 8000);
    expect({ x: h.x, y: h.y }).toEqual(at);
    expect(h.brain.rule).toBe('trading');
    sim.closeTrade();
    advance(sim, 1000);
    expect(h.brain.rule).not.toBe('trading');
  });

  it('não espera para sempre: depois de 1 minuto segue a vida', () => {
    h.brain.nextThinkAt = 0;
    sim.openTrade(h.id);
    sim.world.now += 61_000;
    advance(sim, 1000);
    expect(h.brain.rule).not.toBe('trading');
  });
});
