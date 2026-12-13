// RPGZONES: os atributos de combate (Ataque, Bloqueio, Poder mágico, Crítico) vêm só dos equipamentos.
// Cada peça recebe atributos pela sua função e pelo nível do item; as versões Rara e Épica são ids próprios
// (`<id>_rare`, `<id>_epic`), assim mochila, banco, mercado e lojas continuam funcionando por itemId.
import type { ItemDef, ItemQuality, ShopDef, StatBonuses } from '../domain/entities/definitions';
import { QUALITY_LABEL } from '../domain/entities/definitions';

/**
 * Orçamento de atributos de um item do nível L. Curva medida contra o sistema antigo (skill ≈ 10 + 1,1·nível, Magic
 * Level ≈ 1,1·nível nos magos): até o nível ~22 vale 5·L^0,45; depois cresce linear (0,9·L), senão o conjunto do nível
 * 80 rendia ~40% da força antiga e a caçada caía pela metade.
 */
export function attributeBudget(level: number): number {
  const L = Math.max(1, level);
  return Math.max(5 * L ** 0.45, 0.9 * L);
}

/** Parte do orçamento que vira Ataque numa arma (a arma carrega quase toda a "skill" de quem bate). */
export const WEAPON_ATTACK_SHARE = 1.2;

const MAGES = new Set(['sorcerer', 'druid']);
const SLOT_WEIGHT: Partial<Record<string, number>> = { body: 0.15, head: 0.1, legs: 0.1, feet: 0.05, ring: 0.2, amulet: 0.1 };
/** Anéis e amuletos utilitários: só vida, mana, velocidade ou proteção na morte. */
const UTILITY = new Set(['ring_vigor', 'ring_life', 'amulet_mana', 'amulet_loss']);

export function isEquipment(i: ItemDef): boolean {
  return !!i.slot && !i.stackable && !i.weapon?.training;
}

export function itemLevelOf(i: ItemDef): number {
  return i.itemLevel ?? i.minLevel ?? 1;
}

type Attr = Pick<StatBonuses, 'attack' | 'block' | 'power'>;

/** Partes do orçamento por atributo, conforme a função da peça. */
export function attributeShares(i: ItemDef): Attr {
  const voc = i.vocations ?? [];
  const mageOnly = voc.length > 0 && voc.every((v) => MAGES.has(v));
  const paladinOnly = voc.length === 1 && voc[0] === 'paladin';
  const fighter = voc.length > 0 && voc.every((v) => !MAGES.has(v));
  const base = i.baseId ?? i.id;
  if (i.weapon) {
    if (i.weapon.kind === 'wand') return { power: 0.7 };
    return { attack: WEAPON_ATTACK_SHARE };
  }
  if (i.type === 'shield') return { block: 1.2 }; // o escudo carrega o "Shielding" de quem segura a linha
  if (i.type === 'spellbook') return { power: 0.3 };
  const s = SLOT_WEIGHT[i.slot ?? ''] ?? 0;
  if (i.slot === 'ring' || i.slot === 'amulet') {
    if (UTILITY.has(base)) return {};
    if (base.startsWith('ring_power')) return { attack: s };
    if (mageOnly) return { power: s };
    if ((i.armor ?? 0) > 0) return { block: s };
    return {};
  }
  if (mageOnly) return { power: s * 0.7 };
  if (paladinOnly) return { attack: s * 0.5, power: s * 0.5 };
  if (fighter) return { block: s * 0.6, attack: s * 0.25, power: s * 0.4 };
  return { block: s * 0.3, attack: s * 0.3, power: s * 0.3 };
}

const QUALITY: Record<Exclude<ItemQuality, 'normal'>, { attr: number; weapon: number; armor: number; value: number; affixes: number; affix: number }> = {
  rare: { attr: 1.3, weapon: 1.12, armor: 1.15, value: 3, affixes: 1, affix: 1 },
  epic: { attr: 1.6, weapon: 1.25, armor: 1.3, value: 8, affixes: 2, affix: 1.6 },
};

/** Multiplicador de preço por qualidade (lojas que compram as versões Rara e Épica). */
export const QUALITY_VALUE: Record<ItemQuality, number> = { normal: 1, rare: QUALITY.rare.value, epic: QUALITY.epic.value };

function withAttrs(i: ItemDef, mult: number): StatBonuses | undefined {
  const c = attributeBudget(itemLevelOf(i)) * mult;
  const sh = attributeShares(i);
  const b: StatBonuses = { ...(i.bonuses ?? {}) };
  for (const k of ['attack', 'block', 'power'] as const) {
    const v = Math.round((sh[k] ?? 0) * c);
    if (v > 0) b[k] = (b[k] ?? 0) + v;
  }
  return Object.keys(b).length ? b : undefined;
}

/** Peça Normal com seus atributos de combate. */
export function withAttributes(i: ItemDef): ItemDef {
  if (!isEquipment(i)) return i;
  return { ...i, quality: 'normal', bonuses: withAttrs(i, 1) };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 16777619);
  return h >>> 0;
}

type AffixId = 'maxHealth' | 'maxMana' | 'crit' | 'speed';

/** Afixos extras: fixos por peça (derivados do id), para a mesma peça Rara ser sempre igual. */
export function affixesFor(baseId: string, n: number, mageOnly: boolean): AffixId[] {
  // a 1ª opção da lista é a mais comum (mana para magos, vida para lutadores)
  const pool: AffixId[] = mageOnly ? ['maxMana', 'crit', 'maxHealth', 'speed'] : ['maxHealth', 'crit', 'maxMana', 'speed'];
  const h = hash(baseId);
  const i0 = h % 3 === 0 ? 1 : h % 5 === 0 ? 3 : 0;
  const out: AffixId[] = [pool[i0]!];
  if (n > 1) {
    let i1 = (h >>> 8) % pool.length;
    if (i1 === i0) i1 = (i1 + 1) % pool.length;
    out.push(pool[i1]!);
  }
  return out;
}

function affixValue(a: AffixId, level: number, mult: number): number {
  switch (a) {
    case 'maxHealth':
    case 'maxMana':
      return Math.round((2 * level + 10) * mult);
    case 'crit':
      return Math.round(3 * mult);
    case 'speed':
      return Math.round(0.1 * mult * 100) / 100;
  }
}

function scaleUp(v: number | undefined, m: number): number | undefined {
  if (v === undefined || v === 0) return v;
  return Math.max(v + 1, Math.round(v * m));
}

/** Versões Rara e Épica de uma peça Normal. Recebe a peça crua (sem atributos de combate) e com preço final. */
export function qualityVariants(i: ItemDef): ItemDef[] {
  if (!isEquipment(i) || i.baseId) return [];
  const voc = i.vocations ?? [];
  const mageOnly = voc.length > 0 && voc.every((v) => MAGES.has(v));
  const L = itemLevelOf(i);
  return (['rare', 'epic'] as const).map((q) => {
    const Q = QUALITY[q];
    const bonuses = withAttrs(i, Q.attr) ?? {};
    for (const a of affixesFor(i.id, Q.affixes, mageOnly)) bonuses[a] = Math.round(((bonuses[a] ?? 0) + affixValue(a, L, Q.affix)) * 100) / 100;
    const weapon = i.weapon
      ? {
          ...i.weapon,
          attack: i.weapon.kind === 'wand' ? i.weapon.attack : scaleUp(i.weapon.attack, Q.weapon)!,
          damage: i.weapon.damage
            ? ([scaleUp(i.weapon.damage[0], Q.weapon)!, scaleUp(i.weapon.damage[1], Q.weapon)!] as const)
            : undefined,
        }
      : undefined;
    return {
      ...i,
      id: `${i.id}_${q}`,
      name: `${i.name} (${QUALITY_LABEL[q]})`,
      quality: q,
      baseId: i.id,
      value: Math.round(i.value * Q.value),
      weapon,
      armor: scaleUp(i.armor, Q.armor),
      defense: scaleUp(i.defense, Q.armor),
      bonuses,
    };
  });
}

/** Lojas que compram uma peça Normal também compram as versões Rara e Épica (preço × qualidade). */
export function withQualityBuys(shop: ShopDef, items: Readonly<Record<string, ItemDef>>): ShopDef {
  const extra = shop.buys.flatMap((o) =>
    (['rare', 'epic'] as const)
      .map((q) => `${o.itemId}_${q}`)
      .filter((id) => items[id])
      .map((id) => ({ itemId: id, price: Math.round(o.price * QUALITY_VALUE[items[id]!.quality ?? 'normal']) })),
  );
  return { ...shop, buys: [...shop.buys, ...extra] };
}

export function qualityOf(i: ItemDef | undefined): ItemQuality {
  return i?.quality ?? 'normal';
}

export const QUALITY_COLOR: Record<ItemQuality, string> = { normal: '#d8d8d8', rare: '#4da3ff', epic: '#c062ff' };
