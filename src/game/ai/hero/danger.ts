// Remembering dangerous places and players.
import { chebyshev } from '../../../domain/value-objects/position';
import { hasLineOfSight } from '../../combat/combat';
import type { HeroEntity } from '../../entities/types';
import { allActors, type World } from '../../simulation/World';
import { atWar, isPzLocked, partyOf, sameParty } from '../../social/social';
import { isPz } from '../../world/GameMap';
import { alliesAround } from '../heroThreat';
import { power, sideStrength } from '../heroWar';
import { loyalToHuman } from './group';
import { setMode } from './state';
import { heroSay } from './voice';

/** Marca um jogador como perigoso (e avisa os colegas heróis do grupo, que passam a desconfiar dele também). */
export function markDanger(w: World, h: HeroEntity, id: string, ms: number): void {
  const until = w.now + ms;
  h.brain.dangerous[id] = Math.max(h.brain.dangerous[id] ?? 0, until);
  for (const mid of partyOf(w, h.id)?.members ?? []) {
    const mate = mid !== h.id ? w.heroes.get(mid) : undefined;
    if (mate && mate.id !== id) mate.brain.dangerous[id] = Math.max(mate.brain.dangerous[id] ?? 0, until);
  }
}

/** Força do herói somada à dos colegas por perto (os de grupo valem 80%: nem sempre entram juntos). */
export function strengthWithAllies(w: World, h: HeroEntity): number {
  if (atWar(w)) return sideStrength(w, h, 10); // guerra: a guilda por perto também conta
  return power(h) + alliesAround(w, h).reduce((s, a) => s + power(a) * 0.8, 0);
}

/**
 * Jogador perigoso (matou ou atacou ele ou um colega) por perto e o grupo não é forte o bastante: avisa e sai dali
 * (troca de área) antes de virar vítima. Forte o bastante: deixa a revanche/legítima defesa decidir.
 */
export function watchDanger(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  // (na guerra quem vigia o perigo é thinkWar, lado contra lado)
  if (
    !w.social.pvp ||
    atWar(w) ||
    w.now < b.nextDangerAt ||
    b.mode === 'pk' ||
    b.mode === 'retreat' ||
    b.mode === 'dead'
  )
    return false;
  b.nextDangerAt = w.now + 1000;
  const foe = allActors(w).find(
    (a) =>
      a !== h &&
      !a.dead &&
      (b.dangerous[a.id] ?? 0) > w.now &&
      !sameParty(w, h.id, a.id) &&
      chebyshev(a, h) <= 9 &&
      !isPz(w.map, a.x, a.y),
  );
  if (!foe) return false;
  if (strengthWithAllies(w, h) / Math.max(1, power(foe)) >= 1.15) return false;
  heroSay(w, h, 'dangerSeen', { player: foe.character.name }, 30000);
  if (loyalToHuman(w, h)) return false; // só avisa: com você de líder ninguém sai do grupo
  if (isPz(w.map, h.x, h.y) || isPzLocked(w, h.id)) return false;
  if (chebyshev(foe, h) <= 6 || hasLineOfSight(w, h, foe)) {
    if (b.quarry) b.avoid[b.quarry] = Math.max(b.avoid[b.quarry] ?? 0, w.now + 8 * 60000);
    b.retreatWhy = `jogador perigoso ${foe.character.name}`;
    setMode(w, h, 'retreat');
    return true;
  }
  return false;
}
