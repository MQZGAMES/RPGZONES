// Evolução de equipamentos na forja: Normal → Rara → Épica, com materiais das criaturas e ouro. Nunca falha.
// As receitas saem dos dados (materiais que caem das criaturas do nível da peça); não há tabela à mão para manter.
import type { CharacterState, ItemStack } from '../entities/character';
import type { EquipSlot, ItemDef } from '../entities/definitions';
import type { GameData } from '../entities/gameData';
import { countItem, removeItem } from './inventory';
import { isStackLocked } from './economy';

/** Regras de cada passo. O custo é uma fração do valor da peça Normal (`value`). */
export const EVOLVE_STEPS = {
  /** Vende-se a Rara por ~0,7 valor a mais que a Normal: o custo fica acima disso, então evoluir para vender não dá lucro (a Épica, ~1,75). */
  rare: { cost: 0.85, kinds: 2, sacrifice: false },
  epic: { cost: 1.85, kinds: 3, sacrifice: true },
} as const;

/** Parte do custo paga em materiais (o resto é ouro para o ferreiro). */
const MATERIAL_SHARE = 0.6;
/** Teto por material: acima disso a diferença vira ouro (ninguém junta 200 couros). */
const MAX_PER_KIND = 40;
/** A peça Rara sacrificada precisa ser de um nível próximo ao da peça (70% dele). */
const SACRIFICE_LEVEL = 0.7;

export interface EvolveRecipe {
  from: string;
  to: string;
  gold: number;
  materials: { itemId: string; count: number }[];
  /** Nível mínimo da peça Rara consumida (só no passo Rara → Épica). */
  sacrificeLevel: number | null;
}

export type GearRef = { from: 'bag'; index: number } | { from: 'slot'; slot: EquipSlot };
export type SacrificeRef = { from: 'bag' | 'depot'; index: number };

export type EvolveFailReason = 'notEvolvable' | 'materials' | 'gold' | 'sacrifice';
export const EVOLVE_FAIL_MESSAGE: Record<EvolveFailReason, string> = {
  notEvolvable: 'Esta peça não pode evoluir.',
  materials: 'Faltam materiais das criaturas.',
  gold: 'Ouro insuficiente.',
  sacrifice: 'Falta uma peça Rara para fundir.',
};

export interface MaterialSource {
  itemId: string;
  /** Menor nível de criatura comum que larga o material. */
  level: number;
  value: number;
}

const levelOf = (i: ItemDef) => i.itemLevel ?? i.minLevel ?? 1;

const materialCache = new WeakMap<GameData, MaterialSource[]>();
/** Materiais (só do que cai de criaturas comuns: chefe não é requisito), do nível mais baixo ao mais alto. */
export function materialSources(data: GameData): MaterialSource[] {
  let list = materialCache.get(data);
  if (list) return list;
  const lv = new Map<string, number>();
  for (const m of Object.values(data.monsters)) {
    if (m.elite) continue;
    for (const l of m.loot) {
      if (data.items[l.itemId]?.type !== 'loot') continue;
      lv.set(l.itemId, Math.min(lv.get(l.itemId) ?? Infinity, m.level ?? 1));
    }
  }
  list = [...lv].map(([itemId, level]) => ({ itemId, level, value: data.items[itemId]!.value })).filter((m) => m.value > 0);
  list.sort((a, b) => a.level - b.level || a.value - b.value || a.itemId.localeCompare(b.itemId));
  materialCache.set(data, list);
  return list;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 16777619);
  return h >>> 0;
}

/** Materiais da receita: entre os de criaturas do nível da peça (até 3 acima), uma escolha fixa por peça. */
function pickMaterials(data: GameData, base: string, level: number, kinds: number): MaterialSource[] {
  const near = materialSources(data)
    .slice()
    .sort((a, b) => penalty(a.level, level) - penalty(b.level, level) || a.itemId.localeCompare(b.itemId))
    .slice(0, 5);
  const start = hash(base) % Math.max(1, near.length);
  const out: MaterialSource[] = [];
  for (let k = 0; k < near.length && out.length < kinds; k++) out.push(near[(start + k) % near.length]!);
  return out.sort((a, b) => a.value - b.value);
}
/** Distância de nível; criatura mais forte do que a peça pesa mais (quem usa a peça precisa conseguir caçá-la). */
const penalty = (mat: number, item: number) => (mat > item + 3 ? (mat - item) * 4 : Math.abs(item - mat));

const roundGold = (g: number) => {
  const step = g < 100 ? 5 : g < 1000 ? 10 : g < 10000 ? 50 : g < 100000 ? 500 : 5000;
  return Math.max(5, Math.round(g / step) * step);
};

const recipeCache = new WeakMap<GameData, Map<string, EvolveRecipe | null>>();

/** Receita para a próxima qualidade da peça, ou null (não é equipamento, já é Épica...). */
export function evolveRecipe(data: GameData, itemId: string): EvolveRecipe | null {
  let cache = recipeCache.get(data);
  if (!cache) recipeCache.set(data, (cache = new Map()));
  const known = cache.get(itemId);
  if (known !== undefined) return known;
  const made = makeRecipe(data, itemId);
  cache.set(itemId, made);
  return made;
}

function makeRecipe(data: GameData, itemId: string): EvolveRecipe | null {
  const def = data.items[itemId];
  if (!def?.slot || !def.quality || def.quality === 'epic') return null;
  const base = def.baseId ?? def.id;
  const next = def.quality === 'normal' ? 'rare' : 'epic';
  const to = `${base}_${next}`;
  const baseDef = data.items[base];
  if (!data.items[to] || !baseDef) return null;
  const step = EVOLVE_STEPS[next];
  const level = levelOf(baseDef);
  const cost = Math.max(30, baseDef.value * step.cost);
  const picked = pickMaterials(data, base, level, step.kinds);
  const share = (cost * MATERIAL_SHARE) / Math.max(1, picked.length);
  const materials = picked.map((m) => ({
    itemId: m.itemId,
    count: Math.max(next === 'rare' ? 2 : 3, Math.min(MAX_PER_KIND, Math.round(share / m.value))),
  }));
  const paid = materials.reduce((s, m) => s + m.count * data.items[m.itemId]!.value, 0);
  return {
    from: itemId,
    to,
    gold: roundGold(Math.max(cost - paid, cost * 0.25)),
    materials,
    sacrificeLevel: step.sacrifice ? Math.max(1, Math.floor(level * SACRIFICE_LEVEL)) : null,
  };
}

export function gearAt(c: CharacterState, ref: GearRef): ItemStack | null {
  return (ref.from === 'slot' ? c.equipment[ref.slot] : c.inventory[ref.index]) ?? null;
}

/** Quanto ele tem de um material, na mochila e no banco (a forja usa os dois). */
export const materialOwned = (c: CharacterState, itemId: string): number =>
  countItem(c.inventory, itemId) + countItem(c.depot, itemId);

/** Peças Raras que podem ser fundidas (nunca as equipadas nem as travadas), da mais barata para a mais cara. */
export function sacrificeOptions(data: GameData, c: CharacterState, recipe: EvolveRecipe, target: GearRef): SacrificeRef[] {
  const min = recipe.sacrificeLevel;
  if (min === null) return [];
  const out: { ref: SacrificeRef; value: number }[] = [];
  const scan = (list: readonly (ItemStack | null)[], from: 'bag' | 'depot') =>
    list.forEach((st, index) => {
      const def = st && data.items[st.itemId];
      if (!st || !def || def.quality !== 'rare' || levelOf(def) < min || isStackLocked(data, c, st)) return;
      if (target.from === 'bag' && from === 'bag' && target.index === index) return;
      out.push({ ref: { from, index }, value: def.value });
    });
  scan(c.inventory, 'bag');
  scan(c.depot, 'depot');
  return out.sort((a, b) => a.value - b.value).map((o) => o.ref);
}

export type EvolveResult = { ok: true; recipe: EvolveRecipe; fromBank: number; sacrificed: string | null } | { ok: false; reason: EvolveFailReason };

export function canEvolve(data: GameData, c: CharacterState, target: GearRef): EvolveFailReason | null {
  const st = gearAt(c, target);
  const r = st && evolveRecipe(data, st.itemId);
  if (!r) return 'notEvolvable';
  if (r.materials.some((m) => materialOwned(c, m.itemId) < m.count)) return 'materials';
  if (r.sacrificeLevel !== null && !sacrificeOptions(data, c, r, target).length) return 'sacrifice';
  if (c.gold + c.bankGold < r.gold) return 'gold';
  return null;
}

/** Evolui a peça no lugar (continua equipada/na mesma casa e com a trava). Sem o necessário, nada muda. */
export function evolve(data: GameData, c: CharacterState, target: GearRef, sacrifice?: SacrificeRef): EvolveResult {
  const fail = canEvolve(data, c, target);
  if (fail) return { ok: false, reason: fail };
  const st = gearAt(c, target)!;
  const recipe = evolveRecipe(data, st.itemId)!;
  let sacrificed: string | null = null;
  if (recipe.sacrificeLevel !== null) {
    const options = sacrificeOptions(data, c, recipe, target);
    const ref = sacrifice ? options.find((o) => o.from === sacrifice.from && o.index === sacrifice.index) : options[0];
    if (!ref) return { ok: false, reason: 'sacrifice' };
    const list = ref.from === 'bag' ? c.inventory : c.depot;
    sacrificed = list[ref.index]!.itemId;
    list[ref.index] = null;
  }
  for (const m of recipe.materials) {
    const left = m.count - removeItem(c.inventory, m.itemId, m.count);
    if (left > 0) removeItem(c.depot, m.itemId, left);
  }
  const fromBag = Math.min(c.gold, recipe.gold);
  c.gold -= fromBag;
  c.bankGold -= recipe.gold - fromBag;
  st.itemId = recipe.to;
  return { ok: true, recipe, fromBank: recipe.gold - fromBag, sacrificed };
}
