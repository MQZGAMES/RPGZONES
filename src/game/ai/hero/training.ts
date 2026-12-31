// Training and conjuring in quiet moments.
import type { SpellDef } from '../../../domain/entities/definitions';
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
import { hpPct, isBroke } from './supplies';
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

/** Mana considerada cheia: daqui para cima a regeneração se perde. */
const FULL_MANA = 0.95;
/** Bebeu poção de mana há menos que isto: a mana está curta, não sobra nada para criar. */
const MANA_SHORT_MS = 2 * 60000;
/** Sem atacar ninguém por este tempo (e fora da caça): está descansando. */
const RESTING_MS = 8000;
/** Mana que fica guardada: em descanso ela volta sozinha; na caça ou na PZ (onde não volta) fica mais. */
const RESTING_RESERVE = 0.6;
const BREW_RESERVE = 0.7;

const inTown = (w: World, h: HeroEntity): boolean => isPz(w.map, h.x, h.y) || !!w.map.city[h.y * w.map.width + h.x];
/** Tempo ocioso: na vila, ou fora dela sem criatura viva por perto (seguindo o grupo, esperando renascer, no caminho). */
const atEase = (w: World, h: HeroEntity): boolean =>
  inTown(w, h) || !monstersWithin(w, h, 8).some((m) => m.alive && chebyshev(m, h) <= 8);

/** Parado ou andando com o grupo, sem lutar, fora da PZ: a mana volta sozinha, então pode ir virando poção aos poucos. */
const resting = (w: World, h: HeroEntity): boolean =>
  h.brain.mode === 'follow' && !isPz(w.map, h.x, h.y) && w.now - h.lastAttackAt >= RESTING_MS;

/**
 * Sorcerer e Druid transformam em poções só a mana que SOBRA, para levar à próxima caça. Criar custa cerca de duas vezes
 * o que a poção devolve: quem cria e depois bebe para se recuperar sai perdendo.
 * - com o grupo, sem luta: uma poção sempre que a mana natural paga por ela (na PZ, onde a mana não volta, só a cheia);
 * - caçando sozinho: só com a mana cheia, e se a caça já dura uns minutos sem pedir poção de mana (presa fácil);
 * - na vila ou a caminho da caça: guarda, a primeira luta vai pedir;
 * - bebeu poção de mana há pouco: não cria nada.
 * Exceção: o Druid quase sem poção de vida e sem dinheiro cria mesmo assim, porque a vida dele depende disso.
 * Cavaleiro e Paladino não têm uso para a mana parada: guardam.
 */
export function conjurePotions(w: World, h: HeroEntity): void {
  const voc = h.character.vocation;
  if (voc !== 'sorcerer' && voc !== 'druid') return;
  if (h.targetId || engagedByMonsters(w, h) || freeSlots(h.character.inventory) < 3) return;
  const mana = h.character.mana;
  const max = h.stats.maxMana;
  const desperate = voc === 'druid' && isBroke(w, h);
  let reserve = 0.5;
  if (!desperate) {
    if (!atEase(w, h)) return;
    const lastDrink = h.brain.manaLog[h.brain.manaLog.length - 1]?.at ?? -Infinity;
    if (w.now - lastDrink < MANA_SHORT_MS) return;
    const { mode, huntStartedAt } = h.brain;
    if (mode !== 'follow' && !(mode === 'hunt' && w.now - huntStartedAt >= MANA_SHORT_MS)) return;
    const slow = resting(w, h);
    if (!slow && mana < max * FULL_MANA) return;
    reserve = slow ? RESTING_RESERVE : BREW_RESERVE;
  }
  // a maior poção que ele já pode beber e que cabe na folga de uma mana cheia (as grandes rendem mais por mana): se a
  // mana de agora ainda não paga, espera juntar em vez de criar uma menor
  const cost = (sp: SpellDef) => spellManaCost(sp, h.character.level);
  const best = w.data.vocations[voc].spells
    .map((id) => w.data.spells[id]!)
    .filter(
      (sp) =>
        sp?.effect === 'conjure' &&
        h.character.level >= sp.minLevel &&
        canDrink(w.data.items[sp.conjure!.itemId], h.character.level) &&
        max - cost(sp) >= max * reserve,
    )
    .sort((a, b) => (b.tier ?? 1) - (a.tier ?? 1))[0];
  if (best && mana - cost(best) >= max * reserve && tryCast(w, h, best.id)) h.brain.brewedAt = w.now;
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
