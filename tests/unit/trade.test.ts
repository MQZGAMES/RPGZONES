import { describe, expect, it } from 'vitest';
import { GAME_DATA } from '../../src/data';
import type { Inventory } from '../../src/domain/rules/inventory';
import { exchange } from '../../src/domain/rules/trade';

const bag = (...items: (readonly [string, number] | null)[]): Inventory => items.map((i) => (i ? { itemId: i[0], count: i[1] } : null));

describe('troca de itens (regra)', () => {
  it('troca parte de uma pilha por uma peça, dos dois lados', () => {
    const mine = bag(['potion_health', 10], null);
    const theirs = bag(['sword_iron', 1], null);
    const res = exchange(GAME_DATA, mine, theirs, [{ index: 0, itemId: 'potion_health', count: 4 }], [{ index: 0, itemId: 'sword_iron', count: 1 }]);
    expect(res.ok).toBe(true);
    expect(mine).toEqual(bag(['potion_health', 6], ['sword_iron', 1]));
    expect(theirs).toEqual(bag(['potion_health', 4], null));
  });

  it('funciona com as duas mochilas cheias (primeiro sai, depois entra)', () => {
    const mine = bag(['sword_iron', 1]);
    const theirs = bag(['shield_wood', 1]);
    expect(exchange(GAME_DATA, mine, theirs, [{ index: 0, itemId: 'sword_iron', count: 1 }], [{ index: 0, itemId: 'shield_wood', count: 1 }]).ok).toBe(true);
    expect(mine[0]!.itemId).toBe('shield_wood');
    expect(theirs[0]!.itemId).toBe('sword_iron');
  });

  it.each([
    ['sem nada escolhido', [], [], 'empty'],
    ['o espaço agora tem outro item', [{ index: 0, itemId: 'shield_wood', count: 1 }], [], 'changed'],
    ['mais do que existe', [{ index: 1, itemId: 'potion_health', count: 6 }], [], 'changed'],
    ['quantidade quebrada', [{ index: 1, itemId: 'potion_health', count: 0.5 }], [], 'changed'],
    ['quantidade negativa', [{ index: 1, itemId: 'potion_health', count: -1 }], [], 'changed'],
    ['a mesma linha duas vezes', [{ index: 0, itemId: 'sword_iron', count: 1 }, { index: 0, itemId: 'sword_iron', count: 1 }], [], 'changed'],
    ['a mochila dele não comporta', [{ index: 0, itemId: 'sword_iron', count: 1 }], [], 'themFull'],
    ['a sua não comporta', [], [{ index: 0, itemId: 'shield_wood', count: 1 }], 'youFull'],
  ] as const)('não muda nada quando falha: %s', (_n, give, take, reason) => {
    const mine = bag(['sword_iron', 1], ['potion_health', 5]);
    const theirs = bag(['shield_wood', 1], ['armor_leather', 1]);
    const before = structuredClone([mine, theirs]);
    expect(exchange(GAME_DATA, mine, theirs, give, take)).toEqual({ ok: false, reason });
    expect([mine, theirs]).toEqual(before);
  });

  it('a trava de venda não vai junto com o item', () => {
    const mine: Inventory = [{ itemId: 'sword_iron', count: 1, locked: true }];
    const theirs = bag(null);
    expect(exchange(GAME_DATA, mine, theirs, [{ index: 0, itemId: 'sword_iron', count: 1 }], []).ok).toBe(true);
    expect(theirs[0]).toEqual({ itemId: 'sword_iron', count: 1 });
  });
});
