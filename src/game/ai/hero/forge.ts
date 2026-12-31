// The hero at the forge: which worn piece to evolve, what to keep for it, and doing it when potions are paid for.
import { EQUIP_SLOTS, type EquipSlot } from '../../../domain/entities/definitions';
import { countItem } from '../../../domain/rules/inventory';
import { evolveRecipe, materialOwned, sacrificeOptions, type EvolveRecipe } from '../../../domain/rules/evolve';
import { evolveGear } from '../../economy/forgeService';
import type { HeroEntity, NpcEntity } from '../../entities/types';
import type { World } from '../../simulation/World';
import { keepGold } from './decide';
import { valueFor } from './gear';
import { supplyPlan } from './supplyPlan';
import { heroSay } from './voice';

/** Peça de nível muito abaixo do dele será trocada logo: não compensa evoluir. */
const OUTGROWN = 12;
/** Refaz o plano de tempos em tempos (as trocas de equipamento e os materiais mudam aos poucos). */
const REPLAN_MS = 90_000;

export const isForge = (npc: NpcEntity): boolean =>
  npc.def.dialog.some((p) => p.options.some((o) => o.action === 'openForge'));

/** Fração (0..1) dos materiais da receita que ele já tem. */
function progressOf(h: HeroEntity, r: EvolveRecipe): number {
  const parts = r.materials.map((m) => Math.min(1, materialOwned(h.character, m.itemId) / m.count));
  return parts.reduce((a, b) => a + b, 0) / Math.max(1, parts.length);
}

/** A peça vestida que mais compensa evoluir (ganho por ouro, preferindo a que está mais adiantada), ou null. */
function choosePiece(w: World, h: HeroEntity): { slot: EquipSlot; itemId: string } | null {
  const c = h.character;
  const goalSlot = h.brain.goal ? w.data.items[h.brain.goal.itemId]?.slot : undefined;
  let best: { slot: EquipSlot; itemId: string; score: number } | null = null;
  for (const slot of EQUIP_SLOTS) {
    const st = c.equipment[slot];
    const def = st && w.data.items[st.itemId];
    const r = st && evolveRecipe(w.data, st.itemId);
    if (!st || !def || !r || slot === goalSlot) continue; // (juntando para trocar esta peça: não investe nela)
    if ((def.itemLevel ?? def.minLevel ?? 1) < c.level - OUTGROWN) continue;
    // sem a peça Rara para fundir, a Épica fica para quando uma cair
    if (r.sacrificeLevel !== null && !sacrificeOptions(w.data, c, r, { from: 'slot', slot }).length) continue;
    const gain = valueFor(h, w.data.items[r.to]!) - valueFor(h, def);
    if (gain < 5) continue;
    const cost = r.gold + r.materials.reduce((s, m) => s + m.count * w.data.items[m.itemId]!.value, 0);
    // (o custo cresce ~10x a cada 30 níveis e o ganho não: a raiz não deixa só a peça mais barata ganhar)
    const score = (gain / Math.sqrt(cost)) * (0.35 + progressOf(h, r));
    if (!best || score > best.score) best = { slot, itemId: st.itemId, score };
  }
  return best ? { slot: best.slot, itemId: best.itemId } : null;
}

/** O plano atual da forja (a peça e a receita), refeito quando a peça mudou ou o prazo passou. */
export function forgePlan(w: World, h: HeroEntity): { slot: EquipSlot; recipe: EvolveRecipe } | null {
  const b = h.brain;
  const p = b.forge;
  const stale = p.plan && h.character.equipment[p.plan.slot]?.itemId !== p.plan.itemId;
  if (stale || w.now >= p.nextAt) {
    p.plan = choosePiece(w, h);
    p.nextAt = w.now + REPLAN_MS;
  }
  const recipe = p.plan && evolveRecipe(w.data, p.plan.itemId);
  return p.plan && recipe ? { slot: p.plan.slot, recipe } : null;
}

/** Unidades do item que ele guarda para a forja (materiais da receita e a peça Rara a fundir). */
export function forgeReserve(w: World, h: HeroEntity, itemId: string): number {
  const def = w.data.items[itemId];
  if (def?.type !== 'loot' && def?.quality !== 'rare') return 0;
  const plan = forgePlan(w, h);
  if (!plan) return 0;
  if (def.type === 'loot') return plan.recipe.materials.find((m) => m.itemId === itemId)?.count ?? 0;
  const ref = sacrificeOptions(w.data, h.character, plan.recipe, { from: 'slot', slot: plan.slot })[0];
  const st = ref && (ref.from === 'bag' ? h.character.inventory : h.character.depot)[ref.index];
  return st?.itemId === itemId ? 1 : 0;
}

/** Falta este material para a receita (a caça que o larga ganha preferência)? */
export function wantsMaterialFrom(w: World, h: HeroEntity, monsterId: string): boolean {
  const plan = forgePlan(w, h);
  const loot = w.data.monsters[monsterId]?.loot;
  if (!plan || !loot) return false;
  return plan.recipe.materials.some(
    (m) => materialOwned(h.character, m.itemId) < m.count && loot.some((l) => l.itemId === m.itemId),
  );
}

/** Tudo pronto para evoluir: materiais, e ouro que não faz falta às poções. */
export function forgeReady(w: World, h: HeroEntity): boolean {
  const plan = forgePlan(w, h);
  if (!plan) return false;
  const c = h.character;
  if (plan.recipe.materials.some((m) => materialOwned(c, m.itemId) < m.count)) return false;
  return c.gold + c.bankGold - keepGold(w, h) - supplyPlan(w, h).minCost >= plan.recipe.gold;
}

/** No ferreiro: evolui o que estiver pronto (até duas peças por visita). */
export function visitForge(w: World, h: HeroEntity, npc: NpcEntity): void {
  if (!isForge(npc)) return;
  for (let k = 0; k < 2 && forgeReady(w, h); k++) {
    const { slot, recipe } = forgePlan(w, h)!;
    w.ui.forge = { npcId: npc.id };
    const ok = evolveGear(w, { from: 'slot', slot });
    w.ui.forge = null;
    if (!ok) return;
    h.brain.forge.nextAt = 0; // escolhe a próxima peça
    h.brain.mood = Math.min(1, h.brain.mood + 0.3);
    heroSay(w, h, 'forge', { item: w.data.items[recipe.to]!.name }, 0);
  }
}

/** Quantas unidades da mochila ele pode vender (o que passa da reserva da forja). */
export function spareCount(w: World, h: HeroEntity, itemId: string): number {
  return Math.max(0, countItem(h.character.inventory, itemId) - forgeReserve(w, h, itemId));
}
