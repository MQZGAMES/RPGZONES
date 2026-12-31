import { describe, expect, it } from 'vitest';
import { GAME_DATA } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import { addItem, countItem } from '../../src/domain/rules/inventory';
import { canEvolve, evolve, evolveRecipe, sacrificeOptions } from '../../src/domain/rules/evolve';
import { bestiary, dropSources, elementTable } from '../../src/domain/rules/bestiary';
import { damageLook, fanSlot, HURT_COLOR } from '../../src/game/rendering/damageStyle';
import { ELEMENT_COLOR } from '../../src/domain/value-objects/element';

const D = GAME_DATA;
const hero = () => createCharacter(D, { id: 't', name: 'Teste', vocation: 'knight', position: { x: 0, y: 0 }, now: 0 } as never);
const gear = Object.values(D.items).filter((i) => i.slot && i.quality && i.quality !== 'epic');
const sword = Object.values(D.items).find((i) => i.slot === 'mainHand' && i.quality === 'normal' && (i.minLevel ?? 1) >= 20 && D.items[`${i.id}_rare`])!;

describe('forja: receitas', () => {
  it('toda peça Normal ou Rara com versão melhor tem receita, com materiais que alguma criatura comum larga', () => {
    expect(gear.length).toBeGreaterThan(300);
    for (const g of gear) {
      if (!D.items[`${g.baseId ?? g.id}_${g.quality === 'normal' ? 'rare' : 'epic'}`]) continue;
      const r = evolveRecipe(D, g.id);
      expect(r, g.id).not.toBeNull();
      expect(r!.gold).toBeGreaterThan(0);
      expect(r!.materials.length, g.id).toBe(g.quality === 'normal' ? 2 : 3);
      for (const m of r!.materials) {
        expect(m.count).toBeGreaterThan(0);
        expect(dropSources(D, m.itemId).some((s) => !s.elite), `${g.id}: ${m.itemId}`).toBe(true);
      }
    }
  });
  it('evoluir para vender na loja nunca dá lucro', () => {
    const shopPays = (id: string) => Math.max(0, ...Object.values(D.shops).flatMap((s) => s.buys.filter((b) => b.itemId === id).map((b) => b.price)));
    for (const g of gear) {
      const r = evolveRecipe(D, g.id);
      if (!r) continue;
      const cost = r.gold + r.materials.reduce((s, m) => s + m.count * shopPays(m.itemId), 0);
      // na Épica ainda entra uma peça Rara, que também vale ouro
      expect(shopPays(r.to) - shopPays(g.id), g.id).toBeLessThanOrEqual(cost);
    }
  });
  it('a Épica pede uma peça Rara de nível próximo; peça Épica e item comum não evoluem', () => {
    expect(evolveRecipe(D, sword.id)!.sacrificeLevel).toBeNull();
    expect(evolveRecipe(D, `${sword.id}_rare`)!.sacrificeLevel).toBeGreaterThan(1);
    expect(evolveRecipe(D, `${sword.id}_epic`)).toBeNull();
    expect(evolveRecipe(D, 'potion_health')).toBeNull();
  });
});

describe('forja: evoluir', () => {
  const ready = (itemId: string) => {
    const c = hero();
    c.level = 100;
    c.inventory.fill(null);
    c.equipment.mainHand = { itemId, count: 1, locked: true };
    const r = evolveRecipe(D, itemId)!;
    // metade dos materiais na mochila, metade no banco
    for (const m of r.materials) {
      addItem(D, c.inventory, m.itemId, Math.floor(m.count / 2));
      addItem(D, c.depot, m.itemId, Math.ceil(m.count / 2));
    }
    c.gold = 10;
    c.bankGold = r.gold;
    return { c, r };
  };
  const slot = { from: 'slot', slot: 'mainHand' } as const;

  it('Normal vira Rara no lugar: continua equipada e travada, usa mochila e banco, e cobra o ouro certo', () => {
    const { c, r } = ready(sword.id);
    expect(canEvolve(D, c, slot)).toBeNull();
    const res = evolve(D, c, slot);
    expect(res.ok).toBe(true);
    expect(c.equipment.mainHand).toEqual({ itemId: `${sword.id}_rare`, count: 1, locked: true });
    for (const m of r.materials) expect(countItem(c.inventory, m.itemId) + countItem(c.depot, m.itemId)).toBe(0);
    expect(c.gold + c.bankGold).toBe(10);
  });
  it('sem o necessário nada muda', () => {
    for (const [reason, spoil] of [
      ['gold', (c: ReturnType<typeof hero>) => ((c.gold = 0), (c.bankGold = 0))],
      ['materials', (c: ReturnType<typeof hero>) => c.depot.fill(null)],
    ] as const) {
      const { c } = ready(sword.id);
      spoil(c);
      const before = structuredClone(c);
      expect(evolve(D, c, slot)).toEqual({ ok: false, reason });
      expect(c).toEqual(before);
    }
  });
  it('Rara vira Épica consumindo outra Rara; equipadas, travadas e de nível baixo não servem', () => {
    const { c } = ready(`${sword.id}_rare`);
    expect(canEvolve(D, c, slot)).toBe('sacrifice');
    const low = gear.find((g) => g.quality === 'rare' && (g.itemLevel ?? g.minLevel ?? 1) === 1)!;
    addItem(D, c.inventory, low.id, 1);
    const at = c.inventory.findIndex((s) => !s);
    c.inventory[at] = { itemId: `${sword.id}_rare`, count: 1, locked: true };
    expect(sacrificeOptions(D, c, evolveRecipe(D, `${sword.id}_rare`)!, slot)).toEqual([]);
    c.inventory[at] = { itemId: `${sword.id}_rare`, count: 1 };
    const res = evolve(D, c, slot, { from: 'bag', index: at });
    expect(res.ok && res.sacrificed).toBe(`${sword.id}_rare`);
    expect(c.inventory[at]).toBeNull();
    expect(c.equipment.mainHand!.itemId).toBe(`${sword.id}_epic`);
  });
});

describe('bestiário', () => {
  it('lista todas as criaturas por nível, com a fraqueza mais forte na frente', () => {
    const list = bestiary(D);
    expect(list.length).toBe(Object.keys(D.monsters).length);
    expect(list.every((m, i) => !i || (list[i - 1]!.level ?? 1) <= (m.level ?? 1))).toBe(true);
    expect(elementTable(D.monsters.skeleton!)[0]).toEqual({ element: 'holy', factor: 1.5 });
  });
  it('acha quem larga cada material', () => {
    for (const i of Object.values(D.items).filter((x) => x.type === 'loot'))
      for (const m of dropSources(D, i.id)) expect(m.loot.some((l) => l.itemId === i.id)).toBe(true);
  });
});

describe('números de dano', () => {
  const base = { amount: 50, element: 'fire', onYou: false, byYou: true } as const;
  it('o seu dano sai na cor do elemento, maior no crítico e na fraqueza; o dos outros é discreto', () => {
    const normal = damageLook(base);
    expect(normal).toMatchObject({ text: '50', color: ELEMENT_COLOR.fire });
    expect(damageLook({ ...base, crit: true })).toMatchObject({ text: '50!' });
    expect(damageLook({ ...base, crit: true }).size).toBeGreaterThan(normal.size);
    expect(damageLook({ ...base, factor: 1.4 }).text).toBe('50▲');
    expect(damageLook({ ...base, factor: 0.3 }).text).toBe('50▼');
    expect(damageLook({ ...base, byYou: false }).size).toBeLessThan(normal.size);
  });
  it('o dano que você leva é sempre vermelho, e nenhum elemento usa esse vermelho', () => {
    expect(damageLook({ ...base, onYou: true })).toMatchObject({ text: '-50', color: HURT_COLOR });
    expect(Object.values(ELEMENT_COLOR)).not.toContain(HURT_COLOR);
  });
  it('golpes seguidos abrem em leque', () => {
    expect([0, 1, 2, 3, 4, 5].map(fanSlot)).toEqual([0, 1, -1, 2, -2, 0]);
  });
});
