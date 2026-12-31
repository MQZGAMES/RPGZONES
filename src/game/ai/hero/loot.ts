// Picking up loot without dying for it.
import { countItem, freeSlots, removeAt } from '../../../domain/rules/inventory';
import { chebyshev } from '../../../domain/value-objects/position';
import { monstersOn } from '../../entities/monsterQuery';
import type { HeroEntity } from '../../entities/types';
import { LOOT_RANGE } from '../../interaction/interaction';
import { takeAllNearbyLoot } from '../../inventory/inventoryService';
import { isMoving } from '../../movement/movement';
import type { World } from '../../simulation/World';
import { personaOf } from '../heroTactics';
import { equipBagUpgrades, sellable } from './gear';
import { goTo } from './moves';
import { hpPct } from './supplies';
import { heroSay } from './voice';

/** Distância (tiles) em que o herói enxerga loot no chão (a tela toda). */
export const LOOT_SCAN = 10;

/**
 * Este saco é dele para pegar? Nunca o item que alguém jogou no chão nem o saco de morte de outro personagem (do
 * jogador, de colega de grupo ou de outro herói): só o próprio saco — ou o de quem ele está caçando no PK.
 */
export function heroMayLoot(_w: World, _h: HeroEntity, l: { ownerId?: string; dropped?: boolean }): boolean {
  // o saco de morte é de quem pegar primeiro (em qualquer modo): o dono tenta recuperar, mas todos podem levar
  return !l.dropped;
}

/** A pilha que menos vale na mochila (entre as que ele venderia): a primeira a sair para dar lugar a loot melhor. */
function cheapestStack(w: World, h: HeroEntity): { i: number; value: number } | null {
  let best: { i: number; value: number } | null = null;
  h.character.inventory.forEach((st, i) => {
    if (!st || !sellable(w, h, st.itemId)) return;
    const value = (w.data.items[st.itemId]?.value ?? 0) * st.count;
    if (!best || value < best.value) best = { i, value };
  });
  return best;
}

/** Valor da pilha mais valiosa do saco (o que vale trocar por lixo da mochila cheia). */
function bestInBag(w: World, bag: { items: readonly { itemId: string; count: number }[] }): number {
  return Math.max(0, ...bag.items.map((st) => (w.data.items[st.itemId]?.value ?? 0) * st.count));
}

/** Mochila cheia e o saco tem algo que vale bem mais que o lixo dela? (larga o lixo e pega o que vale) */
function worthSwapping(
  w: World,
  h: HeroEntity,
  bag: { items: readonly { itemId: string; count: number }[] },
): boolean {
  const cheap = cheapestStack(w, h);
  return !!cheap && bestInBag(w, bag) >= Math.max(20, cheap.value * 2);
}

/** Saco de loot mais próximo na tela, se ainda couber alguma coisa na mochila (ou se vale trocar lixo por ele). */
export function nearestLoot(w: World, h: HeroEntity): { x: number; y: number } | undefined {
  if (freeSlots(h.character.inventory) <= 0)
    return [...w.lootBags.values()]
      .filter((l) => chebyshev(l, h) <= LOOT_SCAN && heroMayLoot(w, h, l) && worthSwapping(w, h, l))
      .sort((a, c) => chebyshev(a, h) - chebyshev(c, h))[0];
  const scan = LOOT_SCAN + personaOf(h.hero.temperament).lootScan; // o ganancioso enxerga (e busca) mais longe
  return [...w.lootBags.values()]
    .filter((l) => chebyshev(l, h) <= scan && heroMayLoot(w, h, l))
    .sort((a, c) => chebyshev(a, h) - chebyshev(c, h))[0];
}

/** Algum monstro está batendo (ou prestes a bater) no herói? Aí lutar e sobreviver vêm antes do loot. */
export function engagedByMonsters(w: World, h: HeroEntity): boolean {
  return monstersOn(w, h.id).some((m) => chebyshev(m, h) <= 2);
}

/**
 * Com um alvo selecionado: se não há ninguém batendo nele e o saco está mais perto que a criatura, vai pegá-lo
 * no caminho (as duas coisas ao mesmo tempo); se alguém encosta, larga o loot e luta.
 */
export function chaseLoot(w: World, h: HeroEntity, target: { x: number; y: number }): void {
  const bag = nearestLoot(w, h);
  if (!bag || chebyshev(bag, h) <= LOOT_RANGE) return;
  if (engagedByMonsters(w, h) || hpPct(h) < 0.45) {
    // luta/sobrevivência primeiro: abandona a caminhada até o loot
    if (
      h.path?.length &&
      h.pathGoal &&
      [...w.lootBags.values()].some((l) => l.x === h.pathGoal!.x && l.y === h.pathGoal!.y)
    ) {
      h.path = null;
      h.pathGoal = null;
    }
    return;
  }
  if (chebyshev(bag, h) > chebyshev(target, h) + 2) return; // a criatura está bem mais perto: ataca primeiro
  if (!isMoving(h, w.now) && !h.path?.length) goTo(w, h, bag.x, bag.y);
}

/**
 * Pega o loot que já está ao alcance sem largar a luta: chamar `takeAllNearbyLoot` aqui permite
 * ao herói recolher o que caiu enquanto continua atacando a criatura.
 */
export function collectLootWhileFighting(w: World, h: HeroEntity): void {
  const bags = [...w.lootBags.values()].filter((l) => chebyshev(l, h) <= LOOT_RANGE && heroMayLoot(w, h, l));
  if (!bags.length) return;
  // mochila cheia: larga o que vale menos se o saco tem coisa bem melhor (valor por espaço na mochila)
  if (freeSlots(h.character.inventory) <= 0) {
    const swap = bags.find((l) => worthSwapping(w, h, l));
    const cheap = swap && cheapestStack(w, h);
    if (!cheap) return;
    removeAt(h.character.inventory, cheap.i, h.character.inventory[cheap.i]!.count);
  }
  const before = new Map(
    h.character.inventory
      .filter(Boolean)
      .map((s) => [s!.itemId, countItem(h.character.inventory, s!.itemId)]),
  );
  takeAllNearbyLoot(w, (bag) => heroMayLoot(w, h, bag));
  w.ui.lootId = null;
  equipBagUpgrades(w, h);
  for (const st of h.character.inventory) {
    if (!st) continue;
    const def = w.data.items[st.itemId];
    if (
      def &&
      def.value >= 300 &&
      (before.get(st.itemId) ?? 0) < countItem(h.character.inventory, st.itemId)
    ) {
      h.brain.mood = Math.min(1, h.brain.mood + 0.4);
      heroSay(w, h, 'rareLoot', { item: def.name }, 0);
    }
  }
}
