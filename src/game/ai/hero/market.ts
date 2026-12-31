// The hero as a trader: listings, bids, flips.
import type { ItemDef } from '../../../domain/entities/definitions';
import { withdrawItem } from '../../../domain/rules/depot';
import { capacityFor, countItem, freeSlots } from '../../../domain/rules/inventory';
import { isUpgrade } from '../../../domain/rules/itemPower';
import {
  collectParcels,
  marketable,
  offersFor,
  ownOffers,
  parcelUnits,
  priceGuide,
  shopPrices,
} from '../../../domain/rules/market';
import { bestPotionFor, canDrink, potionAmount, potionsByKind } from '../../../domain/rules/potions';
import { marketBuyNow, marketCancel, marketOffer, marketSellAll, marketSellNow } from '../../economy/marketService';
import { sellItem } from '../../economy/shopService';
import type { HeroEntity } from '../../entities/types';
import { equipItem } from '../../inventory/inventoryService';
import type { World } from '../../simulation/World';
import { pkNow } from '../../social/social';
import { keepGold } from './decide';
import { equipBagUpgrades, isUsableLater, sellable, upgradeBudget, valueFor, weaponFits } from './gear';
import { npcByShop } from './moves';
import { drinkable, healGoal, manaGoal, potionHeal, potionPrice, unarmed } from './supplies';
import { heroSay } from './voice';

/** Cap for surplus potion listings; equipment loot is listed in bulk. */
const HERO_MAX_LISTINGS = 4;

/** Ofertas de compra (metas de equipamento) abertas por herói. */
const HERO_MAX_BIDS = 2;

/** Equipamento barato (até este valor) não vale o anúncio: vai direto para a loja. */
const MARKET_MIN_VALUE = 150;

/** Sem baixar o preço por este tempo: depois, ~15% a menos a cada visita. */
const REPRICE_MS = 10 * 60000;

/** Piso de um anúncio: o que a loja paga (vender no mercado abaixo disso não compensa). */
function shopFloor(w: World, itemId: string): number {
  return shopPrices(w.data, itemId).buys ?? Math.round((w.data.items[itemId]?.value ?? 1) * 0.35);
}

/** Equipamento do loot que ele leva ao mercado em vez da loja: não vai usar e vale anunciar. */
function marketLoot(w: World, h: HeroEntity, itemId: string): boolean {
  const def = w.data.items[itemId];
  return !!def?.slot && marketable(def) && !def.weapon?.training && def.value >= MARKET_MIN_VALUE && sellable(w, h, itemId, true);
}

/**
 * Vale levar ao mercado (e não à loja)? Alguém já paga mais que a loja, ou o preço sugerido rende bem mais (40%+) que a
 * loja. O resto vai para a loja na hora (dinheiro parado em anúncio sem
 * comprador atrasa poções e equipamento).
 */
export function worthMarket(w: World, h: HeroEntity, itemId: string): boolean {
  if (!marketLoot(w, h, itemId)) return false;
  const c = h.character;
  const floor = shopFloor(w, itemId);
  const bid = offersFor(w.market, itemId, 'buy', c.id)[0];
  if (bid && bid.price > floor) return true;
  return priceGuide(w.data, w.market, itemId, c.id).sellSuggest >= floor * 1.4;
}

/** Há o que fazer no corretor nesta visita? (senão ele nem passa lá: o banco fica no outro lado da vila) */
export function marketErrands(w: World, h: HeroEntity): boolean {
  const c = h.character;
  const now = pkNow(w);
  if (parcelUnits(w.market, c.id) > 0) return true;
  if (c.depot.some((st) => st && wantsGear(w, h, w.data.items[st.itemId]))) return true;
  for (const o of ownOffers(w.market, c.id)) {
    if (o.side === 'sell' && now - o.at >= REPRICE_MS) return true;
    if (o.side === 'buy') {
      const ask = offersFor(w.market, o.itemId, 'sell', c.id)[0];
      const shop = shopPrices(w.data, o.itemId).sells;
      if (!wantsGear(w, h, w.data.items[o.itemId]) || (ask && ask.price <= o.price)) return true;
      if (shop !== null && c.gold + c.bankGold + o.price * o.count - keepGold(w, h) >= shop) return true;
    }
  }
  if ([...c.inventory, ...c.depot].some((st) => st && worthMarket(w, h, st.itemId))) return true;
  // revenda à loja com lucro garantido (anúncio abaixo do que a loja paga)
  if (flipBudget(w, h) > 0 && flipDeals(w, h).length) return true;
  const money = marketMoney(w, h);
  for (const o of w.market.offers) {
    if (o.side !== 'sell' || o.ownerId === c.id) continue;
    const def = w.data.items[o.itemId];
    const shop = shopPrices(w.data, o.itemId).sells;
    if (shop !== null && o.price > shop) continue;
    if (def?.type === 'potion' && canDrink(def, c.level) && potionHeal(w, h) < healGoal(h, w.now)) return true;
    if (wantsGear(w, h, def) && o.price <= money) return true;
  }
  const g = h.brain.goal;
  const shop = g ? shopPrices(w.data, g.itemId).sells : null;
  return (
    !!g &&
    (shop === null || c.gold + c.bankGold - keepGold(w, h) < shop) &&
    !ownOffers(w.market, c.id).some((o) => o.side === 'buy' && o.itemId === g.itemId) &&
    marketMoney(w, h) * 0.6 >= g.price * 0.45
  );
}

/** Ganho (para ele) de trocar o equipado pelo item. */
function gainOf(w: World, h: HeroEntity, def: ItemDef): number {
  const cur = def.slot ? h.character.equipment[def.slot] : undefined;
  return valueFor(h, def) - (cur ? valueFor(h, w.data.items[cur.itemId]!) : 0);
}

/** Serve como upgrade de equipamento para ele agora? */
function wantsGear(w: World, h: HeroEntity, def: ItemDef | undefined): boolean {
  if (!def?.slot || def.weapon?.training || !weaponFits(w, h, def) || !isUpgrade(w.data, h.character, def)) return false;
  return gainOf(w, h, def) >= 5 || (def.slot === 'mainHand' && unarmed(h));
}

/** Ouro livre para o mercado: bolsa + banco, menos o que ele guarda e o estoque de poções que ainda falta comprar. */
function marketMoney(w: World, h: HeroEntity): number {
  const c = h.character;
  const potions = potionHeal(w, h) < healGoal(h, w.now) * 0.6 ? potionPrice(w) * 10 : 0;
  return c.gold + c.bankGold - keepGold(w, h) - 40 - potions;
}

/** Garante, na visita atual à vila, a parada na loja que vende o item (para comprá-lo como upgrade). */
function shopStepFor(w: World, h: HeroEntity, itemId: string): void {
  const shop = Object.values(w.data.shops).find((s) => s.sells.some((o) => o.itemId === itemId));
  const npc = shop && npcByShop(w, shop.id);
  if (!npc) return;
  const step = h.brain.town.find((st) => st.kind === 'shop' && st.npcId === npc.id);
  if (step && step.kind === 'shop') step.upgrades = true;
  else h.brain.town.push({ kind: 'shop', npcId: npc.id, upgrades: true });
}

/**
 * Etapa do mercado na vila (antes das lojas). Os heróis preferem negociar aqui:
 * 1. recebem as compras que chegaram (e já equipam/guardam na mochila o que serve);
 * 2. cuidam das próprias ofertas (baixam o preço do que não vende; cancelam a compra que perdeu o sentido);
 * 3. vendem o equipamento do loot para quem já quer comprar (se pagar mais que a loja) ou anunciam;
 * 4. compram poções do nível deles pelo menor preço (nunca acima da loja) e anunciam as pequenas que sobraram;
 * 5. compram upgrades à venda que cabem no orçamento;
 * 6. o que precisam para evoluir e não acharam: deixam uma oferta de compra dizendo quanto pagam — e seguem com o que
 *    têm (ou com algo mais fraco da loja) até a oferta fechar.
 * Os materiais de criaturas ficam para as lojas (o mercado não os aceita).
 */
export function marketing(w: World, h: HeroEntity): void {
  const c = h.character;
  const now = pkNow(w);
  // 1) compras que chegaram por oferta (mochila ou depósito) e o que estava guardado e agora serve
  collectParcels(w.data, w.market, c);
  for (let i = 0; i < c.depot.length; i++) {
    const st = c.depot[i];
    const def = st ? w.data.items[st.itemId] : undefined;
    if (!st || !def) continue;
    const useful = wantsGear(w, h, def) || (def.type === 'potion' && canDrink(def, c.level));
    if (useful && freeSlots(c.inventory) > 1) withdrawItem(w.data, c, i);
  }
  equipBagUpgrades(w, h);
  // 2) as próprias ofertas
  for (const o of ownOffers(w.market, c.id)) {
    const def = w.data.items[o.itemId];
    if (o.side === 'buy') {
      const shop = shopPrices(w.data, o.itemId).sells;
      const ask = offersFor(w.market, o.itemId, 'sell', c.id)[0];
      if (!wantsGear(w, h, def)) marketCancel(w, o.id);
      // alguém anuncia pelo preço da oferta (ou menos): solta o ouro reservado e compra já (passo 5)
      else if (ask && ask.price <= o.price) marketCancel(w, o.id);
      // já dá para comprar na loja (contando o ouro reservado): cancela e garante a parada na loja
      else if (shop !== null && c.gold + c.bankGold + o.price * o.count - keepGold(w, h) >= shop) {
        marketCancel(w, o.id);
        shopStepFor(w, h, o.itemId);
      }
      continue;
    }
    const floor = shopFloor(w, o.itemId);
    const age = now - o.at;
    if (age < REPRICE_MS) continue;
    if (o.price <= Math.ceil(floor * 1.15)) {
      // ninguém quis nem perto do preço da loja: retira (volta para a mochila; a loja compra)
      if (age >= REPRICE_MS * 2) marketCancel(w, o.id);
      continue;
    }
    // não vendeu: baixa ~15% (sem ir abaixo do que a loja paga)
    const price = Math.max(floor + 1, Math.round(o.price * 0.85));
    if (marketCancel(w, o.id)) marketOffer(w, 'sell', o.itemId, o.count, price);
  }
  // 3) equipamento do loot: para quem já quer comprar (pagando mais que a loja) ou anuncia o que rende bem mais que a
  // loja (o resto vai para a loja)
  const toList: string[] = [];
  const lootIds = new Set([...c.inventory, ...c.depot].filter((st) => st && worthMarket(w, h, st.itemId)).map((st) => st!.itemId));
  for (const id of lootIds) {
    const floor = shopFloor(w, id);
    const bid = offersFor(w.market, id, 'buy', c.id)[0];
    if (bid && bid.price > floor) marketSellNow(w, id, countItem(c.inventory, id) + countItem(c.depot, id), floor + 1);
    const left = countItem(c.inventory, id) + countItem(c.depot, id);
    if (!left) continue;
    const g = priceGuide(w.data, w.market, id, c.id);
    if (g.sellSuggest < floor * 1.4) continue;
    toList.push(id);
  }
  if (toList.length && marketSellAll(w, toList)) {
    const id = toList[0]!;
    heroSay(w, h, 'tradeSell', { item: w.data.items[id]?.name ?? id, gold: priceGuide(w.data, w.market, id, c.id).sellSuggest }, 3 * 60000);
  }
  let listings = ownOffers(w.market, c.id).filter((o) => o.side === 'sell').length;
  // 4) poções: do nível dele, pelo menor preço (nunca acima da loja); anuncia as pequenas que sobraram
  for (const kind of ['heal', 'mana'] as const) {
    const best = bestPotionFor(w.data, c.level, kind);
    if (!best) continue;
    const goal = kind === 'heal' ? healGoal(h, w.now) : manaGoal(w, h);
    if (!goal) continue;
    const bestAmt = potionAmount(best, kind);
    for (const def of potionsByKind(w.data, kind).reverse()) {
      if (!canDrink(def, c.level) || potionAmount(def, kind) < bestAmt * 0.5) continue;
      const missing = goal - goodStock(w, h, kind, bestAmt);
      const shop = shopPrices(w.data, def.id).sells;
      const ask = offersFor(w.market, def.id, 'sell', c.id)[0];
      if (missing <= 0 || !ask || shop === null || ask.price > shop) continue;
      const qty = Math.min(Math.ceil(missing / potionAmount(def, kind)), Math.floor(Math.max(0, marketMoney(w, h) + potionPrice(w) * 10) / ask.price), 60);
      if (qty > 0) marketBuyNow(w, def.id, qty, shop);
    }
    if (goodStock(w, h, kind, bestAmt) < goal * 0.8 || listings >= HERO_MAX_LISTINGS) continue;
    for (const def of potionsByKind(w.data, kind)) {
      if (potionAmount(def, kind) >= bestAmt * 0.5) continue;
      const keep = kind === 'heal' && def.id === 'potion_health' ? 3 : 0;
      const n = countItem(c.inventory, def.id) - keep;
      if (n <= 0) continue;
      const shop = shopPrices(w.data, def.id);
      const g = priceGuide(w.data, w.market, def.id, c.id);
      // um pouco abaixo da loja (quem compra economiza) e acima do que a loja paga de volta
      const price = Math.max((shop.buys ?? 1) + 1, Math.min(Math.round((shop.sells ?? def.value) * 0.85), g.sellSuggest));
      if (marketOffer(w, 'sell', def.id, n, price)) listings++;
    }
  }
  // 5) upgrades à venda: o maior ganho por ouro que o orçamento paga (a arma nunca espera; a meta tem prioridade)
  for (let k = 0; k < 3; k++) {
    const money = marketMoney(w, h);
    let pick: { id: string; price: number; score: number } | null = null;
    for (const id of new Set(w.market.offers.filter((o) => o.side === 'sell' && o.ownerId !== c.id).map((o) => o.itemId))) {
      const def = w.data.items[id];
      if (!def || !wantsGear(w, h, def)) continue;
      const ask = offersFor(w.market, id, 'sell', c.id)[0]!;
      const shop = shopPrices(w.data, id).sells;
      if (shop !== null && ask.price > shop) continue; // mais caro que a loja: compra lá
      const isGoal = h.brain.goal?.itemId === id;
      const budget = isGoal || def.slot === 'mainHand' ? money : upgradeBudget(h, money);
      if (ask.price > budget) continue;
      const score = (gainOf(w, h, def) + (isGoal ? 1000 : 0)) / ask.price;
      if (!pick || score > pick.score) pick = { id, price: ask.price, score };
    }
    if (!pick || !marketBuyNow(w, pick.id, 1, pick.price)) break;
    const bi = c.inventory.findIndex((st) => st?.itemId === pick!.id);
    if (bi >= 0 && equipItem(w, bi)) heroSay(w, h, 'upgrade', { item: w.data.items[pick.id]!.name }, 0);
    if (h.brain.goal?.itemId === pick.id) h.brain.goal = null;
  }
  // 6) o que precisa para evoluir e não achou: oferta de compra (quanto ele paga), sem prender o ouro das poções
  // (se já dá para comprar na loja, a loja resolve hoje)
  const bids = ownOffers(w.market, c.id).filter((o) => o.side === 'buy');
  const target = h.brain.goal ? w.data.items[h.brain.goal.itemId] : undefined;
  const targetShop = target ? shopPrices(w.data, target.id).sells : null;
  const affordable = targetShop !== null && c.gold + c.bankGold - keepGold(w, h) >= targetShop;
  if (target && affordable) shopStepFor(w, h, target.id);
  if (target && !affordable && wantsGear(w, h, target) && bids.length < HERO_MAX_BIDS) {
    const g = priceGuide(w.data, w.market, target.id, c.id);
    const shop = targetShop;
    // preço justo: abaixo da loja (quem vende ganha mais que vendendo à loja) e perto do que o mercado pratica
    const fair = Math.max(shopFloor(w, target.id) + 1, Math.min(shop !== null ? Math.round(shop * 0.8) : g.ref, g.ref));
    const cap = Math.floor(Math.max(0, marketMoney(w, h)) * 0.6);
    const price = Math.min(fair, cap);
    const mine = bids.find((o) => o.itemId === target.id);
    if (price >= fair * 0.6 && (!mine || mine.price < price * 0.9)) {
      if (mine) marketCancel(w, mine.id);
      if (marketOffer(w, 'buy', target.id, 1, price)) heroSay(w, h, 'tradeBuy', { item: target.name, gold: price }, 3 * 60000);
    }
  }
  // 7) revenda: o que os outros anunciaram abaixo do que a loja paga vai para a loja nesta mesma visita (lucro)
  flipTrades(w, h);
}

/** Margem mínima da revenda à loja: 12% acima do que pagou no mercado (e ao menos 2 de ouro por unidade). */
const FLIP_MARGIN = 0.12;

const FLIP_MIN_GOLD = 2;

/** Teto que vale pagar no mercado para revender à loja com lucro (null = a loja não compra). */
function flipCap(w: World, itemId: string): number | null {
  const pays = shopPrices(w.data, itemId).buys;
  if (pays === null) return null;
  const cap = Math.min(Math.floor(pays / (1 + FLIP_MARGIN)), pays - FLIP_MIN_GOLD);
  return cap >= 1 ? cap : null;
}

/** Anúncios dos outros abaixo do que a loja paga (lucro garantido revendendo na loja), do maior lucro por unidade. */
function flipDeals(w: World, h: HeroEntity): { itemId: string; cap: number; gain: number }[] {
  const seen = new Map<string, { itemId: string; cap: number; gain: number }>();
  for (const o of w.market.offers) {
    if (o.side !== 'sell' || o.ownerId === h.character.id || seen.has(o.itemId)) continue;
    // poções ele bebe (não revende); equipamento que serve para ele também não vai para a loja
    const def = w.data.items[o.itemId];
    if (!def || def.type === 'potion' || (def.slot && (isUpgrade(w.data, h.character, def) || isUsableLater(w, h, o.itemId)))) continue;
    const cap = flipCap(w, o.itemId);
    const ask = offersFor(w.market, o.itemId, 'sell', h.character.id)[0];
    if (cap === null || !ask || ask.price > cap) continue;
    seen.set(o.itemId, { itemId: o.itemId, cap, gain: (shopPrices(w.data, o.itemId).buys ?? 0) - ask.price });
  }
  return [...seen.values()].sort((a, b) => b.gain - a.gain);
}

/** Parte do ouro livre que ele põe em revenda: o comerciante aposta mais; ninguém usa o dinheiro das poções. */
function flipBudget(w: World, h: HeroEntity): number {
  const share = h.brain.session?.style === 'merchant' ? 0.7 : 0.3;
  return Math.floor(Math.max(0, marketMoney(w, h)) * share);
}

/** Garante, nesta visita à vila, a parada na loja que compra o item (revenda). */
function sellStepFor(w: World, h: HeroEntity, itemId: string): void {
  const shop = Object.values(w.data.shops)
    .filter((s) => s.buys.some((o) => o.itemId === itemId))
    .sort(
      (a, b) =>
        (b.buys.find((o) => o.itemId === itemId)?.price ?? 0) - (a.buys.find((o) => o.itemId === itemId)?.price ?? 0),
    )[0];
  const npc = shop && npcByShop(w, shop.id);
  if (!npc || h.brain.town.some((st) => st.kind === 'shop' && st.npcId === npc.id)) return;
  h.brain.town.push({ kind: 'shop', npcId: npc.id });
}

/**
 * Revenda: compra no mercado o que os outros anunciaram abaixo do que a loja paga e leva à loja na mesma visita
 * (lucro = o que a loja paga − o que pagou). Limitada ao orçamento de revenda e ao espaço livre na mochila (guarda 3).
 */
function flipTrades(w: World, h: HeroEntity): void {
  let budget = flipBudget(w, h);
  for (const deal of flipDeals(w, h)) {
    if (budget <= 0) break;
    const ask = offersFor(w.market, deal.itemId, 'sell', h.character.id)[0];
    if (!ask || ask.price > deal.cap) continue;
    const room = capacityFor(w.data, h.character.inventory, deal.itemId) - (freeSlots(h.character.inventory) <= 3 ? Infinity : 0);
    const qty = Math.min(Math.floor(budget / ask.price), Math.max(0, room), 200);
    if (qty <= 0) continue;
    const before = countItem(h.character.inventory, deal.itemId);
    if (!marketBuyNow(w, deal.itemId, qty, deal.cap)) continue;
    const got = countItem(h.character.inventory, deal.itemId) - before;
    budget -= got * ask.price;
    h.brain.flipped = (h.brain.flipped ?? 0) + got;
    sellStepFor(w, h, deal.itemId);
    heroSay(w, h, 'tradeBuy', { item: w.data.items[deal.itemId]?.name ?? deal.itemId, gold: ask.price }, 3 * 60000);
  }
}

/** Estoque (vida ou mana) só das poções que recuperam pelo menos metade da do tamanho dele. */
export function goodStock(w: World, h: HeroEntity, kind: 'heal' | 'mana', size: number): number {
  return h.character.inventory.reduce((sum, st) => {
    const use = st && drinkable(w, h, st.itemId);
    const v = use?.[kind] ?? 0;
    return st && v >= size * 0.5 && !use?.[kind === 'heal' ? 'mana' : 'heal'] ? sum + v * st.count : sum;
  }, 0);
}

/**
 * Com o estoque da poção do nível dele em dia, vende as poções bem menores que sobraram na mochila (curam menos da
 * metade da dele: só ocupam espaço e gole). Fica com algumas para emergência e para dar aos colegas.
 */
export function sellSmallPotions(w: World, h: HeroEntity, shop: { buys: readonly { itemId: string; price: number }[] }): void {
  const c = h.character;
  for (const kind of ['heal', 'mana'] as const) {
    const best = bestPotionFor(w.data, c.level, kind);
    if (!best) continue;
    const bestAmt = potionAmount(best, kind);
    const goal = kind === 'heal' ? healGoal(h, w.now) : manaGoal(w, h);
    if (!goal || countItem(c.inventory, best.id) * bestAmt < goal * 0.8) continue;
    for (const def of potionsByKind(w.data, kind)) {
      if (def.id === best.id || potionAmount(def, kind) >= bestAmt * 0.5) continue;
      const keep = kind === 'heal' && def.id === 'potion_health' ? 3 : 0;
      const n = countItem(c.inventory, def.id) - keep;
      if (n > 0 && shop.buys.some((o) => o.itemId === def.id)) sellItem(w, def.id, n);
    }
  }
}
