// Birth, return home and rebirth of the creatures.
import { chebyshev } from '../../../domain/value-objects/position';
import { setTarget } from '../../combat/combat';
import type { MonsterEntity } from '../../entities/types';
import { canEnter, placeOccupant, removeOccupant } from '../../movement/movement';
import { allActors, asActor, nextId, type World } from '../../simulation/World';

export function createMonster(w: World, monsterId: string, spawnId: string, x: number, y: number): MonsterEntity {
  const def = w.data.monsters[monsterId]!;
  const m: MonsterEntity = {
    id: nextId(w, `mon:${monsterId}:`),
    kind: 'monster',
    def,
    spawnId,
    homeX: x,
    homeY: y,
    x,
    y,
    facing: 'down',
    move: null,
    moveEnd: 0,
    hp: def.health,
    alive: true,
    state: 'idle',
    nextAttackAt: 0,
    nextThinkAt: 0,
    nextWanderAt: w.now + 500 + w.rng.next() * 2500,
    slowUntil: 0,
    slowFactor: 1,
    respawnAt: 0,
    path: null,
    pathAt: 0,
    pathGoal: null,
    targetId: null,
    tauntUntil: 0,
  };
  return m;
}

/** Procura um tile livre dentro do raio da área de surgimento. */
export function findSpawnCell(w: World, cx: number, cy: number, radius: number, avoidPlayer = 0): { x: number; y: number } | null {
  for (let attempt = 0; attempt < 40; attempt++) {
    const x = cx + w.rng.int(-radius, radius);
    const y = cy + w.rng.int(-radius, radius);
    if (!canEnter(w, x, y, true)) continue;
    if (avoidPlayer && allActors(w).some((a) => chebyshev({ x, y }, a) < avoidPlayer)) continue;
    return { x, y };
  }
  return canEnter(w, cx, cy, true) ? { x: cx, y: cy } : null;
}

/** Teleporta o monstro de volta ao ponto de origem, com a vida cheia e sem alvo. */
export function sendHome(w: World, m: MonsterEntity): void {
  const from = { x: m.x, y: m.y };
  const cell = findSpawnCell(w, m.homeX, m.homeY, 2, 3) ?? (canEnter(w, m.homeX, m.homeY, true) ? { x: m.homeX, y: m.homeY } : null);
  if (cell && (cell.x !== m.x || cell.y !== m.y)) {
    removeOccupant(w, m);
    m.x = cell.x;
    m.y = cell.y;
    placeOccupant(w, m);
  }
  m.move = null;
  m.hp = m.def.health;
  m.state = 'idle';
  m.targetId = null;
  m.tauntUntil = 0;
  m.path = null;
  m.pathGoal = null;
  m.slowUntil = 0;
  m.nextWanderAt = w.now + 1500;
  // Um alvo que voltou ao respawn não pode continuar recebendo ataques: o ataque é cancelado (sem escolher
  // outro alvo sozinho — o próximo ataque/magia seleciona o inimigo mais próximo).
  for (const a of allActors(w)) {
    if (a.targetId !== m.id) continue;
    asActor(w, a, () => {
      setTarget(w, null);
      a.queuedSpell = null;
    });
  }
  w.events.emit('monsterReturned', { entityId: m.id, from, to: { x: m.x, y: m.y } });
}

export function respawn(w: World, m: MonsterEntity): void {
  const spawn = w.map.spawns.find((s) => s.id === m.spawnId);
  if (!spawn) return;
  const cell = findSpawnCell(w, spawn.x, spawn.y, spawn.radius, 6);
  if (!cell) {
    m.respawnAt = w.now + 2000;
    return;
  }
  m.x = cell.x;
  m.y = cell.y;
  m.homeX = spawn.x;
  m.homeY = spawn.y;
  m.hp = m.def.health;
  m.alive = true;
  m.state = 'idle';
  m.targetId = null;
  m.tauntUntil = 0;
  m.move = null;
  m.slowUntil = 0;
  m.nextAttackAt = w.now + 1000;
  placeOccupant(w, m);
  w.events.emit('entitySpawned', { entityId: m.id });
}
