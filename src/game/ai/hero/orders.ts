// Orders from the group leader and calls for help.
import { chebyshev } from '../../../domain/value-objects/position';
import { currentTarget, hasLineOfSight, setTarget } from '../../combat/combat';
import { monstersOn, monstersWithin } from '../../entities/monsterQuery';
import type { HeroEntity, PlayerEntity } from '../../entities/types';
import { isMoving } from '../../movement/movement';
import { allActors, asActor, type World } from '../../simulation/World';
import {
  actorById,
  attackedRecently,
  atWar,
  canAttackActor,
  isPzLocked,
  isWarAlly,
  isWarEnemy,
  partyOf,
  sameParty,
} from '../../social/social';
import { isPz } from '../../world/GameMap';
import { hunt } from './hunt';
import { engagedByMonsters } from './loot';
import { goTo } from './moves';
import { pacifist, pk, startPk } from './pvp';
import { fightSpells } from './spells';
import { hpPct } from './supplies';
import { planTown } from './town';
import { keepHaste } from './training';
import { heroSay } from './voice';
import { startRaid } from './war';

/**
 * Pedido de socorro: apanhando de 2 ou mais criaturas (ou de uma com a vida já abaixo de 60%) e com colegas heróis
 * longe (mais de 7 tiles), chama-os: eles largam o que fazem e vêm até ele com Corrida (como o botão "Chamar").
 */
export function callForHelp(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (w.now < b.nextHelpCallAt || h.dead || isPz(w.map, h.x, h.y)) return;
  const party = partyOf(w, h.id);
  if (!party) return;
  // guerra: apanhando de gente, chama os 3 aliados mais perto (eles vêm caçar o agressor e refazem a conta ao chegar)
  if (atWar(w)) {
    const foe = allActors(w).find(
      (a) => !a.dead && isWarEnemy(w, h.id, a.id) && attackedRecently(w, a.id, h.id, 4000),
    );
    if (foe) {
      const allies = [...w.heroes.values()]
        .filter(
          (a) =>
            a !== h &&
            !a.dead &&
            isWarAlly(w, h.id, a.id) &&
            chebyshev(a, h) > 6 &&
            chebyshev(a, h) <= 40 &&
            a.brain.mode !== 'pk' &&
            a.brain.mode !== 'retreat' &&
            a.brain.mode !== 'town' &&
            hpPct(a) > 0.6,
        )
        .sort((a, c) => chebyshev(a, h) - chebyshev(c, h))
        .slice(0, 3);
      if (allies.length) {
        b.nextHelpCallAt = w.now + 25000;
        for (const a of allies) asActor(w, a, () => startRaid(w, a, foe, h));
        heroSay(w, h, 'helpCall', {}, 0);
        return;
      }
    }
  }
  const hitters = monstersOn(w, h.id).filter((m) => chebyshev(m, h) <= 3);
  if (!hitters.length || (hitters.length < 2 && hpPct(h) > 0.6)) return;
  const far = party.members
    .map((id) => w.heroes.get(id))
    .filter(
      (a): a is HeroEntity =>
        !!a &&
        a.id !== h.id &&
        !a.dead &&
        chebyshev(a, h) > 7 &&
        chebyshev(a, h) <= 40 &&
        a.brain.mode !== 'retreat' &&
        a.brain.mode !== 'town' &&
        (a.brain.summonedUntil ?? 0) <= w.now &&
        hpPct(a) > 0.5,
    )
    .sort((a, c) => chebyshev(a, h) - chebyshev(c, h))
    .slice(0, 3);
  if (!far.length) return;
  b.nextHelpCallAt = w.now + 30000;
  for (const a of far) {
    a.brain.summonedUntil = w.now + 30000;
    a.brain.summonTo = h.id;
    asActor(w, a, () => {
      setTarget(w, null);
      a.path = null;
      a.pathGoal = null;
      a.brain.walkReq = null;
    });
  }
  heroSay(w, h, 'helpCall', {}, 0);
  if (party.members.includes(w.human.id))
    w.human.scope.events.emit('message', {
      text: `${h.character.name} pediu socorro ao grupo.`,
      kind: 'system',
    });
}

/** Ordem tática do painel do grupo. Retorna false se o herói não pôde cumprir (ex.: PZ lock para ir à vila). */
export function orderHero(
  w: World,
  h: HeroEntity,
  kind: 'attack' | 'hold' | 'release' | 'town',
  targetId: string | null = null,
): boolean {
  if (h.dead || !partyOf(w, h.id)) return false;
  let ok = true;
  asActor(w, h, () => {
    const b = h.brain;
    b.summonedUntil = 0;
    if (kind === 'release') {
      b.order = null;
      return;
    }
    if (kind === 'attack') {
      if (!targetId) {
        ok = false;
        return;
      }
      // com 4 mortes injustas ele só revida: não finge que aceitou a ordem de atacar um personagem
      const refuses = actorById(w, targetId) && pacifist(w, h) && !attackedRecently(w, targetId, h.id, 30000);
      if (refuses) {
        ok = false;
        return;
      }
      if (b.warTruce) delete b.warTruce[targetId]; // a ordem vale mais que a trégua que ele tinha feito
      b.order = { kind: 'attack', targetId, until: w.now + 30000 };
      h.path = null;
      b.walkReq = null;
      setTarget(w, targetId);
      heroSay(w, h, 'orderAttack', {}, 0);
      return;
    }
    if (kind === 'hold') {
      b.order = { kind: 'hold', x: h.x, y: h.y, until: w.now + 10 * 60000 };
      h.path = null;
      h.pathGoal = null;
      b.walkReq = null;
      heroSay(w, h, 'holdPos', {}, 0);
      return;
    }
    b.order = null;
    if (isPzLocked(w, h.id)) {
      ok = false;
      return;
    }
    // vila: vende, guarda, repõe e se cura; sem nada a resolver, passa pelo templo mesmo assim
    b.partyTrip = { at: w.now, why: 'ordem do líder' }; // (foi você quem mandou: não repete o motivo, só avisa na volta)
    planTown(w, h, undefined, 'follow', true);
    if (b.mode !== 'town') planTown(w, h, [{ kind: 'heal' }], 'follow');
    if (b.mode === 'town') b.townOrdered = true;
    heroSay(w, h, 'town', {}, 0);
  });
  return ok;
}

/** Mais longe que isto do alvo, primeiro caminha até ele (a perseguição da luta é curta). */
const ORDER_CHASE_RANGE = 14;

/** Ordem de atacar um personagem: vai até ele e luta de verdade (magias, reforços, defesa). False = não dá mais. */
function attackActor(w: World, h: HeroEntity, foe: PlayerEntity): boolean {
  const b = h.brain;
  if (foe.dead || isPz(w.map, foe.x, foe.y)) return false;
  // longe, ou ainda dentro da área protegida: caminha até o alvo
  if (chebyshev(foe, h) > ORDER_CHASE_RANGE || isPz(w.map, h.x, h.y)) {
    if (h.targetId) setTarget(w, null);
    const stale = !h.path?.length || !b.walkReq || chebyshev(b.walkReq, foe) > 6;
    if (stale && !isMoving(h, w.now)) goTo(w, h, foe.x, foe.y, 30000, 3);
    return true;
  }
  if (canAttackActor(w, h, foe)) return false;
  if ((b.mode !== 'pk' || b.pkTargetId !== foe.id) && !startPk(w, h, foe.id, 'revenge')) return false;
  // a ordem ocupa o turno inteiro: sem chamar a rotina de luta aqui, ele só dava o ataque básico, sem nenhuma magia
  pk(w, h);
  return b.mode === 'pk'; // (saiu da briga para não morrer: a ordem acabou)
}

/** Ordem tática ativa. "Atacar": foca o alvo do jogador; "segurar": fica no lugar e só bate no que chega ao alcance. */
export function orderTick(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  const o = b.order!;
  if (o.kind === 'attack') {
    const m = w.monsters.get(o.targetId);
    if (m?.alive) {
      if (h.targetId !== m.id) setTarget(w, m.id);
      if (chebyshev(m, h) > Math.max(1, h.stats.weapon.range)) keepHaste(w, h);
      hunt(w, h, true, true);
      return true;
    }
    const a = actorById(w, o.targetId);
    if (a && attackActor(w, h, a)) return true;
    b.order = null;
    return false;
  }
  // segurar a posição: bate só no que chegou ao alcance, volta para o ponto quando ninguém está em cima dele
  const range = Math.max(1, h.stats.weapon.range);
  const cur = currentTarget(w);
  if (cur && chebyshev(cur, h) > range + 1) setTarget(w, null);
  if (!currentTarget(w)) {
    const near = monstersWithin(w, h, range)
      .filter(
        (m) =>
          m.alive &&
          !isPz(w.map, m.x, m.y) &&
          chebyshev(m, h) <= range &&
          (range <= 1 || hasLineOfSight(w, h, m)) &&
          (m.targetId === h.id || (!!m.targetId && sameParty(w, h.id, m.targetId))),
      )
      .sort((a, c) => a.hp - c.hp)[0];
    if (near) setTarget(w, near.id);
  }
  const t = currentTarget(w);
  if (t) {
    const adjacent = monstersWithin(w, h, 1).length;
    fightSpells(w, h, t, adjacent);
  }
  if (!engagedByMonsters(w, h) && chebyshev(o, h) > 1 && !isMoving(h, w.now) && !h.path?.length)
    goTo(w, h, o.x, o.y, 20000);
  return true;
}
