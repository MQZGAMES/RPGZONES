// What a creature notices: who can be attacked, who is closest and who deserves its attention now.
import { chebyshev } from '../../../domain/value-objects/position';
import type { MonsterEntity, PlayerEntity } from '../../entities/types';
import { allActors, type World } from '../../simulation/World';
import { isPz } from '../../world/GameMap';

export const targetable = (w: World, a: PlayerEntity) => !a.dead && !isPz(w.map, a.x, a.y);

/** Personagem atacável mais próximo dentro do raio (ou null). */
export function nearestActor(
  w: World,
  m: MonsterEntity,
  radius: number,
  actors: readonly PlayerEntity[] = allActors(w),
): PlayerEntity | null {
  let best: PlayerEntity | null = null;
  let bestD = Infinity;
  for (let i = 0; i < actors.length; i++) {
    const a = actors[i]!;
    const d = chebyshev(m, a);
    if (d > radius || d >= bestD || !targetable(w, a)) continue;
    best = a;
    bestD = d;
  }
  return best;
}

function actorById(w: World, id: string | null): PlayerEntity | null {
  if (!id) return null;
  if (w.human.id === id) return w.human;
  return w.heroes.get(id) ?? null;
}

/** Alguém a até `range` casas? (para no primeiro: a maioria das criaturas está longe de todo mundo) */
export function someoneNear(m: MonsterEntity, range: number, actors: readonly PlayerEntity[]): boolean {
  for (const a of actors) if (chebyshev(m, a) <= range) return true;
  return false;
}

/** Escolhe (e guarda em `targetId`) quem a criatura quer agora. */
export function pickTarget(w: World, m: MonsterEntity, actors: readonly PlayerEntity[]): PlayerEntity | null {
  const nearest = nearestActor(w, m, m.def.aggroRadius, actors);
  let p: PlayerEntity | null;
  if (m.state === 'chasing' || m.state === 'attacking') {
    p = actorById(w, m.targetId);
    if (!p || !targetable(w, p)) {
      p = nearest;
      m.targetId = p?.id ?? null;
    }
  } else if (m.state === 'returning') {
    p = nearestActor(w, m, 2, actors);
  } else {
    p = nearest;
    m.targetId = p?.id ?? null;
  }
  // Se outro personagem estiver estritamente mais perto, trocar de alvo é melhor do que ignorar
  // a ameaça próxima. Empates mantêm o alvo atual (quem o monstro já está atacando ou quem o atraiu).
  // Durante a isca (taunt) o monstro não troca: foi o conjure que puxou a atenção dele.
  if (nearest && w.now >= m.tauntUntil && (!p || chebyshev(m, nearest) < chebyshev(m, p))) {
    p = nearest;
    m.targetId = nearest.id;
  }
  return p;
}
