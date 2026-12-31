// Guia de itens (bestiário): onde conseguir cada item, com que chance, e em que receitas da forja o material entra.
// Tudo sai dos dados do jogo (lojas, loot, receitas); não há tabela à mão para manter.
import type { ItemDef, ItemQuality, MonsterDef } from '../entities/definitions';
import type { GameData } from '../entities/gameData';
import { dropSources } from './bestiary';
import { evolveRecipe, type EvolveRecipe } from './evolve';
import { QUALITY_DROP } from './loot';

export interface ItemDrop {
  monster: MonsterDef;
  /** Chance por criatura vencida (peças Raras e Épicas já com a sorte da qualidade). */
  chance: number;
}
export interface ItemSeller {
  npcId: string;
  npcName: string;
  price: number;
}

export const baseIdOf = (def: ItemDef): string => def.baseId ?? def.id;

/** A peça nas três qualidades (só a própria quando o item não tem qualidade). */
export function qualityFamily(data: GameData, itemId: string): ItemDef[] {
  const def = data.items[itemId];
  if (!def) return [];
  if (!def.quality) return [def];
  const base = baseIdOf(def);
  return [base, `${base}_rare`, `${base}_epic`].flatMap((id) => data.items[id] ?? []);
}

/** Quem larga o item, da maior para a menor chance. */
export function itemDrops(data: GameData, itemId: string): ItemDrop[] {
  const def = data.items[itemId];
  if (!def) return [];
  const base = baseIdOf(def);
  const luck = (m: MonsterDef, q: ItemQuality | undefined): number => {
    if (!q) return 1;
    const odds = m.elite ? QUALITY_DROP.elite : QUALITY_DROP.normal;
    return q === 'normal' ? 1 - odds.rare - odds.epic : odds[q];
  };
  return dropSources(data, base)
    .map((monster) => {
      // o item pode aparecer em mais de uma linha do loot: a chance de vir ao menos um
      const miss = monster.loot.reduce((p, l) => (l.itemId === base ? p * (1 - l.chance) : p), 1);
      return { monster, chance: (1 - miss) * luck(monster, def.quality) };
    })
    .sort((a, b) => b.chance - a.chance || (a.monster.level ?? 1) - (b.monster.level ?? 1));
}

/** Lojas da vila que vendem o item, da mais barata para a mais cara. */
export function itemSellers(data: GameData, itemId: string): ItemSeller[] {
  return Object.values(data.npcs)
    .flatMap((n) => {
      const offer = n.shopId ? data.shops[n.shopId]?.sells.find((o) => o.itemId === itemId) : undefined;
      return offer ? [{ npcId: n.id, npcName: n.name, price: offer.price }] : [];
    })
    .sort((a, b) => a.price - b.price);
}

/** Ferreiro que evolui equipamentos. */
export const forgeNpc = (data: GameData) =>
  Object.values(data.npcs).find((n) => n.dialog.some((p) => p.options.some((o) => o.action === 'openForge'))) ?? null;

export interface MaterialUse {
  recipe: EvolveRecipe;
  count: number;
}
const useCache = new WeakMap<GameData, Map<string, MaterialUse[]>>();
/** Receitas da forja que pedem o material, das peças de nível mais baixo às de nível mais alto. */
export function materialUses(data: GameData, itemId: string): readonly MaterialUse[] {
  let map = useCache.get(data);
  if (!map) {
    map = new Map();
    const level = (id: string) => data.items[id]?.minLevel ?? 1;
    const recipes = Object.keys(data.items).flatMap((id) => evolveRecipe(data, id) ?? []);
    recipes.sort((a, b) => level(a.from) - level(b.from));
    for (const recipe of recipes)
      for (const m of recipe.materials) {
        const list = map.get(m.itemId);
        const use = { recipe, count: m.count };
        if (list) list.push(use);
        else map.set(m.itemId, [use]);
      }
    useCache.set(data, map);
  }
  return map.get(itemId) ?? [];
}
