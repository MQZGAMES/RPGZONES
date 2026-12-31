// Training and conjuring in quiet moments.
import { freeSlots } from '../../../domain/rules/inventory';
import { canDrink } from '../../../domain/rules/potions';
import { spellManaCost } from '../../../domain/rules/spells';
import { chebyshev } from '../../../domain/value-objects/position';
import { monstersWithin } from '../../entities/monsterQuery';
import type { HeroEntity } from '../../entities/types';
import { equipItem } from '../../inventory/inventoryService';
import type { World } from '../../simulation/World';
import { isPz } from '../../world/GameMap';
import { restoreMainWeapon } from './gear';
import { hunt, startHunt } from './hunt';
import { engagedByMonsters } from './loot';
import { setMode, TRAINING_WEAPON } from './state';
import { healGoal, hpPct, manaGoal, manaStock, potionHeal } from './supplies';
import { tryCast } from './survival';
import { heroSay } from './voice';

export function startTraining(w: World, h: HeroEntity): void {
  const c = h.character;
  const idx = c.inventory.findIndex((s) => s?.itemId === TRAINING_WEAPON);
  if (idx < 0) return startHunt(w, h);
  h.brain.mainWeapon = c.equipment.mainHand?.itemId ?? null;
  equipItem(w, idx);
  h.brain.trainStart = { sword: c.skills.sword.level, shielding: c.skills.shielding.level };
  h.brain.quarry = 'slime';
  const spawn = w.map.spawns.find((s) => s.monsterId === 'slime');
  h.brain.spot = spawn ? { x: spawn.x, y: spawn.y } : null;
  setMode(w, h, 'train', (2 + w.rng.next() * 3) * 60000);
  heroSay(w, h, 'train', {}, 60000);
}

export function train(w: World, h: HeroEntity): void {
  const b = h.brain;
  const c = h.character;
  const gained = b.trainStart
    ? c.skills.sword.level - b.trainStart.sword + (c.skills.shielding.level - b.trainStart.shielding)
    : 0;
  if (w.now > b.modeUntil || gained >= 2 || hpPct(h) < 0.35) {
    restoreMainWeapon(w, h);
    heroSay(w, h, 'trainDone', { skill: 'Sword Fighting' }, 0);
    b.trainStart = null;
    return setMode(w, h, 'decide');
  }
  hunt(w, h, true);
}

/** Mana considerada cheia para o tempo ocioso. */
const FULL_MANA = 0.95;

const inTown = (w: World, h: HeroEntity): boolean => isPz(w.map, h.x, h.y) || !!w.map.city[h.y * w.map.width + h.x];
/** Tempo ocioso: na vila, ou fora dela sem criatura viva por perto (seguindo o grupo, esperando renascer, no caminho). */
const atEase = (w: World, h: HeroEntity): boolean =>
  inTown(w, h) || !monstersWithin(w, h, 8).some((m) => m.alive && chebyshev(m, h) <= 8);

/**
 * Sorcerer e Druid transformam mana em poções em dois casos: o estoque está baixo e a mana sobra, ou a mana está cheia
 * no tempo ocioso (cheia ela não regenera, então a poção sai de graça). Nunca com criatura em cima deles, e a mana que
 * fica cobre a próxima luta. Cavaleiro e Paladino não têm uso para a mana parada: guardam.
 */
export function conjurePotions(w: World, h: HeroEntity): void {
  const voc = h.character.vocation;
  if (voc !== 'sorcerer' && voc !== 'druid') return;
  if (h.targetId || engagedByMonsters(w, h) || freeSlots(h.character.inventory) < 3) return;
  const lacking =
    voc === 'sorcerer' ? manaStock(w, h) < manaGoal(w, h) : potionHeal(w, h) < healGoal(h, w.now);
  if (!lacking && (h.character.mana < h.stats.maxMana * FULL_MANA || !atEase(w, h))) return;
  // com o estoque em dia e fora da vila, só o que passa de 70%: a próxima criatura pode estar logo ali
  const reserve = lacking || inTown(w, h) ? 0.5 : 0.7;
  // a maior poção que ele já pode beber e criar sem passar da reserva
  const options = w.data.vocations[voc].spells
    .map((id) => w.data.spells[id]!)
    .filter(
      (sp) =>
        sp?.effect === 'conjure' &&
        canDrink(w.data.items[sp.conjure!.itemId], h.character.level) &&
        h.character.mana - spellManaCost(sp, h.character.level) >= h.stats.maxMana * reserve,
    )
    .sort((a, b) =>
      (w.data.items[b.conjure!.itemId]?.minLevel ?? 1) -
      (w.data.items[a.conjure!.itemId]?.minLevel ?? 1) || (b.tier ?? 1) - (a.tier ?? 1));
  for (const sp of options) if (tryCast(w, h, sp.id)) return;
}

/** Foco do Caçador (+100% de dano básico por 2 min): relança só quando o efeito está acabando (sem gastar mana à toa). */
export function keepFocus(w: World, h: HeroEntity): boolean {
  const buff = h.buffs.find((b) => b.kind === 'basicDamage');
  if (buff && buff.expiresAt - w.now > 10000) return false;
  return tryCast(w, h, 'hunters_focus');
}

/** Mantém a Corrida ativa (renova antes de acabar) enquanto segue ou persegue: usa sempre que possível. */
export function keepHaste(w: World, h: HeroEntity): void {
  const buff = h.buffs.find((b) => b.kind === 'haste');
  if (buff && buff.expiresAt - w.now > 4000) return;
  if (h.character.mana < h.stats.maxMana * 0.15) return;
  tryCast(w, h, 'haste');
}
