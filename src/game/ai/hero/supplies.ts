// Potions and mana: how much is in the bag, how much is enough, when it is running out.
import { canDrink, usablePotionCount } from '../../../domain/rules/potions';
import { chebyshev } from '../../../domain/value-objects/position';
import type { HeroEntity } from '../../entities/types';
import { useInventoryItem } from '../../inventory/inventoryService';
import type { World } from '../../simulation/World';
import { isPzLocked, skullOf } from '../../social/social';
import { ROLES } from '../heroRoles';
import { sessionTuning } from '../heroSession';
import { alliesAround } from '../heroThreat';
import { lootValue } from './gear';
import { nearestShopNpc } from './moves';

export const hpPct = (h: HeroEntity) => h.character.health / Math.max(1, h.stats.maxHealth);

/** Sem arma principal (perdeu o equipamento numa morte): a arma é a primeira compra e as magias fazem o dano. */
export const unarmed = (h: HeroEntity): boolean => !h.character.equipment.mainHand;

/** Ouro para completar o estoque de mana pela oferta mais barata por ponto de mana (0 se ele não compra mana). */
export function manaRestockCost(w: World, h: HeroEntity): number {
  const deficit = manaGoal(w, h) - manaStock(w, h);
  if (deficit <= 0) return 0;
  let perMana = Infinity;
  for (const shop of Object.values(w.data.shops))
    for (const o of potionOffers(w, shop, 'mana', h))
      perMana = Math.min(perMana, o.price / (w.data.items[o.itemId]?.use?.mana ?? 60));
  return Number.isFinite(perMana) ? Math.ceil(deficit * perMana) : 0;
}

/** Estoque de cura de quem faz o papel de tanque: com pouca poção o Knight não arrisca, não luta o que não é folgado nem lura. */
export function wellStocked(w: World, h: HeroEntity): boolean {
  return potionHeal(w, h) >= Math.max(h.stats.maxHealth * 3, healGoal(h, w.now) * 0.5);
}

/** Minutos de caça que o estoque cheio deve aguentar: quanto maior, menos viagens à cidade. */
const HUNT_MIN = 20;

/** Poções de vida que restam quando ele decide ir repor o estoque (antes de ficar seco no meio das criaturas). */
export const LOW_POTIONS = 2;

/**
 * Dinheiro (bolsa + loot + banco) para repor poções? Sem ele não adianta ir à vila. O corte é o mesmo de townReason: com
 * menos que isso ele corria até a porta, não comprava nada e voltava, sem parar.
 */
export function canResupply(w: World, h: HeroEntity): boolean {
  return h.character.gold + lootValue(w, h) + h.character.bankGold >= potionPrice(w) * 5;
}

/** Sem poção e sem dinheiro para repor: a cidade não resolve — ele precisa caçar para se recuperar. */
export function isBroke(w: World, h: HeroEntity): boolean {
  return potionsOf(w, h) <= LOW_POTIONS && !canResupply(w, h);
}

/** Poções para uma briga com gente fora da guerra (ao menos 3, curando mais que uma vida cheia). */
export function pvpStocked(w: World, h: HeroEntity): boolean {
  return potionsOf(w, h) > LOW_POTIONS && potionHeal(w, h) >= h.stats.maxHealth * 1.2;
}

/** Poções quase no fim e dinheiro para repor: hora de vender o loot, comprar e voltar. */
export function lowOnPotions(w: World, h: HeroEntity): boolean {
  return (
    potionsOf(w, h) <= LOW_POTIONS &&
    w.now >= h.brain.nextSupplyAt &&
    !isPzLocked(w, h.id) &&
    canResupply(w, h)
  );
}

/** Poções de vida que ele pode beber (as acima do nível dele não contam). */
export function potionsOf(w: World, h: HeroEntity): number {
  return usablePotionCount(w.data, h.character, 'heal');
}

/** Uso da poção, se ele já pode bebê-la (nível mínimo). */
export function drinkable(w: World, h: HeroEntity, itemId: string) {
  const def = w.data.items[itemId];
  return canDrink(def, h.character.level) ? def?.use : undefined;
}

/** Cura total guardada em poções de vida (todas as pilhas que ele pode beber). */
export function potionHeal(w: World, h: HeroEntity): number {
  return h.character.inventory.reduce((s, st) => {
    const use = st && drinkable(w, h, st.itemId);
    return st && use?.heal && !use.mana ? s + use.heal * st.count : s;
  }, 0);
}

/** Mana guardada em poções de mana (que ele pode beber). */
export function manaStock(w: World, h: HeroEntity): number {
  return h.character.inventory.reduce((s, st) => {
    const use = st && drinkable(w, h, st.itemId);
    return st && use?.mana && !use.heal ? s + use.mana * st.count : s;
  }, 0);
}

/**
 * Estoque de mana que a vocação quer ter na mochila (0 = não compra): o básico da vocação ou, se ele gasta mais, o
 * consumo real (mana bebida nos últimos 12 min × HUNT_MIN de caça, com 15% de folga), até 8 manas cheias.
 */
export function manaGoal(w: World, h: HeroEntity): number {
  const mul = ROLES[h.character.vocation].manaStock;
  if (!mul) return 0;
  const base = Math.max(mul >= 2 ? 180 : 0, Math.round(h.stats.maxMana * mul));
  if (mul < 2) return base;
  const recent = h.brain.manaLog.filter((d) => w.now - d.at < 12 * 60000).reduce((s, d) => s + d.mana, 0);
  return Math.round(groupStock(h, w.now) * Math.min(Math.max(base, h.stats.maxMana * 8), Math.max(base, (recent / 12) * HUNT_MIN * 1.15)));
}

/** Bebe a poção de mana e anota quanto recuperou (o consumo real define o estoque de mana). */
export function drinkMana(w: World, h: HeroEntity, idx: number): void {
  const before = h.character.mana;
  useInventoryItem(w, idx);
  const got = h.character.mana - before;
  if (got > 0) {
    h.brain.manaLog.push({ at: w.now, mana: got });
    if (h.brain.manaLog.length > 80) h.brain.manaLog.shift();
  }
}

/** Estoque de cura que ele quer ter ao sair da vila: 4 vidas cheias (mínimo 600). */
/** Estoque de cura desejado (exportado para os testes). */
export const healGoalFor = (h: HeroEntity, now: number): number => healGoal(h, now);

export function healGoal(h: HeroEntity, now = 0): number {
  const b = h.brain;
  // consumo real: cura bebida por minuto nos últimos 12 min × HUNT_MIN de caça (a caça pesada pede ainda mais)
  const recent = b.drinkLog.filter((d) => now - d.at < 12 * 60000).reduce((s, d) => s + d.heal, 0);
  const heavy = b.heavyUntil > now && h.stats.maxHealth >= 400; // nos primeiros níveis o ouro é curto: sem exagero
  // (com 15% de folga sobre o consumo: acabar a poção no meio da caça custa a vida)
  const burn = h.stats.maxHealth >= 400 ? (recent / 12) * HUNT_MIN * (heavy ? 1.4 : 1) * 1.15 : 0;
  // estilo da sessão: quem quer upar rápido leva mais poção (gasta mais para não parar)
  const stock = sessionTuning(b.session?.style).potionStock * groupStock(h, now);
  return Math.min(h.stats.maxHealth * 30, Math.max(600, h.stats.maxHealth * (heavy ? 7 : 5), burn) * stock);
}

/** Grupo grande (3+) caça pesado: leva 35% a mais de poção de vida e de mana. */
function groupStock(h: HeroEntity, now: number): number {
  return (h.brain.bigGroupUntil ?? 0) > now ? 1.35 : 1;
}

/** Algum colega por perto cura o grupo (Druid)? */
export function groupHasHealer(w: World, h: HeroEntity): boolean {
  return h.character.vocation === 'druid' || alliesAround(w, h).some((a) => a.character.vocation === 'druid');
}

/** Morreu com a caveira vermelha e ela ainda vale: caça com cuidado e compra barato. */
export function redCautious(w: World, h: HeroEntity): boolean {
  if (!h.brain.diedRed) return false;
  if (skullOf(w, h.id)?.kind !== 'red') {
    h.brain.diedRed = false;
    return false;
  }
  return true;
}

/** Poções à venda (vida ou mana) que ele já pode beber, da mais fraca para a mais forte. */
export function potionOffers(
  w: World,
  shop: { sells: readonly { itemId: string; price: number }[] },
  kind: 'heal' | 'mana',
  h?: HeroEntity,
) {
  return shop.sells
    .filter((o) => {
      if (h && !canDrink(w.data.items[o.itemId], h.character.level)) return false;
      const use = w.data.items[o.itemId]?.use;
      return kind === 'heal' ? !!use?.heal && !use.mana : !!use?.mana && !use.heal;
    })
    .sort((a, b) => (w.data.items[a.itemId]?.use?.[kind] ?? 0) - (w.data.items[b.itemId]?.use?.[kind] ?? 0));
}

/** A oferta mais forte cuja cura não passa de `limit` (ou a mais fraca, se todas passam). */
export function pickPotionOffer<T extends { itemId: string }>(w: World, offers: T[], limit: number): T | undefined {
  const fit = offers.filter(
    (o) => (w.data.items[o.itemId]?.use?.heal ?? w.data.items[o.itemId]?.use?.mana ?? 0) <= limit,
  );
  return fit[fit.length - 1] ?? offers[0];
}

export function potionPrice(w: World): number {
  return Math.min(
    ...Object.values(w.data.shops).flatMap((s) =>
      s.sells.filter((o) => o.itemId === 'potion_health').map((o) => o.price),
    ),
    999,
  );
}

/** Bebe a poção de vida e anota a cura (o consumo real define o estoque). */
export function drinkHealth(w: World, h: HeroEntity, idx: number): void {
  const st = h.character.inventory[idx];
  const heal = st ? (w.data.items[st.itemId]?.use?.heal ?? 0) : 0;
  const before = h.character.health;
  useInventoryItem(w, idx);
  if (h.character.health > before || heal) {
    h.brain.drinkLog.push({ at: w.now, heal: Math.min(heal, h.stats.maxHealth - before) });
    if (h.brain.drinkLog.length > 80) h.brain.drinkLog.shift();
  }
}

/** Índice da poção de vida na mochila que melhor compensa a vida que falta (-1 se não houver). */
export function pickPotion(w: World, h: HeroEntity, panic = false): number {
  const missing = h.stats.maxHealth - h.character.health;
  const owned = h.character.inventory
    .map((st, i) => ({
      i,
      heal: st ? (drinkable(w, h, st.itemId)?.heal ?? 0) : 0,
      mana: st ? w.data.items[st.itemId]?.use?.mana : 0,
    }))
    .filter((p) => p.heal > 0 && !p.mana)
    .sort((a, b) => a.heal - b.heal);
  if (panic) return owned[owned.length - 1]?.i ?? -1; // em apuros: a maior, cada segundo conta
  return (owned.find((p) => p.heal >= missing * 0.8) ?? owned[owned.length - 1])?.i ?? -1;
}

/** Índice da poção de mana na mochila que melhor compensa a mana que falta (-1 se não houver). */
export function pickManaPotion(w: World, h: HeroEntity): number {
  const missing = h.stats.maxMana - h.character.mana;
  const owned = h.character.inventory
    .map((st, i) => ({
      i,
      mana: st ? (drinkable(w, h, st.itemId)?.mana ?? 0) : 0,
      heal: st ? (w.data.items[st.itemId]?.use?.heal ?? 0) : 0,
    }))
    .filter((p) => p.mana > 0 && !p.heal)
    .sort((a, b) => a.mana - b.mana);
  return (owned.find((p) => p.mana >= missing * 0.8) ?? owned[owned.length - 1])?.i ?? -1;
}

/** Poções de vida no fim. */
export function healLow(w: World, h: HeroEntity): boolean {
  return potionHeal(w, h) < healGoal(h, w.now) * 0.2 || potionsOf(w, h) <= LOW_POTIONS;
}

/** Poções no fim: hora de ir à vila (ordem "recarregar"). */
export function needsRestock(w: World, h: HeroEntity): boolean {
  if (!canResupply(w, h)) return false; // sem dinheiro: não adianta ir
  const goal = manaGoal(w, h);
  return healLow(w, h) || (goal > 0 && manaStock(w, h) < goal * 0.15);
}

/** Estoque para a guerra: cura para ~2,5 vidas cheias e (quem vive de mana) mana para brigar. */
export function warStocked(w: World, h: HeroEntity): boolean {
  const goal = manaGoal(w, h);
  return (
    potionHeal(w, h) >= h.stats.maxHealth * 2.5 &&
    (!goal || manaStock(w, h) >= Math.min(goal * 0.4, h.stats.maxMana * 2))
  );
}

/** Sem condições de guerrear: sem estoque de poção, sem dinheiro para repor ou sem o equipamento (perdido numa morte). */
export function warBroke(w: World, h: HeroEntity): boolean {
  const c = h.character;
  const money = c.gold + c.bankGold + lootValue(w, h);
  // (dinheiro: menos que umas 5 poções no total — bolsa, banco e loot a vender)
  return unarmed(h) || !c.equipment.body || money < potionPrice(w) * 5 || !warStocked(w, h);
}

/** Juntando para a meta (ainda sem dinheiro para ela)? */
export function savingForGoal(h: HeroEntity): boolean {
  const g = h.brain.goal;
  return !!g && h.character.gold + h.character.bankGold < g.price;
}

/**
 * O estoque acaba antes de dar tempo de voltar? Estima pelo consumo dos últimos 4 minutos (cura e, para quem vive de
 * mana, mana) quantos minutos as poções ainda aguentam e compara com a caminhada até a loja mais perto (+1,5 min de folga).
 */
export function suppliesRunningOut(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  // acabou de voltar da vila (ou de tentar): espera; e só com uns minutos de caça para a média valer
  if (w.now < b.nextSupplyAt || w.now < b.nextTownAt || isPzLocked(w, h.id) || !canResupply(w, h))
    return false;
  if (w.now - b.huntStartedAt < 3 * 60000) return false;
  const shop = nearestShopNpc(w, h);
  if (!shop) return false;
  const walkMin = ((chebyshev(shop, h) / Math.max(1, h.stats.speed)) * 1.4) / 60 + 1.5;
  // (só a cura: a mana tem a regra própria de ida à vila, e quem não vive de mana nem a estoca direito)
  const healRate = b.drinkLog.filter((e) => w.now - e.at < 4 * 60000).reduce((s2, e) => s2 + e.heal, 0) / 4;
  return healRate > 0 && potionHeal(w, h) / healRate < walkMin;
}
