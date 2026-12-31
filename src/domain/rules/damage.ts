// Regras centrais de dano e cura. A animação nunca decide o resultado: estas funções decidem
// e a renderização apenas representa o que foi calculado.
import type { Rng } from '../value-objects/rng';
import type { Element } from '../value-objects/element';
import type { SpellFormula } from '../entities/definitions';

export interface AttackPower {
  level: number;
  /** Skill da arma (ou Magic Level, para varinhas). */
  skill: number;
  weaponAttack: number;
  /** Modificador da vocação para a categoria. */
  vocationModifier: number;
}

/** Dano máximo de um golpe corpo a corpo ou à distância. */
export function maxWeaponDamage(p: AttackPower): number {
  return Math.max(1, (p.weaponAttack * (p.skill + 10)) / 20 + p.level / 3) * p.vocationModifier;
}

/** Rola o dano bruto entre 35% e 100% do máximo. */
export function rollWeaponDamage(p: AttackPower, rng: Rng): number {
  const max = maxWeaponDamage(p);
  const min = max * 0.35;
  return Math.max(1, Math.round(min + (max - min) * rng.next()));
}

/** Chance de acerto à distância (cresce com a skill). */
export function distanceHitChance(skill: number): number {
  return Math.min(0.98, 0.82 + skill * 0.006);
}

/** Dano médio de um golpe de varinha/cajado. */
export function averageWandHit([min, max]: readonly [number, number], magicPower: number, vocationModifier: number): number {
  return ((min + max) / 2 + magicPower * 0.5) * (1 + (min + max) / 2 / WAND_HIT_SCALE) * vocationModifier;
}

/** Golpe de varinha/cajado: dano da arma + metade do poder mágico, multiplicado pela qualidade da varinha. */
export function rollWandDamage(range: readonly [number, number], magicPower: number, vocationModifier: number, rng: Rng): number {
  const [min, max] = range;
  const quality = 1 + (min + max) / 2 / WAND_HIT_SCALE;
  return Math.max(1, Math.round((min + (max - min) * rng.next() + magicPower * 0.5) * quality * vocationModifier));
}

export interface FormulaInput {
  level: number;
  /** Magic Level para magias; skill da arma para golpes. */
  power: number;
  weaponAttack: number;
  /** Dano médio da varinha/cajado equipado: as magias de ataque dos magos crescem com ela (como os golpes com a arma). */
  wandPower?: number;
}

/**
 * How much the wand multiplies a mage: 1 + average wand damage / scale, for attack spells and for the basic hit.
 * A sword or bow multiplies by the wearer's Attack, which also comes from gear, so their damage grows almost with the
 * square of the gear; with a weak wand factor the mages fell to half of it from level 45 on (docs/BALANCE.md).
 */
export const WAND_SPELL_SCALE = 60;
export const WAND_HIT_SCALE = 100;

/** Faixa [mín, máx] de uma magia (dano ou cura) antes de mitigação. */
export function spellRange(f: SpellFormula, input: FormulaInput, vocationModifier: number): [number, number] {
  let value: number;
  if (f.kind === 'magic')
    value =
      (input.level * f.levelFactor + input.power * f.powerFactor + f.base) *
      (1 + (input.wandPower ?? 0) / WAND_SPELL_SCALE);
  else value = (input.level * f.levelFactor + input.power * f.powerFactor) * (1 + input.weaponAttack / 20) + f.base;
  value *= vocationModifier;
  return [Math.max(1, Math.round(value * f.min)), Math.max(1, Math.round(value * f.max))];
}

export function rollRange([min, max]: [number, number], rng: Rng): number {
  return Math.round(min + (max - min) * rng.next());
}

export interface Defenses {
  armor: number;
  resistances?: Partial<Record<Element, number>>;
  /** Redução percentual de qualquer dano (buffs), 0..1. */
  damageReduction?: number;
  /** Redução extra de dano físico (vocação), 0..1. */
  physicalReduction?: number;
}

export interface MitigationResult {
  damage: number;
  /** O golpe foi totalmente absorvido pela armadura. */
  absorbed: boolean;
}

/** Aplica armadura (somente dano físico), resistências elementais e reduções percentuais. */
export function mitigate(raw: number, element: Element, def: Defenses, rng: Rng): MitigationResult {
  let dmg = raw;
  if (element === 'physical') {
    if (def.armor > 0) dmg -= Math.round(def.armor * (0.5 + 0.5 * rng.next()));
    dmg *= 1 - (def.physicalReduction ?? 0);
  }
  const res = def.resistances?.[element];
  if (res !== undefined) dmg *= res;
  dmg *= 1 - (def.damageReduction ?? 0);
  const damage = Math.max(0, Math.round(dmg));
  return { damage, absorbed: damage === 0 };
}

/** Chance de bloquear com escudo, baseada em Shielding e na defesa do escudo. */
export function blockChance(shielding: number, shieldDefense: number, base: number, perSkill: number, cap: number): number {
  if (shieldDefense <= 0) return 0;
  return Math.min(cap, base + shielding * perSkill + shieldDefense * 0.01);
}

/** Multiplicador do acerto crítico (RPGZONES: a chance vem do atributo Crítico dos equipamentos). */
export const CRIT_MULTIPLIER = 1.5;

/** Aplica o crítico; sem chance (0) não consome o gerador aleatório, mantendo as simulações antigas idênticas. */
export function applyCrit(raw: number, critChance: number, rng: Rng): number {
  if (critChance <= 0 || !rng.chance(critChance)) return raw;
  return Math.round(raw * CRIT_MULTIPLIER);
}
