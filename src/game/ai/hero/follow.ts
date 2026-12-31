// Playing next to a leader: formation, shared targets, holding a position.
import { freeSlots } from '../../../domain/rules/inventory';
import { chebyshev } from '../../../domain/value-objects/position';
import { currentActorTarget, currentTarget, hasLineOfSight, setTarget } from '../../combat/combat';
import { monsterList, monstersOn, monstersWithin } from '../../entities/monsterQuery';
import type { HeroEntity, MonsterEntity, PlayerEntity } from '../../entities/types';
import { FORMATION_GAP, spreadStep, trailStep } from '../../movement/follow';
import { isMoving } from '../../movement/movement';
import type { World } from '../../simulation/World';
import {
  actorById,
  attackedRecently,
  atWar,
  canAttackActor,
  isPzLocked,
  lureTankId,
  partyOf,
  sameParty,
} from '../../social/social';
import { isPz } from '../../world/GameMap';
import { focusPick } from '../heroTactics';
import { fightMargin, monstersNear } from '../heroThreat';
import { needsTown, townReason } from './decide';
import { groupLeader, humanInParty, POTION_WARNING } from './group';
import { hunt } from './hunt';
import { kiteStep } from './kiting';
import { engagedByMonsters, heroMayLoot, LOOT_SCAN } from './loot';
import { goTo, inTown } from './moves';
import { groupAggressor, pacifist, pvpSpells } from './pvp';
import { fightSpells } from './spells';
import { setMode } from './state';
import { canResupply, healGoal, hpPct, needsRestock, potionHeal, potionsOf } from './supplies';
import {
  BAIT_LEADER_RANGE,
  baitMonsters,
  giftPotion,
  keepWithGroup,
  LURE_GROUP_RANGE,
  lureMonsters,
  lureTick,
} from './support';
import { tryCast } from './survival';
import { planTown, townErrands } from './town';
import { keepHaste } from './training';
import { heroSay, partyMembers } from './voice';

/** Está num grupo em que o humano é o líder (formação seguir/fila): acompanha o líder em vez de seguir os próprios planos. */
export function followingHuman(w: World, h: HeroEntity): boolean {
  const l = groupLeader(w, h);
  const p = partyOf(w, h.id);
  return !!l && !!p && p.formation !== 'free' && !l.dead;
}

/** Distância (tiles) que o seguidor mantém do líder: 1 tile vazio entre ele e o líder (e entre os colegas). */
const followGap = (_h: HeroEntity): number => FORMATION_GAP;

/** Passo contínuo de quem segue o líder (a cada passo da simulação, não só a cada pensamento de 300 ms). */
export function heroFollowTick(w: World, h: HeroEntity): void {
  if (h.brain.mode === 'hunt' && !h.dead) return kiteStep(w, h);
  if (h.brain.mode !== 'follow' || h.dead || isMoving(h, w.now) || h.path?.length) return;
  if (currentTarget(w) || currentActorTarget(w)) return;
  if (isStationary(w, h)) return; // segurar posição / lurando sem ser quem puxa: não anda atrás do líder
  // perto do líder: abre 1 tile de folga do líder e dos colegas e sai da frente dele (ninguém trava ninguém)
  if (trailStep(w, h, followGap(h)) !== 'moved') spreadStep(w, h);
}

/** Motivos que justificam deixar o grupo por uns minutos (avisando); os outros esperam o líder ir à cidade. */
const ESSENTIAL_TRIP = new Set(['mochila cheia', 'sem arma', 'sem poção', 'poucas poções', 'mana', 'cura', 'estoque para a guerra']);

/** Membro do grupo com o humano como líder: anda junto, ajuda nas lutas, pega loot e dá poção se ele precisar. */
export function follow(w: World, h: HeroEntity): void {
  const b = h.brain;
  const leader = groupLeader(w, h);
  if (!leader || !followingHuman(w, h)) return setMode(w, h, 'decide');
  const heroLed = leader.id !== w.human.id;
  // grupo só de heróis: precisa da vila — vai, repõe (vida e mana) e volta para o grupo (antes saía do grupo e cada um
  // seguia sozinho: o grupo de 4 quase nunca caçava junto)
  // (só pelo que não dá para adiar, e nunca no meio da luta; loot e equipamento esperam a ida do líder à cidade)
  if (heroLed && ESSENTIAL_TRIP.has(townReason(w, h) ?? '') && !engagedByMonsters(w, h) && !isPzLocked(w, h.id)) {
    needsTown(w, h); // (anota o motivo)
    planTown(w, h, undefined, 'follow', true);
    if (b.mode === 'town') {
      b.townOrdered = true;
      return;
    }
  }
  // o líder foi à cidade: aproveita para vender o loot, guardar e comprar poções e itens (cada um resolve a própria vida)
  if (inTown(w, leader) && !isPzLocked(w, h.id) && (needsTown(w, h) || townErrands(w, h))) {
    b.townWhy = 'com o líder';
    return planTown(w, h, undefined, 'follow');
  }
  // líder parado há muito tempo (fora da vila): segue a vida, mas avisa (líder herói tem vida própria)
  if (leader.x !== b.leaderLastPos.x || leader.y !== b.leaderLastPos.y) {
    b.leaderLastPos = { x: leader.x, y: leader.y };
    b.leaderIdleSince = w.now;
  }
  // (com você de líder ele nunca sai do grupo por conta própria, mesmo com você parado)
  // o grupo caça num lugar mais difícil que o dele? sente o risco, estoca mais poção e vai comprar antes de faltar
  const around = monstersNear(w, leader, 12);
  if (around.length && fightMargin(w, h, around.slice(0, 6)) < 2.6) b.heavyUntil = w.now + 10 * 60000;
  // com o jogador de líder o herói só se afasta (vai à vila) quando as poções de cura estão no fim; com líder herói,
  // quando o estoque já não cobre a caça pesada
  // com você de líder, a ordem aos heróis decide: "suicida" fica no grupo e só avisa; "recarregar" vai à vila (vende,
  // repõe vida e mana) quando o estoque acaba e volta para o grupo
  const supply = partyOf(w, h.id)?.supply ?? 'restock';
  if (!heroLed) {
    const pots = potionsOf(w, h);
    if (supply === 'restock' && needsRestock(w, h) && !engagedByMonsters(w, h) && !isPzLocked(w, h.id)) {
      planTown(w, h, undefined, 'follow', true); // (avisa o grupo com o motivo, ver announceTrip)
      if (b.mode === 'town') {
        b.townOrdered = true; // (vale mesmo com você fora da vila)
        b.holdAt = null;
        return;
      }
    }
    if (pots <= POTION_WARNING) heroSay(w, h, 'potionsWarning', { potions: pots }, pots === 0 ? 45000 : 90000);
  } else if (
    b.heavyUntil > w.now &&
    potionHeal(w, h) < healGoal(h, w.now) * 0.35 &&
    !engagedByMonsters(w, h) &&
    !isPzLocked(w, h.id)
  )
    return planTown(w, h, undefined, 'follow');
  else if (potionsOf(w, h) <= POTION_WARNING && canResupply(w, h))
    heroSay(w, h, 'potionsWarning', { potions: potionsOf(w, h) }, 3 * 60000); // o líder herói também fica sabendo
  giftPotion(w, h);
  heroSay(w, h, 'followLeader', { player: leader.character.name }, 8 * 60000);
  const party = partyOf(w, h.id)!;
  // parado no lugar: formação "segurar posição", ou lurando sem ser quem puxa
  const stationary = isStationary(w, h);
  if (!stationary) b.holdAt = null;
  // Isca: um monstro perseguindo um colega? o Knight chama a atenção dele para si (só onde a dinâmica deixa ele
  // escolher o alvo: "mais próximo" e lurar; no "alvo do líder" ele não sai do alvo do líder)
  if (h.character.vocation === 'knight') {
    // tanque: com criatura em cima dele, mantém o Brado de Ferro (menos dano e reflexo) ativo
    if (!heroLed && engagedByMonsters(w, h) && !h.buffs.some((x) => x.kind === 'defense')) tryCast(w, h, 'iron_roar');
    const mayBait = party.targeting === 'nearest' || (party.targeting === 'lure' && !stationary);
    if (mayBait && !stationary && baitMonsters(w, h, !heroLed)) return;
  }
  // seguindo: Corrida ativa (depois de proteger o grupo), só com caminho a fazer: parado ao lado do líder é mana à toa
  if (isMoving(leader, w.now) || chebyshev(leader, h) > 3) keepHaste(w, h);
  // PK segue o líder: ataca o personagem que o líder ataca (se o PK do mundo permitir) e solta a vítima quando ele para
  // (na guerra também o inimigo que está batendo num colega: todo mundo nele)
  const leaderFoe = actorById(w, leader.targetId) ?? (atWar(w) ? groupAggressor(w, h) : null);
  if (
    leaderFoe &&
    !leaderFoe.dead &&
    !sameParty(w, h.id, leaderFoe.id) &&
    !canAttackActor(w, h, leaderFoe) &&
    (humanInParty(w, h) || !pacifist(w, h) || attackedRecently(w, leaderFoe.id, h.id, 30000)) &&
    // sem poção não entra em briga de gente (fora da guerra), a não ser para acabar com quem já está caindo; com você
    // de líder ele ainda ajuda enquanto tem vida
    (atWar(w) ||
      potionsOf(w, h) > 0 ||
      leaderFoe.character.health < leaderFoe.stats.maxHealth * 0.25 ||
      (!heroLed && hpPct(h) > 0.5))
  ) {
    if (h.targetId !== leaderFoe.id) setTarget(w, leaderFoe.id);
    if (h.targetId === leaderFoe.id) pvpSpells(w, h, leaderFoe);
    return;
  }
  if (currentActorTarget(w)) setTarget(w, null);
  // não sai do grupo para caçar longe: larga o alvo que está longe do time
  keepWithGroup(w, h);
  const members = partyMembers(w, h);
  const leaderTarget = leader.targetId ? w.monsters.get(leader.targetId) : undefined;
  // parado (segurar posição / lurando sem ser o lurador): só bate no que está ao alcance, sem sair do lugar
  if (stationary) return holdStill(w, h, leader, party, members);
  // dinâmica "alvo do líder": larga qualquer outro alvo (com "autodefesa", fica com quem está batendo nele)
  const cur = currentTarget(w);
  if (cur && !allowedTarget(w, h, party, leader, cur)) setTarget(w, null);
  // Luta: o herói só sai do lado do líder se a ameaça estiver perto do grupo.
  // Se já tem alvo, ele luta; se não, escolhe a ameaça real (alvo do líder ou quem ataca o time).
  if (currentTarget(w)) {
    // Afastou-se demais do líder durante a luta? larga o alvo e volta (o monstro persegue e vem junto).
    // A folga é grande de propósito: perto do líder ele luta sem ficar indo e voltando.
    if (chebyshev(leader, h) > FOLLOW_FIGHT_LEASH && !engagedByMonsters(w, h)) {
      setTarget(w, null);
      walkToLeader(w, h, leader, { x: leader.x, y: leader.y, near: 2 }, false);
      return;
    }
    // lutando: larga o passo de seguir (o caminho até o líder não pode arrastar o herói para fora da briga)
    if (h.path?.length && !isMoving(h, w.now) && b.walkReq && chebyshev(b.walkReq, leader) <= 3) {
      h.path = null;
      h.pathGoal = null;
      b.walkReq = null;
    }
    return hunt(w, h, true, true);
  }
  // "alvo do líder": foca o mesmo inimigo; "mais próximo": cada um pega o inimigo mais perto de si.
  // Em ambos os casos a ameaça precisa estar perto do grupo: o herói não sai correndo atrás dela
  // (o time se separa e ninguém mais ajuda ninguém).
  const nearestTo = (o: { x: number; y: number }) =>
    monstersWithin(w, o, 5)
      .filter((m) => m.alive && !isPz(w.map, m.x, m.y) && chebyshev(m, o) <= 5 && hasLineOfSight(w, h, m))
      .sort((a, c) => chebyshev(a, o) - chebyshev(c, o))[0];
  // ameaça real: o monstro está atacando ou perseguindo alguém do grupo (ou é o alvo do líder). Entre várias, o foco:
  // a que os colegas já atacam e a de menos vida morrem primeiro (no "mais próximo", cada um pega a mais perto)
  const onGroup = monstersWithin(w, h, 8).filter(
    (m) => m.alive && m.targetId && members.includes(m.targetId) && chebyshev(m, h) <= 8,
  );
  const mates = members.map((id) => actorById(w, id)).filter((a): a is PlayerEntity => !!a && !a.dead);
  const attackingGroup =
    party.targeting === 'nearest'
      ? onGroup.sort((a, c) => chebyshev(a, h) - chebyshev(c, h))[0]
      : focusPick(h, mates, onGroup);
  const leaderAlive = leaderTarget?.alive ? leaderTarget : undefined;
  const threat =
    party.targeting === 'leader'
      ? leaderAlive // só o alvo do líder: ignora todo o resto
      : party.targeting === 'leaderDefend'
        ? (leaderAlive ?? attackersOf(w, h)[0]) // e quem estiver batendo nele
        : party.targeting === 'lure'
          ? attackingGroup // lurar: só ataca o que o tanque trouxe até o grupo, não vai buscar criatura parada
          : (attackingGroup ?? nearestTo(h));
  if (
    threat &&
    !isPz(w.map, h.x, h.y) &&
    chebyshev(threat, leader) <= (party.targeting === 'lure' ? LURE_GROUP_RANGE : BAIT_LEADER_RANGE)
  ) {
    setTarget(w, threat.id);
    return;
  }
  // modo lurar: o tanque (Knight, ou Paladin sem Knight) puxa as criaturas da tela até o grupo
  if (party.targeting === 'lure' && lureTankId(w, party) === h.id && lureTick(w, h, party)) return;
  // grupo parado e nada atacando: no "mais próximo" o Knight puxa a criatura mais perto para o grupo
  if (party.targeting === 'nearest' && lureMonsters(w, h, leader)) return;
  // loot na tela toda (sem se afastar demais do líder), a menos que alguém esteja batendo nele
  const bag = [...w.lootBags.values()].find(
    (l) => chebyshev(l, h) <= LOOT_SCAN && chebyshev(l, leader) <= LOOT_SCAN + 2 && heroMayLoot(w, h, l),
  );
  if (bag && freeSlots(h.character.inventory) > 0 && !engagedByMonsters(w, h)) return hunt(w, h, true, true);
  // formação "seguir": fica a 2 tiles do líder. A rota mira sempre onde o líder está agora (refeita quando ele se
  // afasta do destino), então o herói anda junto sem parar e recomeçar.
  const far = chebyshev(leader, h) > 15;
  // seguir pela trilha do líder: passo contínuo, sem refazer rota
  if (!isMoving(h, w.now) && !h.path?.length) {
    const r = trailStep(w, h, followGap(h));
    if (r !== 'none') return;
  }
  walkToLeader(w, h, leader, { x: leader.x, y: leader.y, near: followGap(h) }, far);
}

/** Segue o seu grupo com a dinâmica "só o alvo do líder": ignora tudo que não for o alvo do líder. */
export function leaderOnly(w: World, h: HeroEntity): boolean {
  const p = partyOf(w, h.id);
  return !!p && p.targeting === 'leader' && p.leaderId !== h.id && followingHuman(w, h);
}

/** Fica parado no lugar: formação "segurar posição", ou o grupo lurando e não é ele quem puxa. */
function isStationary(w: World, h: HeroEntity): boolean {
  const party = partyOf(w, h.id);
  if (!party || party.leaderId === h.id) return false;
  return party.formation === 'hold' || (party.targeting === 'lure' && lureTankId(w, party) !== h.id);
}

/** Criaturas batendo (ou correndo para bater) nele, da mais perto à mais longe. */
function attackersOf(w: World, h: HeroEntity): MonsterEntity[] {
  return monstersOn(w, h.id)
    .filter((m) => !isPz(w.map, m.x, m.y) && chebyshev(m, h) <= 8)
    .sort((a, c) => chebyshev(a, h) - chebyshev(c, h));
}

/** A dinâmica de caça deixa ele atacar esta criatura? */
function allowedTarget(
  _w: World,
  h: HeroEntity,
  party: NonNullable<ReturnType<typeof partyOf>>,
  leader: PlayerEntity,
  m: MonsterEntity,
): boolean {
  if (party.targeting === 'leader') return leader.targetId === m.id;
  if (party.targeting === 'leaderDefend') return leader.targetId === m.id || m.targetId === h.id;
  return true;
}

/** Distância do ponto parado em que ele ainda alcança o líder (lurando, se o líder for muito longe, ele vai junto). */
const HOLD_LEADER_LEASH = 10;

/**
 * Parado no lugar (formação "segurar posição" ou lurando sem ser o lurador): bate só no que está ao alcance da arma,
 * conforme a dinâmica (só o alvo do líder; com autodefesa; o mais próximo; no lurar, o que chegou até o grupo), e
 * volta ao ponto quando ninguém está em cima dele. Lurando, se o líder se afasta demais, vai para perto dele e para lá.
 */
function holdStill(
  w: World,
  h: HeroEntity,
  leader: PlayerEntity,
  party: NonNullable<ReturnType<typeof partyOf>>,
  members: readonly string[],
): void {
  const b = h.brain;
  if (!b.holdAt) {
    b.holdAt = { x: h.x, y: h.y };
    h.path = null; // larga o caminho de seguir: fica onde está
    h.pathGoal = null;
    b.walkReq = null;
  }
  if (party.formation !== 'hold' && chebyshev(b.holdAt, leader) > HOLD_LEADER_LEASH && !engagedByMonsters(w, h)) {
    // lurando e o líder foi para outro canto: acompanha e fica parado ao lado dele
    if (chebyshev(leader, h) <= 2) b.holdAt = { x: h.x, y: h.y };
    else return walkToLeader(w, h, leader, { x: leader.x, y: leader.y, near: 2 }, chebyshev(leader, h) > 15);
  }
  const range = Math.max(1, h.stats.weapon.range);
  const reach = (m: MonsterEntity) =>
    m.alive && !isPz(w.map, m.x, m.y) && chebyshev(m, h) <= range && (range <= 1 || hasLineOfSight(w, h, m));
  const cur = currentTarget(w);
  if (cur && (!reach(cur) || !allowedTarget(w, h, party, leader, cur))) setTarget(w, null);
  if (!currentTarget(w)) {
    const leaderTarget = leader.targetId ? w.monsters.get(leader.targetId) : undefined;
    const inReach = monsterList(w).filter(reach);
    const pick =
      party.targeting === 'leader'
        ? inReach.find((m) => m === leaderTarget)
        : party.targeting === 'leaderDefend'
          ? (inReach.find((m) => m === leaderTarget) ?? inReach.find((m) => m.targetId === h.id))
          : party.targeting === 'lure'
            ? inReach
                .filter((m) => !!m.targetId && members.includes(m.targetId))
                .sort((a, c) => a.hp - c.hp)[0]
            : inReach.sort((a, c) => chebyshev(a, h) - chebyshev(c, h))[0];
    if (pick) setTarget(w, pick.id);
  }
  const t = currentTarget(w);
  if (t) {
    const adjacent = monstersWithin(w, h, 1).length;
    fightSpells(w, h, t, adjacent);
  }
  if (!engagedByMonsters(w, h) && chebyshev(b.holdAt, h) > 0 && !isMoving(h, w.now) && !h.path?.length)
    goTo(w, h, b.holdAt.x, b.holdAt.y, 20000);
}

/** Distância máxima do líder durante uma luta antes de o herói largar o alvo e voltar (o time não se separa). */
const FOLLOW_FIGHT_LEASH = 8;

/**
 * Caminha para perto do líder (ou para a posição da formação). O caminho termina a 2 tiles do líder:
 * os personagens não se sobrepõem, então "chegar" significa "ficar ao lado".
 */
export function walkToLeader(
  w: World,
  h: HeroEntity,
  leader: PlayerEntity,
  goal: { x: number; y: number; near: number },
  far: boolean,
): void {
  const req = h.brain.walkReq;
  if (chebyshev(goal, h) <= goal.near) {
    if (h.path?.length && req && chebyshev(req, leader) <= 2) {
      h.path = null; // chegou perto: para ao lado do líder (sem encostar e empurrar)
      h.pathGoal = null;
    }
    return;
  }
  const stale = !req || !h.path?.length || chebyshev(req, goal) > (far ? 6 : 1);
  // "seguir" para a 2 tiles do líder (não entra no tile dele: os personagens não se sobrepõem)
  if (stale) goTo(w, h, goal.x, goal.y, far ? 120000 : 20000, goal.near);
  h.following = true;
}
