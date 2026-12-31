// The town visit: planning the errands, selling, shopping, banking.
import { freeSlots } from '../../../domain/rules/inventory';
import { countItem } from '../../../domain/rules/inventory';
import { offersFor, shopPrices } from '../../../domain/rules/market';
import { bestPotionFor, potionAmount } from '../../../domain/rules/potions';
import { chebyshev } from '../../../domain/value-objects/position';
import { bankGold } from '../../economy/depotService';
import { buyItem, sellItem } from '../../economy/shopService';
import type { HeroEntity } from '../../entities/types';
import { chooseDialogOption, interactWith } from '../../interaction/interaction';
import { equipItem } from '../../inventory/inventoryService';
import { isMoving } from '../../movement/movement';
import { closeNpcWindows, type World } from '../../simulation/World';
import { partyOf } from '../../social/social';
import { isRanged } from '../heroRoles';
import { keepGold } from './decide';
import { forgeReady, isForge, spareCount, visitForge } from './forge';
import { bestUpgrade, dropJunk, goalOffer, lootValue, nextUpgrade, sellable } from './gear';
import { startHunt } from './hunt';
import { goodStock, marketErrands, marketing, sellSmallPotions, worthMarket } from './market';
import { distOf, goTo, inTown, nearestShopNpc, npcByAction, npcByShop, sellsPotions } from './moves';
import { announceTrip, tripReason } from './partyTrips';
import { type HeroMode, setMode, type TownStep, TRAINING_WEAPON } from './state';
import {
  drinkMana,
  healGoal,
  hpPct,
  LOW_POTIONS,
  manaGoal,
  manaRestockCost,
  manaStock,
  pickManaPotion,
  pickPotionOffer,
  potionHeal,
  potionOffers,
  potionPrice,
  potionsOf,
  savingForGoal,
  unarmed,
} from './supplies';
import { potionCost, supplyPlan } from './supplyPlan';
import { startTraining } from './training';
import { heroSay } from './voice';

/** Poções de um tipo por compra (o estoque de uma caça inteira). */
const MAX_BUY = 80;

/** Há o que resolver numa passada pela vila (loot para vender, ouro para guardar, poções ou itens para comprar)? */
export function townErrands(w: World, h: HeroEntity): boolean {
  const c = h.character;
  if (w.now < h.brain.nextTownAt) return false;
  const spendable = c.gold + c.bankGold + lootValue(w, h);
  // (coisa pequena espera: cada parada de um segura o grupo inteiro na cidade)
  if (lootValue(w, h) >= 400 + c.level * 120 || freeSlots(c.inventory) < 8) return true;
  if (potionHeal(w, h) < healGoal(h, w.now) * 0.5 && spendable >= potionPrice(w) * 8) return true;
  if (manaGoal(w, h) && manaStock(w, h) < manaGoal(w, h) * 0.5 && spendable >= 540) return true;
  return !!bestUpgrade(w, h, c.gold + c.bankGold - keepGold(w, h) - 40 - supplyPlan(w, h).minCost);
}

export function planTown(w: World, h: HeroEntity, only?: TownStep[], then: HeroMode = 'decide', heal = false): void {
  const c = h.character;
  const steps: TownStep[] = [];
  // em grupo e fora da cidade: ninguém vai embora calado (o motivo é visto antes de a viagem mexer nos prazos)
  const reason = partyOf(w, h.id) && !inTown(w, h) ? (only ? 'resolver uma coisa rápida' : tripReason(w, h)) : null;
  if (only) steps.push(...only);
  else {
    const earn = lootValue(w, h);
    const price = potionPrice(w);
    // poções vêm antes de equipamento: o dinheiro do estoque mínimo fica reservado (ver supplyPlan)
    const noWeapon = unarmed(h);
    const potReserve = noWeapon ? 0 : supplyPlan(w, h).minCost;
    const budget = c.gold + earn + c.bankGold - keepGold(w, h) - 40 - potReserve;
    // sem arma (morte de caveira vermelha): a arma é a primeira compra, com o que houver, antes de poções e armaduras
    const up =
      (noWeapon && bestUpgrade(w, h, c.gold + earn + c.bankGold - 15, 'mainHand')) ||
      nextUpgrade(w, h, budget);
    const wantPotions =
      potionHeal(w, h) < healGoal(h, w.now) * 0.75 && c.gold + earn + c.bankGold >= price * 4;
    // a viagem acontece numa vila só: a da loja do upgrade que ele quer ou, sem upgrade, a mais perto de onde está
    const anchorNpc = (up && npcByShop(w, up.shopId)) || nearestShopNpc(w, h);
    const anchor = anchorNpc ? { x: anchorNpc.x, y: anchorNpc.y } : { x: h.x, y: h.y };
    h.brain.townAnchor = anchor;
    h.brain.townFrom = { x: h.x, y: h.y };
    for (const shop of Object.values(w.data.shops)) {
      const npc = npcByShop(w, shop.id);
      if (!npc || chebyshev(npc, h.brain.townAnchor ?? anchor) > 45) continue;
      const sells = shop.buys.some((o) => sellable(w, h, o.itemId));
      const wantMana =
        !!manaGoal(w, h) && manaStock(w, h) < manaGoal(w, h) * 0.5 && c.gold + earn + c.bankGold >= 45 * 4;
      const potions = (wantPotions || wantMana) && sellsPotions(w, shop);
      const upgrades = !!up && up.shopId === shop.id;
      const forge = isForge(npc) && forgeReady(w, h);
      if (sells || potions || upgrades || forge)
        steps.push({ kind: 'shop', npcId: npc.id, buyPotions: potions, upgrades });
    }
    // caminho mais curto entre as paradas (a partir de onde está)
    let from = { x: h.x, y: h.y };
    const ordered: TownStep[] = [];
    const pending = [...steps];
    while (pending.length) {
      pending.sort((a, b2) => distOf(w, a, from, anchor) - distOf(w, b2, from, anchor));
      const next = pending.shift()!;
      ordered.push(next);
      const n = next.kind === 'shop' ? w.npcs.get(next.npcId) : undefined;
      if (n) from = { x: n.x, y: n.y };
    }
    // o alquimista primeiro: com o dinheiro na mão, as poções não perdem para o equipamento
    const rank = (s: TownStep) =>
      s.kind === 'shop' && s.upgrades && noWeapon ? 2 : s.kind === 'shop' && s.buyPotions ? 1 : 0;
    ordered.sort((a, b2) => rank(b2) - rank(a));
    steps.length = 0;
    steps.push(...ordered);
    // o mercado antes de tudo (os heróis preferem negociar lá: equipamento e poções) e, no mesmo prédio, o banco:
    // acerta a bolsa de uma vez — guarda o excedente ou saca o que as lojas vão pedir (upgrade, estoque de poções)
    const needBank = noWeapon
      ? c.gold + earn < (up?.price ?? 0) + price * 10
      : !!up && c.gold + earn - 30 < up.price;
    // com PK ligado guarda quase tudo (quem morre no PK deixa parte do ouro da bolsa no chão)
    const bankAbove = w.social.pvp ? 30 : 150 + c.level * 8 + h.hero.temperament.greed * 60;
    const market = !!npcByAction(w, 'openMarket', anchor) && marketErrands(w, h);
    const withdraw = c.bankGold > 0 && (needBank || ((wantPotions || !!manaGoal(w, h)) && c.gold + earn < price * 14));
    const bank = withdraw || c.gold + earn - keepGold(w, h) > bankAbove;
    // mercado e banco ficam no mesmo prédio: entram juntos na rota (o mercado antes do banco), antes das lojas se for
    // preciso sacar para as compras; senão na ordem do caminho mais curto. Se o prédio ficar para o fim, as lojas não
    // vendem o que vai ao mercado nem compram o upgrade mais barato lá (ver shopping).
    const bankStops: TownStep[] = [
      ...(market ? [{ kind: 'market' } as TownStep] : []),
      ...(bank ? [{ kind: 'bank', op: 'settle' } as TownStep] : []),
    ];
    if (bankStops.length) {
      const bankNpc = npcByAction(w, 'openDepot', anchor);
      const from = { x: h.x, y: h.y };
      const dBank = bankNpc ? chebyshev(bankNpc, from) : 0;
      const at = withdraw ? 0 : steps.findIndex((st) => distOf(w, st, from, anchor) > dBank);
      steps.splice(at < 0 ? steps.length : at, 0, ...bankStops);
    }
    // não volta à vila só por causa de upgrade nos próximos minutos
    h.brain.nextUpgradeTripAt = w.now + 15 * 60000;
    // ferido e sem poções: a bênção (grátis, no templo) vem primeiro
    // (a bênção só cura vida e a ida ao sacerdote custa tempo de caça: só vale com a vida bem baixa)
    if (hpPct(h) < 0.65 || (heal && hpPct(h) < 0.8)) steps.unshift({ kind: 'heal' });
    if (!steps.length) {
      h.brain.nextTownAt = w.now + 2 * 60000; // nada a resolver: não repete a ida
      if (then === 'follow') return setMode(w, h, 'follow');
      startHunt(w, h);
      return;
    }
  }
  if (reason) announceTrip(w, h, reason, potionsOf(w, h) <= LOW_POTIONS ? 'restockGo' : undefined);
  h.brain.town = steps;
  h.brain.quarry = null;
  h.brain.townStartedAt = w.now;
  setMode(w, h, 'town');
  h.brain.modeUntil = 0;
  h.brain.after = then;
}

export function town(w: World, h: HeroEntity): void {
  const b = h.brain;
  // a visita inteira tem limite: resolve rápido e volta a caçar (o que faltou fica para a próxima)
  // a visita inteira tem limite (somado ao tempo da viagem, que pode cruzar o mapa)
  const trip = b.townAnchor ? chebyshev(b.townAnchor, b.townFrom ?? h) * 500 : 0;
  // (decide rápido: o que não deu para resolver em ~45 s fica para a próxima — parado na vila não sobe nível)
  if (b.town.length && w.now - b.townStartedAt > 45000 + trip) b.town.length = 0;
  const step = b.town[0];
  if (!step) {
    // área protegida não recupera mana: quem vive dela bebe poção de mana antes de sair para caçar (se acabou de criar
    // poção com a mana que sobrava, não: ela volta sozinha no caminho)
    const brewed = w.now - (b.brewedAt ?? -Infinity) < 3 * 60000 && h.character.mana >= h.stats.maxMana * 0.5;
    if (!brewed && manaGoal(w, h) && h.character.mana < h.stats.maxMana * 0.7 && w.now - b.stepStartedAt < 20000) {
      const idx = pickManaPotion(w, h);
      if (idx >= 0) {
        drinkMana(w, h, idx);
        return;
      }
    }
    b.nextTownAt = w.now + (manaGoal(w, h) ? 5 : 7) * 60000;
    b.prepare = false;
    dropJunk(w, h);
    closeNpcWindows(w);
    w.ui.dialog = null;
    const after = b.after;
    b.after = 'decide';
    if (after === 'train') return startTraining(w, h);
    if (after === 'decide') return startHunt(w, h); // terminou a vila: direto para a caça
    return setMode(w, h, 'decide');
  }
  // pequena pausa entre uma parada e outra (olhando a loja, conferindo a mochila)
  if (w.now < b.human.pauseUntil) return;
  const done = () => {
    b.human.pauseUntil = w.now + 400 + w.rng.next() * 1100;
    b.failures = 0;
    b.town.shift();
    b.stepStartedAt = w.now;
    closeNpcWindows(w);
    w.ui.dialog = null;
  };
  // cada etapa tem um limite de tempo (caminho bloqueado, NPC ocupado...)
  if (w.now - b.stepStartedAt > 18000 + (b.stepStartedAt === b.townStartedAt ? trip : 0)) return done();
  const npc =
    step.kind === 'shop'
      ? w.npcs.get(step.npcId)
      : step.kind === 'bank'
        ? npcByAction(w, 'openDepot', step.local ? h : (b.townAnchor ?? h))
        : step.kind === 'market'
          ? npcByAction(w, 'openMarket', b.townAnchor ?? h)
          : npcByAction(w, 'heal', b.townAnchor ?? h);
  if (!npc) return done();
  const action =
    step.kind === 'shop' ? 'openShop' : step.kind === 'bank' ? 'openDepot' : step.kind === 'market' ? 'openMarket' : 'heal';
  // 1) chegar e abrir o diálogo; 2) escolher a opção; 3) negociar
  const opened =
    step.kind === 'shop'
      ? w.ui.shop?.npcId === npc.id
      : step.kind === 'bank'
        ? w.ui.depot?.npcId === npc.id
        : step.kind === 'market'
          ? w.ui.market?.npcId === npc.id
          : false;
  if (!opened) {
    if (w.ui.dialog?.npcId === npc.id) {
      const idx =
        npc.def.dialog
          .find((p) => p.id === w.ui.dialog!.pageId)
          ?.options.findIndex((o) => o.action === action) ?? -1;
      if (idx < 0) return done();
      chooseDialogOption(w, idx);
      if (step.kind === 'heal') return done();
      return;
    }
    if (!w.ui.pending && !isMoving(h, w.now) && !h.path?.length) {
      // longe (ex.: voltando das ruínas): primeiro atravessa o mapa até a frente do NPC
      if (chebyshev(npc, h) > 10) return goTo(w, h, npc.x, npc.y + 2, 150000);
      interactWith(w, { kind: 'npc', id: npc.id });
      // sem caminho até o NPC: desiste desta etapa depois de algumas tentativas
      if (!w.ui.pending && !w.ui.dialog && ++b.failures >= 2) return done();
    }
    return;
  }
  if (step.kind === 'shop') shopping(w, h, step);
  else if (step.kind === 'bank') banking(w, h, step.op, step.amount);
  else if (step.kind === 'market') marketing(w, h);
  done();
}

export function shopping(w: World, h: HeroEntity, step: Extract<TownStep, { kind: 'shop' }>): void {
  const c = h.character;
  const shop = w.data.shops[w.ui.shop!.shopId]!;
  // vende o loot (nunca poções nem a arma de treino) — o que outra loja desta viagem paga mais fica para ela
  const later = h.brain.town
    .slice(1)
    .flatMap((st) => (st.kind === 'shop' ? [w.data.shops[w.npcs.get(st.npcId)?.def.shopId ?? '']] : []))
    .filter((x): x is NonNullable<typeof x> => !!x);
  let earned = 0;
  const marketAhead = h.brain.town.slice(1).some((st) => st.kind === 'market');
  for (const o of shop.buys) {
    const n = spareCount(w, h, o.itemId); // (sem os materiais que ele junta para a forja)
    if (!n || !sellable(w, h, o.itemId)) continue;
    if (marketAhead && worthMarket(w, h, o.itemId)) continue; // vai ser anunciado no mercado
    if (later.some((sh) => (sh.buys.find((b2) => b2.itemId === o.itemId)?.price ?? 0) > o.price)) continue;
    const before = c.gold;
    if (sellItem(w, o.itemId, n)) earned += c.gold - before;
  }
  if (earned > 0 && w.rng.chance(0.35)) heroSay(w, h, 'sell', { gold: earned }, 5 * 60000);
  if (step.trainingWeapon && countItem(c.inventory, TRAINING_WEAPON) === 0) buyItem(w, TRAINING_WEAPON, 1);
  // sem arma: a arma vem antes das poções (com o ouro do banco, se precisar)
  if (unarmed(h)) {
    const need = bestUpgrade(w, h, c.gold + c.bankGold - 5, 'mainHand');
    const here = need && shop.sells.some((o) => o.itemId === need.itemId);
    if (need && here && buyItem(w, need.itemId, 1)) {
      const idx = c.inventory.findIndex((st) => st?.itemId === need.itemId);
      if (idx >= 0 && equipItem(w, idx)) heroSay(w, h, 'upgrade', { item: w.data.items[need.itemId]!.name }, 0);
    }
  }
  // sem arma e ela é vendida em outra loja da rota: não gasta aqui o ouro dela em poções
  const weaponElsewhere =
    unarmed(h) &&
    (() => {
      const need = bestUpgrade(w, h, c.gold + c.bankGold - 5, 'mainHand');
      return !!need && !shop.sells.some((o) => o.itemId === need.itemId);
    })();
  if (step.buyPotions && !weaponElsewhere) {
    const plan = supplyPlan(w, h);
    const healMinCost = potionCost(w, c.level, 'heal', plan.heal.min - plan.heal.have);
    // mana primeiro para os magos (é o dano deles); os demais gastam menos nisso
    const manaOffers = potionOffers(w, shop, 'mana', h);
    const manaOffer = pickPotionOffer(w, manaOffers, h.stats.maxMana * 0.5);
    if (manaOffer && manaGoal(w, h)) {
      const per = w.data.items[manaOffer.itemId]?.use?.mana ?? 60;
      // recomeçando sem equipamento (perdeu tudo numa morte): a armadura vem antes de um estoque grande de mana
      const regearing = Object.values(c.equipment).filter(Boolean).length < 4;
      const mage = isRanged(c.vocation) && c.vocation !== 'paladin' && !regearing;
      // o mínimo de vida primeiro; do que sobra, a mana leva a parte dela
      const forMana = Math.max(c.gold * (mage ? 0.4 : 0.1), (c.gold - healMinCost) * (mage ? 0.75 : 0.35));
      // o que falta em poções do tamanho dele (as pequenas que sobraram serão vendidas)
      const qty = Math.min(
        Math.ceil((manaGoal(w, h) - goodStock(w, h, 'mana', per)) / per),
        Math.floor(forMana / manaOffer.price),
        MAX_BUY,
      );
      if (qty > 0 && buyItem(w, manaOffer.itemId, qty)) heroSay(w, h, 'buy', {}, 5 * 60000);
    }
    const healOffers = potionOffers(w, shop, 'heal', h);
    const basic = healOffers[0]; // a mais barata: tapa-buraco
    // a do nível dele: a mais forte que ainda cura "pouco por vez" (sem desperdiçar a cura com a vida quase cheia)
    const great = pickPotionOffer(w, healOffers, h.stats.maxHealth * 0.7);
    if (basic) {
      let missing = healGoal(h, w.now) - potionHeal(w, h);
      // guarda algo para o upgrade planejado, mas só com o estoque mínimo já pago
      const room = c.gold + c.bankGold - keepGold(w, h) - 40 - healMinCost;
      const reserve = c.gold > healMinCost && bestUpgrade(w, h, room) ? Math.min((c.gold - healMinCost) * 0.4, c.gold * 0.25) : 10;
      let budget = Math.min(
        c.gold - reserve,
        Math.max(Math.min(3, Math.floor(c.gold / basic.price)) * basic.price, c.gold * 0.85),
      );
      let bought = false;
      // a poção do nível dele primeiro (cura bem mais por gole); a pequena só completa o estoque
      const greatHeal = great ? (w.data.items[great.itemId]?.use?.heal ?? 160) : 0;
      // (conta só o estoque das poções do tamanho dele: com ouro, troca as pequenas pelas do nível)
      const missingGood = healGoal(h, w.now) - goodStock(w, h, 'heal', greatHeal);
      if (great && great.itemId !== basic.itemId && h.stats.maxHealth >= 180 && missingGood > 0) {
        const qty = Math.min(
          Math.floor((missingGood * 0.85) / greatHeal),
          Math.floor((budget * 0.75) / great.price),
        );
        if (qty > 0 && buyItem(w, great.itemId, qty)) {
          missing -= qty * greatHeal;
          budget -= qty * great.price;
          bought = true;
        }
      }
      const qty = Math.min(
        Math.ceil(missing / (w.data.items[basic.itemId]?.use?.heal ?? 70)),
        Math.floor(budget / basic.price),
        MAX_BUY,
      );
      if (qty > 0 && buyItem(w, basic.itemId, qty)) bought = true;
      if (bought) heroSay(w, h, 'buy', {}, 5 * 60000);
    }
    sellSmallPotions(w, h, shop);
  }
  if (step.upgrades) {
    for (let i = 0; i < 3; i++) {
      // sem arma: compra a melhor que o bolso paga, sem reservar nada para poções
      const reserve = unarmed(h) ? 0 : supplyPlan(w, h).minCost;
      const goal = goalOffer(w, h, c.gold - 30 - reserve);
      const up =
        (unarmed(h) && bestUpgrade(w, h, c.gold - 5, 'mainHand')) || nextUpgrade(w, h, c.gold - 30 - reserve);
      if (!up || up.shopId !== shop.id) break;
      // mais barato no mercado (e o mercado ainda está na rota): compra lá
      const ask = offersFor(w.market, up.itemId, 'sell', c.id)[0];
      if (marketAhead && ask && ask.price <= up.price) break;
      if (!buyItem(w, up.itemId, 1)) break;
      const idx = c.inventory.findIndex((s) => s?.itemId === up.itemId);
      if (idx >= 0 && equipItem(w, idx)) {
        h.brain.mood = Math.min(1, h.brain.mood + 0.3);
        heroSay(w, h, 'upgrade', { item: w.data.items[up.itemId]!.name }, 0);
      }
      if (goal && up.itemId === goal.itemId) {
        // meta cumprida: escolhe a próxima na próxima decisão
        h.brain.goal = null;
        h.brain.nextGoalAt = 0;
      }
      if (savingForGoal(h)) break; // juntando para a meta: no máximo uma compra pequena por viagem
    }
  }
  // com as poções pagas, o ferreiro evolui a peça planejada
  const smith = w.npcs.get(step.npcId);
  if (smith) visitForge(w, h, smith);
}

function banking(w: World, h: HeroEntity, op: 'withdraw' | 'deposit' | 'settle', ticket?: number): void {
  const c = h.character;
  if (op === 'withdraw' && ticket) {
    // saque para uma finalidade exata
    if (ticket > 0) bankGold(w, 'withdraw', Math.min(ticket, c.bankGold));
    return;
  }
  // mercado e banco no mesmo prédio, antes das lojas: a bolsa fica com o que as lojas vão pedir; o resto vai para o banco
  const purse = shopPurse(w, h);
  if (op === 'withdraw' || (op === 'settle' && c.gold < purse)) {
    if (purse > c.gold) bankGold(w, 'withdraw', Math.min(purse - c.gold, c.bankGold));
    return;
  }
  // guarda o excedente, sem mexer no dinheiro das compras desta visita (senão saca de novo na próxima)
  const reserve = Math.max(keepGold(w, h), op === 'settle' ? purse : 0);
  const surplus = c.gold - reserve;
  // juntando para a meta de equipamento: guarda mais
  const saving = h.brain.goal ? 0.3 : 0;
  const savings =
    c.gold > potionPrice(w) * 30
      ? Math.floor((c.gold - reserve) * Math.min(0.9, 0.3 + h.hero.temperament.greed * 0.2 + saving))
      : 0;
  const amount = Math.max(surplus, savings);
  if (amount >= 20 && bankGold(w, 'deposit', amount)) heroSay(w, h, 'bank', {}, 8 * 60000);
}

/**
 * Ouro que a bolsa precisa ter para as compras das lojas: completar o estoque de cura e de mana (com a poção do nível
 * dele) e o upgrade planejado; sem arma, a arma. (O banco fica no começo da visita: o depósito não pode levar o
 * dinheiro das poções.)
 */
function shopPurse(w: World, h: HeroEntity): number {
  const c = h.character;
  const room = c.gold + c.bankGold - keepGold(w, h) - 40;
  const up = nextUpgrade(w, h, room);
  const best = bestPotionFor(w.data, c.level, 'heal');
  const missing = Math.max(0, healGoal(h, w.now) - potionHeal(w, h));
  const perHeal = best ? (shopPrices(w.data, best.id).sells ?? potionPrice(w)) / Math.max(1, potionAmount(best, 'heal')) : 0.6;
  const potions = Math.ceil(missing * perHeal * 1.1);
  // quem vive de mana (Sorcerer/Druid) também leva o ouro do estoque de mana: uma ida só, em vez de uma a cada 3 minutos
  const mana = manaGoal(w, h) ? Math.round(manaRestockCost(w, h) * 1.1) : 0;
  let purse = Math.max(up ? up.price + 40 : 0, potions + mana);
  if (unarmed(h)) {
    // sem arma: o preço da melhor arma que o saldo paga mais um estoque de poções
    const wp = bestUpgrade(w, h, c.gold + c.bankGold - 15, 'mainHand');
    if (wp) purse = Math.max(purse, wp.price + potionPrice(w) * 10);
  }
  return purse;
}
