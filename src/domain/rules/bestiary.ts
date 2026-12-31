// Bestiário: criaturas em ordem de nível, fraquezas e o que cada uma larga. Tudo sai dos dados do jogo.
import type { MonsterDef } from '../entities/definitions';
import type { GameData } from '../entities/gameData';
import { ELEMENTS, type Element } from '../value-objects/element';

const byLevel = (a: MonsterDef, b: MonsterDef) => (a.level ?? 1) - (b.level ?? 1) || a.name.localeCompare(b.name);

export const bestiary = (data: GameData): MonsterDef[] => Object.values(data.monsters).sort(byLevel);

const sourceCache = new WeakMap<GameData, Map<string, MonsterDef[]>>();
/** Criaturas que largam o item, das mais fracas às mais fortes. */
export function dropSources(data: GameData, itemId: string): readonly MonsterDef[] {
  let map = sourceCache.get(data);
  if (!map) {
    map = new Map();
    for (const m of bestiary(data))
      for (const id of new Set(m.loot.map((l) => l.itemId))) {
        const list = map.get(id);
        if (list) list.push(m);
        else map.set(id, [m]);
      }
    sourceCache.set(data, map);
  }
  return map.get(itemId) ?? [];
}

/** Quanto do dano de cada elemento entra na criatura (1 = normal), do mais forte ao mais fraco. */
export function elementTable(m: MonsterDef): { element: Element; factor: number }[] {
  return ELEMENTS.map((element) => ({ element, factor: m.resistances?.[element] ?? 1 })).sort((a, b) => b.factor - a.factor);
}
