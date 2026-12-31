// Supply plan: the potions this hero must carry before spending a coin on weapons and armour.
//
//   minimum  what they do not leave town without (if they can pay): set by vocation, level and how hard the hunt is
//   goal     what they like to carry, so that one trip to town lasts a whole hunt (see healGoal and manaGoal)
//
// Whoever decides about money asks here first: gear only gets what is left after `minCost`.
import type { VocationId } from '../../../domain/value-objects/ids';
import { shopPrices } from '../../../domain/rules/market';
import { bestPotionFor, potionAmount, type PotionKind } from '../../../domain/rules/potions';
import type { HeroEntity } from '../../entities/types';
import type { World } from '../../simulation/World';
import { healGoal, manaGoal, manaStock, potionHeal } from './supplies';

/** Estoque mínimo por vocação, em barras cheias: quantas vidas em poção de vida e quantas manas em poção de mana. */
export const MIN_STOCK: Readonly<Record<VocationId, { lives: number; manas: number }>> = {
  // o Knight luta no corpo a corpo, apanhando o tempo todo
  knight: { lives: 4, manas: 0.8 },
  paladin: { lives: 3.5, manas: 1.2 },
  // os magos apanham menos (lutam de longe), mas sem mana não têm dano
  sorcerer: { lives: 3, manas: 3 },
  druid: { lives: 2.5, manas: 3 },
};

export interface SupplyNeed {
  have: number;
  min: number;
  goal: number;
}

export interface SupplyPlan {
  heal: SupplyNeed;
  mana: SupplyNeed;
  /** Gold missing to reach the minimum of both, and the goal of both. */
  minCost: number;
  goalCost: number;
  /** The minimum is in the bag: they may leave town and spend on gear. */
  ready: boolean;
}

/** Dificuldade da caça escolhida para ele: 1 = presa do nível dele; elite, presa mais forte e grupo grande pedem mais. */
export function huntChallenge(w: World, h: HeroEntity): number {
  const b = h.brain;
  const prey = b.quarry ? w.data.monsters[b.quarry] : undefined;
  let c = 1;
  if (prey) c += Math.max(-0.2, Math.min(0.4, ((prey.level ?? 1) - h.character.level) * 0.04)) + (prey.elite ? 0.25 : 0);
  if ((b.bigGroupUntil ?? 0) > w.now) c += 0.15;
  if (b.heavyUntil > w.now) c += 0.2;
  return Math.min(1.7, c);
}

/** Ouro para comprar `points` de cura (ou mana) com a poção do nível dele. */
export function potionCost(w: World, level: number, kind: PotionKind, points: number): number {
  if (points <= 0) return 0;
  const def = bestPotionFor(w.data, level, kind);
  if (!def) return 0;
  return Math.ceil(points / potionAmount(def, kind)) * (shopPrices(w.data, def.id).sells ?? def.value);
}

export function supplyPlan(w: World, h: HeroEntity): SupplyPlan {
  const base = MIN_STOCK[h.character.vocation];
  const level = h.character.level;
  // os primeiros níveis morrem rápido e ganham pouco: a poção pequena cobre meia barra, então umas poucas bastam
  const early = Math.min(1, 0.5 + level / 24);
  const k = huntChallenge(w, h) * early;
  const need = (have: number, goal: number, min: number): SupplyNeed => ({ have, goal, min: Math.round(Math.min(goal * 0.8, min)) });
  const heal = need(potionHeal(w, h), healGoal(h, w.now), h.stats.maxHealth * base.lives * k);
  const mana = need(manaStock(w, h), manaGoal(w, h), h.stats.maxMana * base.manas * k);
  const cost = (to: 'min' | 'goal') =>
    potionCost(w, level, 'heal', heal[to] - heal.have) + potionCost(w, level, 'mana', mana[to] - mana.have);
  return { heal, mana, minCost: cost('min'), goalCost: cost('goal'), ready: heal.have >= heal.min && mana.have >= mana.min };
}
