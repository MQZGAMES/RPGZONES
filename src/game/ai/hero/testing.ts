// Internal steps exposed for the automated tests.
import type { HeroEntity, MonsterEntity, PlayerEntity } from '../../entities/types';
import { asActor, type World } from '../../simulation/World';
import { updateGoal, upgradeBudget } from './gear';
import { hunt } from './hunt';
import { collectLootWhileFighting } from './loot';
import { marketing } from './market';
import { startPk } from './pvp';
import { fleeFromPlayer } from './retreat';
import { fightSpells } from './spells';
import { type HeroMode, setMode } from './state';
import { manaGoal, pickPotion, pvpStocked, suppliesRunningOut, wellStocked } from './supplies';
import { smartStrike, survive, tryCast } from './survival';
import { planTown, shopping } from './town';
import { conjurePotions } from './training';

/** Funções internas expostas só para os testes. */
export const heroHelpers = {
  smartStrike: (w: World, h: HeroEntity, m: MonsterEntity, ids: string[]): boolean =>
    asActor(w, h, () => smartStrike(w, h, m, ids, 0, false) === 'cast'),
  wellStocked: (w: World, h: HeroEntity): boolean => wellStocked(w, h),
  manaGoal: (w: World, h: HeroEntity): number => manaGoal(w, h),
  suppliesRunningOut: (w: World, h: HeroEntity): boolean => suppliesRunningOut(w, h),
  updateGoal: (w: World, h: HeroEntity): void => updateGoal(w, h),
  upgradeBudget: (h: HeroEntity, budget: number): number => upgradeBudget(h, budget),
  collectLoot: (w: World, h: HeroEntity): void => collectLootWhileFighting(w, h),
  fightSpells: (w: World, h: HeroEntity, target: MonsterEntity): void => fightSpells(w, h, target, 0),
  /** Etapa do mercado (com a janela do corretor aberta). */
  marketing: (w: World, h: HeroEntity): void => marketing(w, h),
  /** Começa um PK (testes). */
  startPk: (w: World, h: HeroEntity, id: string, why: 'greed' | 'revenge' | 'war'): boolean => startPk(w, h, id, why),
  setMode: (w: World, h: HeroEntity, mode: HeroMode): void => setMode(w, h, mode),
  /** Um passo da sobrevivência (poções, curas, fuga). */
  survive: (w: World, h: HeroEntity): void => survive(w, h),
  /** Um passo da caça (escolha do próximo alvo). */
  huntTick: (w: World, h: HeroEntity): void => hunt(w, h, false),
  /** Compra de poções numa loja já aberta (w.ui.shop), como na etapa de loja da vila. */
  buyPotions: (w: World, h: HeroEntity, npcId: string): void => shopping(w, h, { kind: 'shop', npcId, buyPotions: true }),
  tryCast: (w: World, h: HeroEntity, id: string): boolean => tryCast(w, h, id),
  pickPotion: (w: World, h: HeroEntity): number => pickPotion(w, h),
  conjurePotions: (w: World, h: HeroEntity): void => conjurePotions(w, h),
  /** Preparado para uma briga com gente fora da guerra (poções). */
  pvpStocked: (w: World, h: HeroEntity): boolean => pvpStocked(w, h),
  /** Fuga de um personagem por falta de poção. */
  fleeFromPlayer: (w: World, h: HeroEntity, foe: PlayerEntity): boolean => fleeFromPlayer(w, h, foe),
  planTown: (w: World, h: HeroEntity): void => planTown(w, h),
};
