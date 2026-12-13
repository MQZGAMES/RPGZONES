// Atributos derivados: combinam vocação, nível, equipamentos e buffs ativos.
// RPGZONES: não existem skills treinadas. Ataque, Bloqueio, Poder mágico e Crítico vêm só dos equipamentos; as
// fórmulas de combate continuam lendo `skills` (espada/machado/clava/distância = 10 + Ataque, escudo = 10 + Bloqueio).
// São recalculados sempre que algo muda, garantindo atualização imediata após trocar equipamento.
import type { CharacterState } from '../entities/character';
import type { BuffKind, EquipSlot, SkillId, WeaponStats } from '../entities/definitions';
import { EQUIP_SLOTS } from '../entities/definitions';
import type { GameData } from '../entities/gameData';

export interface ActiveBuff {
  kind: BuffKind;
  value: number;
  expiresAt: number;
  sourceSpell?: string;
}

export interface ResolvedWeapon extends WeaponStats {
  itemId: string | null;
}

export interface DerivedStats {
  maxHealth: number;
  maxMana: number;
  armor: number;
  shieldDefense: number;
  /** Soma dos atributos dos equipamentos. */
  attack: number;
  block: number;
  power: number;
  /** Chance de acerto crítico (0..MAX_CRIT): ×CRIT_MULTIPLIER no ataque básico e nas magias de dano. */
  critChance: number;
  /** Poder mágico: base da vocação + Poder dos equipamentos; é o que as fórmulas das magias e varinhas usam. */
  magicPower: number;
  /** Nível efetivo usado pelas fórmulas de combate (derivado dos atributos; `magic` fica sempre 0). */
  skills: Record<SkillId, number>;
  speed: number;
  attackIntervalMs: number;
  weapon: ResolvedWeapon;
  damageReduction: number;
  physicalReduction: number;
  distanceDamageBonus: number;
  /** Bônus no dano do ataque básico com arma (corpo a corpo e distância), ex.: Foco do Caçador (+100%). */
  basicDamageBonus: number;
}

/** Piso das "skills" de combate: o mesmo nível inicial do sistema antigo. */
export const ATTRIBUTE_FLOOR = 10;
export const MAX_CRIT = 0.3;

const UNARMED: ResolvedWeapon = { itemId: null, kind: 'melee', skill: 'club', attack: 7, range: 1, element: 'physical' };

export function baseMaxHealth(data: GameData, c: CharacterState): number {
  const v = data.vocations[c.vocation];
  return v.base.health + (c.level - 1) * v.perLevel.health;
}

/** Bônus de velocidade por nível: pequeno e com teto, para o nível 60 não ser uma fuga impossível para o nível 18. */
export function levelSpeedBonus(level: number): number {
  return Math.min(1, 0.0125 * Math.max(0, level - 1));
}

export function baseMaxMana(data: GameData, c: CharacterState): number {
  const v = data.vocations[c.vocation];
  return v.base.mana + (c.level - 1) * v.perLevel.mana;
}

export function sumBuff(buffs: readonly ActiveBuff[], kind: BuffKind): number {
  return buffs.filter((b) => b.kind === kind).reduce((s, b) => s + b.value, 0);
}

export function computeStats(data: GameData, c: CharacterState, buffs: readonly ActiveBuff[] = []): DerivedStats {
  const voc = data.vocations[c.vocation];
  let maxHealth = baseMaxHealth(data, c);
  let maxMana = baseMaxMana(data, c);
  let armor = 0;
  let shieldDefense = 0;
  // cada nível soma um pouquinho de velocidade (+0,0125 tiles/s, até +1,0 no nível 81): quem tem muito mais nível alcança quem tem pouco
  let speed = voc.baseSpeed + levelSpeedBonus(c.level);
  let attack = 0;
  let block = 0;
  let power = 0;
  let crit = 0;
  let weapon: ResolvedWeapon = UNARMED;
  for (const slot of EQUIP_SLOTS as readonly EquipSlot[]) {
    const stack = c.equipment[slot];
    if (!stack) continue;
    const def = data.items[stack.itemId];
    if (!def) continue;
    armor += def.armor ?? 0;
    if (slot === 'offHand') shieldDefense += def.defense ?? 0;
    const b = def.bonuses;
    if (b) {
      maxHealth += b.maxHealth ?? 0;
      maxMana += b.maxMana ?? 0;
      speed += b.speed ?? 0;
      attack += b.attack ?? 0;
      block += b.block ?? 0;
      power += b.power ?? 0;
      crit += b.crit ?? 0;
    }
    if (slot === 'mainHand' && def.weapon) weapon = { itemId: def.id, ...def.weapon };
  }
  const melee = ATTRIBUTE_FLOOR + attack;
  const skills: Record<SkillId, number> = {
    sword: melee,
    axe: melee,
    club: melee,
    distance: melee,
    shielding: ATTRIBUTE_FLOOR + block,
    magic: 0,
  };
  speed += sumBuff(buffs, 'haste');
  const attackSpeed = Math.min(0.5, sumBuff(buffs, 'attackSpeed'));
  const baseInterval = weapon.attackIntervalMs ?? voc.attackIntervalMs;
  return {
    maxHealth,
    maxMana,
    armor,
    shieldDefense,
    attack,
    block,
    power,
    critChance: Math.min(MAX_CRIT, crit / 100),
    magicPower: magicPowerFor(power, voc),
    skills,
    speed,
    attackIntervalMs: Math.round(baseInterval * (1 - attackSpeed)),
    weapon,
    damageReduction: Math.min(0.6, sumBuff(buffs, 'defense')),
    physicalReduction: voc.physicalReduction,
    distanceDamageBonus: sumBuff(buffs, 'distanceDamage'),
    basicDamageBonus: sumBuff(buffs, 'basicDamage'),
  };
}

/** Valor efetivo usado pela arma (varinhas e cajados usam o Poder mágico). */
export function weaponSkillLevel(stats: DerivedStats): number {
  return stats.weapon.skill === 'magic' ? stats.magicPower : stats.skills[stats.weapon.skill];
}

/** Poder mágico: Poder dos equipamentos × peso + base da vocação. */
export function magicPowerFor(power: number, voc: { magicPower?: { perLevel: number; base: number } }): number {
  const k = voc.magicPower ?? { perLevel: 1, base: 0 };
  return power * k.perLevel + k.base;
}
