// What a creature does in each state. The transitions are all here:
//   idle/wandering -> chasing -> attacking -> returning -> idle
import { chebyshev } from '../../../domain/value-objects/position';
import { damagePlayer, hasLineOfSight, monsterSource } from '../../combat/combat';
import type { MonsterEntity, PlayerEntity } from '../../entities/types';
import { isMoving, stepAway } from '../../movement/movement';
import { asActor, type World } from '../../simulation/World';
import { sendHome } from './lifecycle';
import { closeIn, speedOf, surround, wander } from './moves';
import { targetable } from './senses';

type State = MonsterEntity['state'];
type StateTick = (w: World, m: MonsterEntity, p: PlayerEntity | null) => void;

/** Desiste do alvo: volta para casa no próximo passo. */
export function giveUp(m: MonsterEntity): void {
  m.state = 'returning';
  m.path = null;
  m.targetId = null;
}

/**
 * Jeito de lutar de cada `behavior` (dado da criatura): o que ela faz depois de atacar, com o alvo no alcance. Uma
 * criatura com jeito novo é uma linha aqui e o nome dela nos dados.
 */
const TACTICS: Record<MonsterEntity['def']['behavior'], (w: World, m: MonsterEntity, p: PlayerEntity) => void> = {
  melee: () => {},
  // atiradores recuam se o jogador encostar
  skirmisher: (w, m, p) => {
    if (chebyshev(m, p) <= 1 && !isMoving(m, w.now)) stepAway(w, m, p.x, p.y, speedOf(w, m), true);
  },
};

function rest(w: World, m: MonsterEntity, p: PlayerEntity | null): void {
  if (p && targetable(w, p) && chebyshev(m, p) <= m.def.aggroRadius) m.state = 'chasing';
  else wander(w, m);
}

function fight(w: World, m: MonsterEntity, p: PlayerEntity | null): void {
  if (!p || !targetable(w, p) || chebyshev(m, { x: m.homeX, y: m.homeY }) > m.def.leashRadius) return giveUp(m);
  const range = m.def.attack.range;
  if (chebyshev(m, p) <= range && (range <= 1 || hasLineOfSight(w, m, p))) {
    m.state = 'attacking';
    strike(w, m, p);
    TACTICS[m.def.behavior](w, m, p);
    return;
  }
  m.state = 'chasing';
  if (isMoving(m, w.now)) return;
  // corpo a corpo: cerca o alvo — cada criatura mira uma casa livre ao redor dele (em linha reta fariam fila)
  if (range <= 1) surround(w, m, p);
  else closeIn(w, m, p);
}

/** Olha para o alvo e ataca, se já estiver na hora. */
function strike(w: World, m: MonsterEntity, p: PlayerEntity): void {
  if (isMoving(m, w.now)) return;
  if (Math.abs(p.x - m.x) >= Math.abs(p.y - m.y)) m.facing = p.x < m.x ? 'left' : 'right';
  else m.facing = p.y < m.y ? 'up' : 'down';
  if (w.now < m.nextAttackAt) return;
  const a = m.def.attack;
  m.nextAttackAt = w.now + a.intervalMs;
  w.events.emit('attack', {
    sourceId: m.id,
    targetId: p.id,
    kind: a.kind === 'ranged' ? 'distance' : 'melee',
    element: a.element,
    projectile: a.projectile,
    from: { x: m.x, y: m.y },
    to: { x: p.x, y: p.y },
  });
  // o dano é resolvido no contexto do alvo (mensagens/janelas dele, não do jogador humano)
  asActor(w, p, () => damagePlayer(w, w.rng.int(a.min, a.max), a.element, monsterSource(m)));
}

export const STATES: Record<State, StateTick> = {
  idle: rest,
  wandering: rest,
  chasing: fight,
  attacking: fight,
  // desistiu (alvo fugiu além do limite, entrou numa construção ou morreu): volta por teleporte
  // para o ponto de origem e com a vida cheia — puxar o monstro para longe não dá vantagem
  returning: sendHome,
  dead: () => {},
};
