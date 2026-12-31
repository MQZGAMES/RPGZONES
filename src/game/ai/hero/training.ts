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

/**
 * Sorcerer e Druid transformam o excesso de mana em poções fortes (custo: 4× o que a poção recupera) quando o estoque
 * está baixo, ninguém está batendo neles e a mana sobra (a mana restante cobre as próximas lutas).
 */
export function conjurePotions(w: World, h: HeroEntity): void {
  const voc = h.character.vocation;
  if (voc !== 'sorcerer' && voc !== 'druid') return;
  if (h.targetId || engagedByMonsters(w, h) || freeSlots(h.character.inventory) < 3) return;
  const lacking =
    voc === 'sorcerer' ? manaStock(w, h) < manaGoal(w, h) : potionHeal(w, h) < healGoal(h, w.now);
  if (!lacking) return;
  // a maior poção que ele já pode beber e criar sem deixar a mana abaixo da metade
  const options = w.data.vocations[voc].spells
    .map((id) => w.data.spells[id]!)
    .filter(
      (sp) =>
        sp?.effect === 'conjure' &&
        canDrink(w.data.items[sp.conjure!.itemId], h.character.level) &&
        h.character.mana - spellManaCost(sp, h.character.level) >= h.stats.maxMana * 0.5,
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

/**
 * Tempo ocioso útil: mana cheia, ninguém por perto e nada para fazer (seguindo o grupo parado, esperando a presa
 * renascer): gasta a mana que sobra em magia de cura/Corrida, que treina o nível mágico (a mana volta sozinha).
 */
export function idleTraining(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (w.now < b.nextIdleTrainAt) return;
  b.nextIdleTrainAt = w.now + 3000;
  if (b.mode !== 'follow') return; // na caça a mana cheia é para a próxima luta (medido: gastar antes de puxar piorava)
  if (h.targetId || engagedByMonsters(w, h) || isPz(w.map, h.x, h.y)) return;
  if (h.character.mana < h.stats.maxMana * 0.95) return;
  if (monstersWithin(w, h, 8).some((m) => m.alive && m.targetId && chebyshev(m, h) <= 8)) return;
  if (!tryCast(w, h, 'light_heal')) tryCast(w, h, 'haste');
}
