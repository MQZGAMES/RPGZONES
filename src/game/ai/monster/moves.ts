// How a creature walks: wandering, closing in on the target and going around what is in the way.
import { chebyshev } from '../../../domain/value-objects/position';
import { hasLineOfSight } from '../../combat/combat';
import { monstersOn } from '../../entities/monsterQuery';
import type { MonsterEntity, PlayerEntity } from '../../entities/types';
import { canEnter, greedyStepToward, isMoving, pathTo, tryStep } from '../../movement/movement';
import type { World } from '../../simulation/World';

export function speedOf(w: World, m: MonsterEntity): number {
  return m.def.speed * (w.now < m.slowUntil ? m.slowFactor : 1);
}

export function wander(w: World, m: MonsterEntity): void {
  if (isMoving(m, w.now) || w.now < m.nextWanderAt) return;
  m.nextWanderAt = w.now + 1500 + w.rng.next() * 3000;
  const dx = w.rng.int(-1, 1);
  const dy = w.rng.int(-1, 1);
  if (Math.abs(m.x + dx - m.homeX) <= m.def.wanderRadius && Math.abs(m.y + dy - m.homeY) <= m.def.wanderRadius) {
    m.state = tryStep(w, m, dx, dy, speedOf(w, m) * 0.6, true) ? 'wandering' : 'idle';
  }
}

function followPath(w: World, m: MonsterEntity): boolean {
  const next = m.path?.[0];
  if (!next) return false;
  if (tryStep(w, m, next.x - m.x, next.y - m.y, speedOf(w, m), true)) {
    m.path!.shift();
    return true;
  }
  m.path = null;
  return false;
}

/**
 * Casa ao redor do alvo para esta criatura: livre (ou a dela mesma), fora de área protegida, sem outra criatura já
 * indo para lá; entre as livres, a mais perto. Sem nenhuma livre, null (fica por perto esperando vaga).
 */
function surroundSlot(w: World, m: MonsterEntity, p: { x: number; y: number; id: string }): { x: number; y: number } | null {
  const claimed = new Set<number>();
  for (const o of monstersOn(w, p.id)) if (o !== m && o.pathGoal) claimed.add(o.pathGoal.y * 100000 + o.pathGoal.x);
  let best: { x: number; y: number; score: number } | null = null;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const x = p.x + dx;
      const y = p.y + dy;
      const mine = x === m.x && y === m.y;
      if (!mine && !canEnter(w, x, y, true, m.id)) continue;
      const score = chebyshev({ x, y }, m) + (claimed.has(y * 100000 + x) ? 8 : 0) + (dx && dy ? 0.3 : 0);
      if (!best || score < best.score) best = { x, y, score };
    }
  return best;
}

/** Aproximação corpo a corpo: caminho até a casa escolhida ao redor do alvo, refeito quando o alvo anda ou trava. */
export function surround(w: World, m: MonsterEntity, p: PlayerEntity): void {
  const slot = surroundSlot(w, m, p);
  const goal = slot ?? { x: p.x, y: p.y };
  const changed = !m.pathGoal || m.pathGoal.x !== goal.x || m.pathGoal.y !== goal.y;
  if (!m.path?.length || changed || w.now - m.pathAt > 1200) {
    m.path = pathTo(w, m, goal, true, { stopWithin: slot ? 0 : 2, maxNodes: 3000 });
    m.pathGoal = goal;
    m.pathAt = w.now;
  }
  if (followPath(w, m)) return;
  // sem rota (cercado de outras criaturas, alvo do outro lado de um obstáculo): um passo que aproxime e replaneja logo
  m.pathAt = 0;
  greedyStepToward(w, m, goal.x, goal.y, speedOf(w, m), true);
}

/** Aproximação de quem ataca de longe: anda até ter o alvo no alcance e à vista. */
export function closeIn(w: World, m: MonsterEntity, p: PlayerEntity): void {
  const speed = speedOf(w, m);
  // caminho livre e perto: passo direto; com obstáculo no meio (árvore, pedra, casa, cerca), contorna pelo A*
  if (hasLineOfSight(w, m, p) && chebyshev(m, p) <= 4 && greedyStepToward(w, m, p.x, p.y, speed, true)) {
    m.path = null;
    return;
  }
  const goalMoved = !m.pathGoal || chebyshev(m.pathGoal, p) > 1;
  if (!m.path?.length || goalMoved || w.now - m.pathAt > 1500) {
    const stopWithin = Math.max(1, m.def.attack.range - 1);
    m.path = pathTo(w, m, { x: p.x, y: p.y }, true, { stopWithin, maxNodes: 3000 });
    m.pathGoal = { x: p.x, y: p.y };
    m.pathAt = w.now;
  }
  if (followPath(w, m)) return;
  // bloqueado (outro monstro no caminho): tenta um passo direto e replaneja logo
  greedyStepToward(w, m, p.x, p.y, speed, true);
  m.pathAt = 0;
}
