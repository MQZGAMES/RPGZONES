// Helping the group in a fight: healing, taunting, luring, sharing potions.
import { addItem, removeAt } from '../../../domain/rules/inventory';
import { chebyshev } from '../../../domain/value-objects/position';
import { aggro, currentTarget, hasLineOfSight, setTarget } from '../../combat/combat';
import { monstersWithin } from '../../entities/monsterQuery';
import type { HeroEntity, MonsterEntity, PlayerEntity } from '../../entities/types';
import type { World } from '../../simulation/World';
import { actorById, partyOf, sameParty } from '../../social/social';
import { isPz } from '../../world/GameMap';
import { engagedOrJoining, fightMargin, monstersNear } from '../heroThreat';
import { groupLeader, loyalToHuman } from './group';
import { goTo } from './moves';
import { needMargin } from './quarry';
import { hpPct, potionsOf, wellStocked } from './supplies';
import { tryCast } from './survival';
import { keepHaste } from './training';
import { affinityOf, changeAffinity, heroSay } from './voice';

/** Ajuda o jogador humano quando um monstro o ataca por perto (comportamento de bom companheiro). */
export function helpHuman(w: World, h: HeroEntity): void {
  const human = w.human;
  if (human.dead || chebyshev(human, h) > 8 || affinityOf(h, human.id) < -0.2) return;
  const threat = monstersWithin(w, h, 7).find(
    (m) => m.alive && m.targetId === human.id && chebyshev(m, h) <= 7,
  );
  if (!threat || h.targetId === threat.id) return;
  if (!currentTarget(w) || w.rng.chance(h.hero.temperament.bravery * 0.5)) {
    setTarget(w, threat.id);
    heroSay(w, h, 'help', { player: human.character.name }, 30000);
    changeAffinity(h, human.id, 0.02);
  }
}

/**
 * Em grupo, o herói não larga o time para caçar o monstro mais próximo: ele só luta quando a ameaça
 * é real (monstro atacando alguém do grupo) ou quando o alvo já está ao alcance. Caçar longe do líder
 * separates o grupo e ninguém mais ajuda ninguém.
 */
export function keepWithGroup(w: World, h: HeroEntity): void {
  const leader = groupLeader(w, h) ?? w.human;
  const members = nearbyPartyMembers(w, h, PARTY_SUPPORT_RANGE);
  // o herói já pegou um alvo que o grupo está combatendo: pode ir pra cima dele
  const t = currentTarget(w);
  if (t && (members.some((m) => m.targetId === t.id) || t.targetId === leader.id)) return;
  // alvo de quem está longe do grupo: larga o alvo e volta para perto do líder
  if (t && chebyshev(t, leader) > BAIT_LEADER_RANGE) {
    setTarget(w, null);
  }
}

/** Membros do grupo (vivo, por perto) do herói — inclui o jogador humano. */
function nearbyPartyMembers(w: World, h: HeroEntity, radius: number): PlayerEntity[] {
  const party = partyOf(w, h.id);
  if (!party) return [];
  return party.members
    .map((id) => actorById(w, id))
    .filter((m): m is PlayerEntity => !!m && !m.dead && chebyshev(m, h) <= radius);
}

/**
 * Papel de suporte do herói em grupo: cura os colegas feridos (com a magia de cura do grupo),
 * dá poção de vida a quem está morrendo e bebe poção de mana quando precisa.
 * Roda antes da decisão de combate: quem está lutando precisa estar de pé.
 */
export function supportParty(w: World, h: HeroEntity): void {
  // o Druid alcança o grupo a até 12 tiles com a Cura Intensa; os demais cuidam de quem está do lado
  const members = nearbyPartyMembers(w, h, h.character.vocation === 'druid' ? 10 : PARTY_SUPPORT_RANGE);
  if (members.length < 2) return;
  // triagem: quem corre mais risco (pouca vida e mais criaturas batendo nele) é atendido primeiro
  const ranked = members
    .map((m) => {
      const pct = m.character.health / Math.max(1, m.stats.maxHealth);
      const hitters = monstersWithin(w, m, 3).filter(
        (x) => x.alive && x.targetId === m.id && chebyshev(x, m) <= 3,
      ).length;
      return { m, pct, hitters, risk: 1 - pct + hitters * 0.12 };
    })
    .sort((a, c) => c.risk - a.risk);
  const top = ranked[0]!;
  // o Druid é a cura do time: mantém todos com a vida saudável (cura com 70%, ou 80% com 2+ criaturas batendo, ou
  // quando 2+ colegas estão abaixo de 85% — a Cura Intensa pega todos de uma vez); os demais só socorrem com 60%
  const druid = h.character.vocation === 'druid';
  const hurt = ranked.filter((r) => r.pct < 0.85).length;
  // no seu grupo a cura é a prioridade: cura mais cedo (quem apanha com 85%, qualquer um com 75%)
  const loyal = druid && loyalToHuman(w, h);
  const needs = loyal
    ? top.pct < 0.75 || (top.pct < 0.85 && top.hitters >= 1) || hurt >= 2
    : druid
    ? top.pct < 0.7 || (top.pct < 0.8 && top.hitters >= 2) || hurt >= 2
    : top.pct < 0.6 || (top.pct < 0.75 && top.hitters >= 2);
  if (needs) {
    if (tryCast(w, h, 'sap_blessing')) {
      if (top.m.id !== h.id) heroSay(w, h, 'healAlly', { player: top.m.character.name }, 25000);
      return;
    }
    if (top.m.id === h.id && tryCast(w, h, 'light_heal')) return;
  }
  // poção de vida para o colega em estado crítico
  if (top.m.id !== h.id && top.pct < 0.3 && potionsOf(w, h) >= 2 && w.now >= h.brain.nextGiftAt)
    giftPotionTo(w, h, top.m);
}

/** Dá uma poção de vida da mochila para um colega de grupo. */
function giftPotionTo(w: World, h: HeroEntity, mate: PlayerEntity): void {
  const idx = h.character.inventory.findIndex((st) => st?.itemId === 'potion_health');
  if (idx < 0) return;
  if (addItem(w.data, mate.character.inventory, 'potion_health', 1) !== 1) return;
  removeAt(h.character.inventory, idx, 1);
  h.brain.nextGiftAt = w.now + 45000;
  changeAffinity(h, mate.id, 0.05);
  heroSay(w, h, 'gift', { player: mate.character.name }, 0);
  mate.scope.events.emit('message', { text: `${h.character.name} te deu uma Poção de Vida.`, kind: 'loot' });
  mate.scope.events.emit('itemsChanged', {});
}

/** Alcance em que o herói cuida dos colegas de grupo. */
const PARTY_SUPPORT_RANGE = 6;

/**
 * Isca: quando um monstro persegue ou ataca um colega do grupo, o herói chama a atenção dele
 * (ataca o monstro e usa a magia de área que puxa a atenção) para o colega poder recuar e se curar.
 * A isca só vale para monstros perto do grupo: o herói não larga o time para persegui-lo longe.
 * Retorna true quando o herói assumiu a isca (o turno dele é o de puxar o monstro).
 */
export function baitMonsters(w: World, h: HeroEntity, tank = false): boolean {
  const leader = groupLeader(w, h) ?? h;
  const members = nearbyPartyMembers(w, h, BAIT_RANGE);
  // (o tanque do seu grupo protege o time sempre; os outros só com poção de sobra)
  if (!members.length || (!tank && !wellStocked(w, h))) return false;
  // monstro que está perseguindo ou atacando um colega (e não o próprio herói), perto do grupo; atiradores primeiro
  const threat = monstersWithin(w, h, BAIT_RANGE)
    .filter(
      (m) =>
        m.alive &&
        m.targetId &&
        m.targetId !== h.id &&
        members.some((mate) => mate.id === m.targetId) &&
        chebyshev(m, h) <= BAIT_RANGE &&
        chebyshev(m, leader) <= BAIT_LEADER_RANGE,
    )
    .sort(
      (a, c) =>
        (c.def.attack.kind === 'ranged' ? 1 : 0) - (a.def.attack.kind === 'ranged' ? 1 : 0) ||
        chebyshev(a, h) - chebyshev(c, h),
    )[0];
  if (!threat) return false;
  // chama a atenção: o Grito de Guerra (raio 5) vira as criaturas por perto para o herói
  if (chebyshev(threat, h) <= 4) {
    if (tryCast(w, h, 'war_cry')) return true;
  }
  if (!currentTarget(w) || currentTarget(w)?.id !== threat.id) setTarget(w, threat.id);
  // o herói fica entre o monstro e o colega: é ele que leva a pancada
  if (chebyshev(threat, h) > 1) goTo(w, h, threat.x, threat.y);
  return true;
}

/** No modo lurar: até onde (do líder) o grupo ainda ataca o que o tanque trouxe. */
export const LURE_GROUP_RANGE = 9;

/** Alcance da tela: o tanque puxa as criaturas que estão até aqui. */
const LURE_SCREEN = 9;

/**
 * Modo "lurar": o tanque puxa as criaturas paradas da tela (as que a régua diz que o grupo aguenta de uma vez) e vai
 * ao encontro do grupo, no espaço de onde os de longe (Paladin, Sorcerer, Druid) atacam também. Retorna true se agiu.
 */
export function lureTick(w: World, h: HeroEntity, party: NonNullable<ReturnType<typeof partyOf>>): boolean {
  const b = h.brain;
  const mates = party.members
    .map((id) => actorById(w, id))
    .filter((a): a is PlayerEntity => !!a && !a.dead && a.id !== h.id && chebyshev(a, h) <= 14);
  // depois de puxar: volta para o meio do grupo e espera as criaturas chegarem
  if (w.now < b.lurePostUntil) {
    if (mates.length) {
      const cx = Math.round(mates.reduce((s, m) => s + m.x, 0) / mates.length);
      const cy = Math.round(mates.reduce((s, m) => s + m.y, 0) / mates.length);
      if (chebyshev({ x: cx, y: cy }, h) > 1) {
        keepHaste(w, h);
        goTo(w, h, cx, cy, 20000, 1);
      }
    }
    return true;
  }
  if (w.now < b.nextLureAt || hpPct(h) < 0.7 || isPz(w.map, h.x, h.y) || !wellStocked(w, h)) return false; // tanque sem poção não lura
  if (mates.some((m) => m.character.health / Math.max(1, m.stats.maxHealth) < 0.5)) return false; // time ferido: nada de puxar mais
  const members = party.members;
  // ainda tem criatura batendo no grupo: primeiro termina essa leva (a última, já quase morta, não segura a próxima:
  // a nova leva chega enquanto ela cai — o grupo não fica parado esperando)
  const left = monstersWithin(w, h, 14).filter(
    (m) => m.alive && m.targetId && members.includes(m.targetId) && chebyshev(m, h) <= 14,
  );
  if (left.length > 1 || (left.length === 1 && left[0]!.hp > left[0]!.def.health * 0.4)) return false;
  const idle = monstersWithin(w, h, LURE_SCREEN)
    .filter((m) => m.alive && !m.targetId && !isPz(w.map, m.x, m.y) && chebyshev(m, h) <= LURE_SCREEN)
    .sort((a, c) => chebyshev(a, h) - chebyshev(c, h));
  if (!idle.length) return false;
  // leva o máximo que a régua aprova (o grupo todo divide o dano): vai somando da mais perto para a mais longe
  const chosen: MonsterEntity[] = [];
  for (const m of idle) {
    const trial = [...new Set([...chosen, m, ...monstersNear(w, m, 2)])];
    if (chosen.length >= 8 || fightMargin(w, h, trial) < needMargin(w, h)) break;
    chosen.push(...trial.filter((t) => !chosen.includes(t) && !t.targetId));
  }
  b.nextLureAt = w.now + (chosen.length ? 8000 : 3000);
  if (!chosen.length) return false;
  for (const m of chosen) aggro(w, m, h.id);
  b.lurePostUntil = w.now + 5000;
  heroSay(w, h, 'lure', {}, 30000);
  return true;
}

/** Alcance em que o Knight puxa criaturas ainda paradas para o grupo. */
const LURE_RANGE = 7;

/**
 * Papel de tanque em grupo: com o time inteiro sem alvo e saudável, o Knight ataca a criatura ociosa mais
 * próxima (perto do líder) para trazê-la até o grupo — quem leva as pancadas é ele, não os colegas frágeis.
 */
export function lureMonsters(w: World, h: HeroEntity, leader: PlayerEntity): boolean {
  const stocked = leader.id === w.human.id ? potionsOf(w, h) > 0 : wellStocked(w, h);
  if (h.character.vocation !== 'knight' || hpPct(h) < 0.7 || isPz(w.map, h.x, h.y) || !stocked) return false;
  if (leader.character.health / Math.max(1, leader.stats.maxHealth) < 0.5) return false; // time ferido: nada de puxar mais
  const target = monstersWithin(w, h, LURE_RANGE)
    .filter(
      (m) =>
        m.alive &&
        !m.targetId &&
        !isPz(w.map, m.x, m.y) &&
        chebyshev(m, h) <= LURE_RANGE &&
        chebyshev(m, leader) <= LURE_RANGE + 1 &&
        hasLineOfSight(w, h, m),
    )
    .sort((a, c) => chebyshev(a, h) - chebyshev(c, h))[0];
  if (!target) return false;
  // só puxa para o grupo o que ele segura sozinho (com os vizinhos que viriam junto)
  if (
    fightMargin(w, h, [target, ...monstersNear(w, target, 3), ...engagedOrJoining(w, h)]) < needMargin(w, h)
  )
    return false;
  setTarget(w, target.id);
  return currentTarget(w)?.id === target.id;
}

/** Alcance em que o herói puxa a atenção dos monstros dos colegas. */
const BAIT_RANGE = 8;

/** A isca não arrasta o herói para longe do grupo. */
export const BAIT_LEADER_RANGE = 5;

/** Sinergia de duas vocações no mesmo grupo (tanque + cura/dano de longe é o ideal). */
export function synergy(a: string, b: string): number {
  const pair = [a, b].sort().join('+');
  const table: Record<string, number> = {
    'druid+knight': 1,
    'knight+sorcerer': 0.9,
    'knight+paladin': 0.8,
    'druid+paladin': 0.7,
    'druid+sorcerer': 0.7,
    'paladin+sorcerer': 0.6,
    'knight+knight': 0.2,
    'druid+druid': 0.3,
    'paladin+paladin': 0.3,
    'sorcerer+sorcerer': 0.3,
  };
  return table[pair] ?? 0.4;
}

/** Dá uma poção ao colega de grupo com pouca vida (se tiver de sobra). */
export function giftPotion(w: World, h: HeroEntity): void {
  const human = w.human;
  if (w.now < h.brain.nextGiftAt || human.dead || chebyshev(human, h) > 3 || !sameParty(w, h.id, human.id))
    return;
  if (human.character.health / human.stats.maxHealth > 0.35 || potionsOf(w, h) < 3) return;
  const idx = h.character.inventory.findIndex((st) => st?.itemId === 'potion_health');
  if (idx < 0) return;
  if (addItem(w.data, human.character.inventory, 'potion_health', 1) !== 1) return;
  removeAt(h.character.inventory, idx, 1);
  h.brain.nextGiftAt = w.now + 45000;
  changeAffinity(h, human.id, 0.05);
  heroSay(w, h, 'gift', { player: human.character.name }, 0);
  human.scope.events.emit('message', { text: `${h.character.name} te deu uma Poção de Vida.`, kind: 'loot' });
  human.scope.events.emit('itemsChanged', {});
}
