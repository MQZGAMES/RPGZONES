// Equipment: what is worth wearing, buying, keeping or selling, and the next item to save for.
import type { ItemDef } from '../../../domain/entities/definitions';
import { countItem, freeSlots, removeAt } from '../../../domain/rules/inventory';
import { isUpgrade, itemScore } from '../../../domain/rules/itemPower';
import { escrowOf } from '../../../domain/rules/market';
import type { HeroEntity } from '../../entities/types';
import { equipItem } from '../../inventory/inventoryService';
import type { World } from '../../simulation/World';
import { keepGold } from './decide';
import { forgeReserve } from './forge';
import { redCautious } from './supplies';
import { heroSay } from './voice';

/** A arma serve a este herói? Paladino só usa armas de distância (o arco, o maior ataque); os demais, nada de duas mãos. */
export function weaponFits(w: World, h: HeroEntity, def: ItemDef): boolean {
  if (def.slot === 'offHand') {
    const main = h.character.equipment.mainHand;
    return !main || !w.data.items[main.itemId]?.twoHanded;
  }
  if (def.slot !== 'mainHand') return true;
  const voc = h.character.vocation;
  if (voc === 'sorcerer' || voc === 'druid') return def.weapon?.kind === 'wand'; // mago: só varinha/cajado
  if (h.character.vocation === 'paladin') return def.weapon?.kind === 'distance' && !!def.twoHanded; // só arcos
  return !def.twoHanded;
}

/** Valor do que a mochila renderia vendendo nas lojas (melhor preço de cada item). */
export function lootValue(w: World, h: HeroEntity): number {
  let total = 0;
  const reserved = new Set<string>();
  for (const st of h.character.inventory) {
    const def = st && w.data.items[st.itemId];
    // poções e a munição que ele mesmo usa não são "loot para vender"
    if (!st || !def || st.itemId.startsWith('training_') || def.type === 'potion') continue;
    const best = Math.max(
      0,
      ...Object.values(w.data.shops).map((s) => s.buys.find((o) => o.itemId === st.itemId)?.price ?? 0),
    );
    total += best * st.count;
    // (os materiais guardados para a forja não são dinheiro)
    if (def.type === 'loot' && !reserved.has(st.itemId)) {
      reserved.add(st.itemId);
      total -= best * Math.min(forgeReserve(w, h, st.itemId), countItem(h.character.inventory, st.itemId));
    }
  }
  return total;
}

/** Melhor upgrade à venda que o herói pode usar (o mais caro que cabe no orçamento), ou null. */
export function bestUpgrade(
  w: World,
  h: HeroEntity,
  budget: number,
  onlySlot?: string,
): { itemId: string; price: number; shopId: string } | null {
  let best: { itemId: string; price: number; shopId: string; gain: number } | null = null;
  // caveira vermelha depois de morrer (perdeu tudo): só o barato — no máximo 1/4 do que tem
  const cheap = redCautious(w, h);
  if (cheap) budget = Math.min(budget, Math.max(60, (h.character.gold + h.character.bankGold) * 0.25));
  for (const shop of Object.values(w.data.shops))
    for (const o of shop.sells) {
      const def = w.data.items[o.itemId];
      if (
        !def?.slot ||
        (onlySlot && def.slot !== onlySlot) ||
        !weaponFits(w, h, def) ||
        def.weapon?.training ||
        o.price > budget
      )
        continue;
      if (!isUpgrade(w.data, h.character, def)) continue;
      const cur = h.character.equipment[def.slot];
      const gain = valueFor(h, def) - (cur ? valueFor(h, w.data.items[cur.itemId]!) : 0);
      if (gain < 5) continue; // melhora irrelevante não vale a viagem nem o ouro
      // ganho por moeda, mas preço abaixo de 15% do orçamento conta como 15%: com dinheiro, a peça barata não leva
      // vantagem (antes um nível 35 que perdeu tudo comprava a clava de madeira de 25 de ouro com 8 mil no banco)
      const floor = cheap ? 1 : Math.max(1, budget * 0.15);
      if (!best || gain / Math.max(o.price, floor) > best.gain / Math.max(best.price, floor))
        best = { itemId: o.itemId, price: o.price, shopId: shop.id, gain };
    }
  return best;
}

/** Quanto o item vale PARA este herói: guerreiros quase não ligam para mana extra. */
export function valueFor(h: HeroEntity, def: ItemDef): number {
  const mage = h.character.vocation === 'sorcerer' || h.character.vocation === 'druid';
  const mana = (def.bonuses?.maxMana ?? 0) / 2;
  return itemScore(def) - (mage ? 0 : mana);
}

/** Equipa o que estiver na mochila e for melhor (ex.: item achado que agora já pode usar). */
export function equipBagUpgrades(w: World, h: HeroEntity): void {
  const c = h.character;
  for (let i = 0; i < c.inventory.length; i++) {
    const st = c.inventory[i];
    const def = st ? w.data.items[st.itemId] : undefined;
    if (!def?.slot || !weaponFits(w, h, def) || def.weapon?.training || !isUpgrade(w.data, c, def)) continue;
    const cur = c.equipment[def.slot];
    if (valueFor(h, def) - (cur ? valueFor(h, w.data.items[cur.itemId]!) : 0) < 5) continue;
    if (equipItem(w, i)) heroSay(w, h, 'upgrade', { item: def.name }, 0);
  }
}

/** Pode vender este item? Nunca poções, arma de treino nem equipamento melhor/que vai usar em breve. */
export function sellable(w: World, h: HeroEntity, itemId: string, includeDepot = false): boolean {
  const c = h.character;
  if (!(countItem(c.inventory, itemId) + (includeDepot ? countItem(c.depot, itemId) : 0)) || itemId.startsWith('training_')) return false;
  const def = w.data.items[itemId];
  // munição só é guardada por quem a usa (o Knight vende as flechas que caem dos goblins)
  if (!def || def.type === 'potion') return false;
  // guardado para evoluir uma peça na forja
  const keep = forgeReserve(w, h, itemId);
  if (keep && countItem(c.inventory, itemId) + (includeDepot ? countItem(c.depot, itemId) : 0) <= keep) return false;
  if (
    def.slot &&
    (def.minLevel ?? 1) > c.level &&
    (def.minLevel ?? 1) <= c.level + 3 &&
    isUsableLater(w, h, itemId)
  )
    return false;
  if (def.slot && isUpgrade(w.data, c, def)) return false;
  return true;
}

export function restoreMainWeapon(w: World, h: HeroEntity): void {
  const c = h.character;
  if (!c.equipment.mainHand?.itemId.startsWith('training_')) return;
  // volta para a melhor arma corpo a corpo da mochila
  const best = c.inventory
    .map((st, i) => ({ i, def: st ? w.data.items[st.itemId] : undefined }))
    .filter(
      (x) =>
        x.def?.weapon?.kind === 'melee' &&
        !x.def.weapon.training &&
        !x.def.twoHanded &&
        (x.def.minLevel ?? 1) <= c.level,
    )
    .sort((a, b) => itemScore(b.def!) - itemScore(a.def!))[0];
  if (best) equipItem(w, best.i);
  h.brain.mainWeapon = null;
}

/** Mochila ainda lotada depois da visita à vila (nada que a vila compre): joga fora o que vale menos. */
export function dropJunk(w: World, h: HeroEntity): void {
  const inv = h.character.inventory;
  for (let guard = 0; guard < 6 && freeSlots(inv) < 3; guard++) {
    let worst = -1;
    let worstValue = Infinity;
    inv.forEach((st, i) => {
      if (!st || !sellable(w, h, st.itemId)) return;
      const v = (w.data.items[st.itemId]?.value ?? 0) * st.count;
      if (v < worstValue) {
        worstValue = v;
        worst = i;
      }
    });
    if (worst < 0) return;
    removeAt(inv, worst, inv[worst]!.count);
  }
}

export function isUsableLater(w: World, h: HeroEntity, itemId: string): boolean {
  const def = w.data.items[itemId];
  return !!def && (!def.vocations || def.vocations.includes(h.character.vocation));
}

/** Ouro total (bolsa, banco e o loot da mochila). */
function wealthOf(w: World, h: HeroEntity): number {
  return h.character.gold + h.character.bankGold + lootValue(w, h) + escrowOf(w.market, h.character.id);
}

/**
 * Meta de equipamento: o melhor upgrade (ganho por ouro) que ele ainda não pode pagar, até 4x o que tem. Enquanto junta
 * para ele, não gasta em upgrade grande pelo caminho (ver upgradeBudget) e guarda mais no banco.
 */
export function updateGoal(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (w.now < b.nextGoalAt) return;
  b.nextGoalAt = w.now + 60000;
  if (b.goal) {
    const def = w.data.items[b.goal.itemId];
    if (!def || !isUpgrade(w.data, h.character, def)) b.goal = null;
    else return;
  }
  const money = wealthOf(w, h) - keepGold(w, h) - 40;
  const up = bestUpgrade(w, h, Math.max(0, money) * 2.5 + 150);
  if (!up || up.price <= money) return;
  b.goal = { itemId: up.itemId, price: up.price };
  heroSay(w, h, 'goal', { item: w.data.items[up.itemId]!.name, gold: up.price }, 0);
}

/** Orçamento de upgrade com a meta em vista: juntando para ela, só compra coisa pequena (até 8% do preço da meta). */
export function upgradeBudget(h: HeroEntity, budget: number): number {
  const g = h.brain.goal;
  if (!g || budget >= g.price) return budget;
  return Math.min(budget, g.price * 0.08);
}

/**
 * Melhor upgrade respeitando a meta: a meta primeiro (se der para pagar); juntando para ela, só coisa pequena — menos a
 * arma principal, que nunca espera (é o dano: atrasar a arma atrasa a caça inteira, e a meta junto).
 */
export function nextUpgrade(
  w: World,
  h: HeroEntity,
  budget: number,
): { itemId: string; price: number; shopId: string } | null {
  const goal = goalOffer(w, h, budget);
  if (goal) return goal;
  const g = h.brain.goal;
  const goalSlot = g ? w.data.items[g.itemId]?.slot : undefined;
  const weapon =
    g && budget < g.price && goalSlot !== 'mainHand' ? bestUpgrade(w, h, budget, 'mainHand') : null;
  return weapon ?? bestUpgrade(w, h, upgradeBudget(h, budget));
}

/** A meta à venda e dentro do orçamento: é a primeira compra (antes de qualquer outro upgrade). */
export function goalOffer(
  w: World,
  h: HeroEntity,
  budget: number,
): { itemId: string; price: number; shopId: string } | null {
  const g = h.brain.goal;
  if (!g || budget < g.price) return null;
  const def = w.data.items[g.itemId];
  if (!def || !isUpgrade(w.data, h.character, def)) return null;
  for (const shop of Object.values(w.data.shops)) {
    const o = shop.sells.find((x) => x.itemId === g.itemId);
    if (o && o.price <= budget) return { itemId: g.itemId, price: o.price, shopId: shop.id };
  }
  return null;
}
