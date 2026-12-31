// Guia de itens do bestiário: toda origem mostrada precisa bater com os dados do jogo.
import { describe, expect, it } from 'vitest';
import { GAME_DATA as D } from '../../src/data';
import { evolveRecipe } from '../../src/domain/rules/evolve';
import { forgeNpc, itemDrops, itemSellers, materialUses, qualityFamily } from '../../src/domain/rules/itemGuide';
import { QUALITY_DROP } from '../../src/domain/rules/loot';
import { buildCatalog } from '../../src/domain/rules/marketCatalog';

describe('guia de itens', () => {
  it('toda peça, poção e material do catálogo tem pelo menos uma origem (loja, criatura ou forja)', () => {
    const none = buildCatalog(D)
      .filter((i) => i.category !== 'material' || i.value > 0)
      .filter(({ itemId }) => {
        const forged = D.items[itemId]!.quality && D.items[itemId]!.quality !== 'normal';
        return !itemDrops(D, itemId).length && !itemSellers(D, itemId).length && !forged;
      })
      .map((i) => i.itemId)
      .filter((id) => !id.startsWith('arrow')); // munição infinita: vem no kit inicial
    expect(none).toEqual([]);
  });

  it('a chance das três qualidades soma a chance da peça, e o chefe dá mais Épica', () => {
    const boss = Object.values(D.monsters).find((m) => m.elite && m.loot.some((l) => D.items[l.itemId]?.slot))!;
    const entry = boss.loot.find((l) => D.items[l.itemId]?.slot)!;
    const chances = qualityFamily(D, entry.itemId).map(
      (d) => itemDrops(D, d.id).find((x) => x.monster.id === boss.id)!.chance,
    );
    expect(chances).toHaveLength(3);
    const once = boss.loot.filter((l) => l.itemId === entry.itemId);
    const any = 1 - once.reduce((p, l) => p * (1 - l.chance), 1);
    expect(chances.reduce((a, b) => a + b, 0)).toBeCloseTo(any, 6);
    expect(chances[2]).toBeCloseTo(any * QUALITY_DROP.elite.epic, 6);
  });

  it('as criaturas vêm da maior para a menor chance e largam mesmo o material', () => {
    const drops = itemDrops(D, 'wolf_pelt');
    expect(drops.length).toBeGreaterThan(0);
    for (const d of drops) expect(d.monster.loot.some((l) => l.itemId === 'wolf_pelt')).toBe(true);
    for (let i = 1; i < drops.length; i++) expect(drops[i]!.chance).toBeLessThanOrEqual(drops[i - 1]!.chance);
  });

  it('"para que serve" lista exatamente as receitas que pedem o material', () => {
    const uses = materialUses(D, 'wolf_pelt');
    for (const u of uses)
      expect(evolveRecipe(D, u.recipe.from)!.materials.find((m) => m.itemId === 'wolf_pelt')!.count).toBe(u.count);
    const all = Object.keys(D.items).filter((id) => evolveRecipe(D, id)?.materials.some((m) => m.itemId === 'wolf_pelt'));
    expect(uses).toHaveLength(all.length);
  });

  it('o preço da loja é o da loja, e a forja é a do ferreiro', () => {
    const s = itemSellers(D, 'potion_health')[0]!;
    const npc = D.npcs[s.npcId]!;
    expect(D.shops[npc.shopId!]!.sells.find((o) => o.itemId === 'potion_health')!.price).toBe(s.price);
    expect(forgeNpc(D)?.id).toBe('smith');
  });
});
