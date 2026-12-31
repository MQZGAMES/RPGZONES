// Fast read-only queries over the creatures of the world. Every hero looks around many times per decision, so these
// queries avoid copying the whole Map each time. Positions are always read live: there is no index to go stale.
// Order: always the insertion order of `World.monsters` (same results as scanning the Map).
import type { MonsterEntity } from './types';

interface Holder {
  readonly monsters: Map<string, MonsterEntity>;
}

const lists = new WeakMap<Map<string, MonsterEntity>, MonsterEntity[]>();

/** All creatures (dead ones included) as a shared array. Never mutate it: filter/slice return new arrays. */
export function monsterList(w: Holder): readonly MonsterEntity[] {
  const map = w.monsters;
  let list = lists.get(map);
  if (!list || list.length !== map.size) {
    list = [...map.values()];
    lists.set(map, list);
  }
  return list;
}

/** Living creatures within `r` tiles (square distance) of `at`. */
export function monstersWithin(w: Holder, at: { x: number; y: number }, r: number): MonsterEntity[] {
  const list = monsterList(w);
  const { x, y } = at;
  const out: MonsterEntity[] = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i]!;
    const dx = m.x - x;
    if (dx > r || dx < -r) continue;
    const dy = m.y - y;
    if (dy > r || dy < -r || !m.alive) continue;
    out.push(m);
  }
  return out;
}

/** Living creatures whose current target is the character `id`. */
export function monstersOn(w: Holder, id: string): MonsterEntity[] {
  const list = monsterList(w);
  const out: MonsterEntity[] = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i]!;
    if (m.targetId === id && m.alive) out.push(m);
  }
  return out;
}
