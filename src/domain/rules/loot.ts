// Geração de loot por tabela de chances, com RNG injetado (testável e reprodutível).
import type { ItemStack } from '../entities/character';
import type { ItemDef, MonsterDef } from '../entities/definitions';
import type { Rng } from '../value-objects/rng';

export interface LootResult {
  items: ItemStack[];
  gold: number;
}

export interface LootGenerator {
  roll(monster: MonsterDef): LootResult;
}

export function rollLoot(monster: MonsterDef, rng: Rng): LootResult {
  const items: ItemStack[] = [];
  for (const entry of monster.loot) {
    if (rng.chance(entry.chance)) items.push({ itemId: entry.itemId, count: rng.int(entry.min, entry.max) });
  }
  const gold = rng.chance(monster.gold.chance) ? rng.int(monster.gold.min, monster.gold.max) : 0;
  return { items, gold };
}

export function createLootGenerator(rng: Rng): LootGenerator {
  return { roll: (m) => rollLoot(m, rng) };
}

/** Chance de a peça sair Rara/Épica (RPGZONES); chefes e elites dão bem mais. */
export const QUALITY_DROP = {
  normal: { rare: 0.12, epic: 0.025 },
  elite: { rare: 0.35, epic: 0.12 },
} as const;

/** Troca as peças de equipamento do loot pela versão Rara ou Épica, conforme a sorte. */
export function rollLootQuality(
  items: readonly ItemStack[],
  defs: Readonly<Record<string, ItemDef>>,
  elite: boolean,
  rng: Rng,
): ItemStack[] {
  const odds = elite ? QUALITY_DROP.elite : QUALITY_DROP.normal;
  return items.map((s) => {
    const def = defs[s.itemId];
    if (!def || def.quality !== 'normal') return s;
    const r = rng.next();
    const q = r < odds.epic ? 'epic' : r < odds.epic + odds.rare ? 'rare' : null;
    const id = q ? `${s.itemId}_${q}` : null;
    return id && defs[id] ? { ...s, itemId: id } : s;
  });
}
