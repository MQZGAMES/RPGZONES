// The step of the creatures: who is asleep, who they want and the routine of the current state.
import type { MonsterEntity, PlayerEntity } from '../../entities/types';
import { monsterList } from '../../entities/monsterQuery';
import { settle } from '../../movement/movement';
import { allActors, type World } from '../../simulation/World';
import { respawn } from './lifecycle';
import { wander } from './moves';
import { pickTarget, someoneNear } from './senses';
import { giveUp, STATES } from './states';

const ZONE = 16;
let zones = new Uint8Array(0);

/**
 * One step of every creature. Most of them are far from everybody: a coarse grid of the areas around the characters
 * discards those with a single lookup (same result as measuring the distance to each character).
 */
export function updateMonsters(w: World, actors: readonly PlayerEntity[] = allActors(w)): void {
  const range = w.data.balance.world.aiSleepDistance;
  const cols = Math.ceil(w.map.width / ZONE);
  const rows = Math.ceil(w.map.height / ZONE);
  if (zones.length !== cols * rows) zones = new Uint8Array(cols * rows);
  else zones.fill(0);
  for (const a of actors) {
    const x1 = Math.min(cols - 1, Math.floor((a.x + range) / ZONE));
    const y1 = Math.min(rows - 1, Math.floor((a.y + range) / ZONE));
    for (let zy = Math.max(0, Math.floor((a.y - range) / ZONE)); zy <= y1; zy++)
      for (let zx = Math.max(0, Math.floor((a.x - range) / ZONE)); zx <= x1; zx++) zones[zy * cols + zx] = 1;
  }
  const list = monsterList(w);
  for (let i = 0; i < list.length; i++) {
    const m = list[i]!;
    if (
      m.alive &&
      (m.state === 'idle' || m.state === 'wandering') &&
      !zones[((m.y / ZONE) | 0) * cols + ((m.x / ZONE) | 0)]
    )
      settle(m, w.now);
    else updateMonster(w, m, actors);
  }
}

/** Um passo da criatura. `actors` é a lista de personagens do quadro (montada uma vez para todas as criaturas). */
export function updateMonster(w: World, m: MonsterEntity, actors: readonly PlayerEntity[] = allActors(w)): void {
  if (!m.alive) {
    if (w.now >= m.respawnAt) respawn(w, m);
    return;
  }
  settle(m, w.now);
  const fighting = m.state === 'chasing' || m.state === 'attacking';
  // ninguém por perto: quem perseguia desiste e volta para casa; os demais "dormem"
  if (m.state !== 'returning' && !someoneNear(m, w.data.balance.world.aiSleepDistance, actors)) {
    if (!fighting) return;
    giveUp(m);
  }
  const p = pickTarget(w, m, actors);
  if (!p && m.state !== 'returning') {
    if (!fighting) return wander(w, m);
    giveUp(m);
  }
  STATES[m.state](w, m, p);
}
