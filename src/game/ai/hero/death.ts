// Dying and coming back: what the hero learns from it and the first thing they do after respawning.
import { respawnPlayer } from '../../combat/combat';
import type { HeroEntity } from '../../entities/types';
import type { World } from '../../simulation/World';
import { isPzLocked, partyOf, skullOf } from '../../social/social';
import { restoreMainWeapon } from './gear';
import { tellParty } from './partyTrips';
import { monsterIdByName } from './quarry';
import { type HeroMode, setMode } from './state';
import { canResupply } from './supplies';
import { planTown } from './town';
import { heroSay } from './voice';

/** Time on the floor before pressing "respawn". */
const RESPAWN_MS = 5000;

export function deadTick(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (b.mode !== 'dead') {
    b.mode = 'dead';
    b.deadAt = w.now;
    b.mood = Math.max(-1, b.mood - 0.6);
    return;
  }
  if (w.now - b.deadAt <= RESPAWN_MS) return;
  if (b.quarry) {
    const st = (b.areaStats[b.quarry] ??= { xp: 0, ms: 0, deaths: 0, lastDeathAt: -Infinity });
    st.deaths++;
    st.lastDeathAt = w.now;
  }
  respawnPlayer(w);
  // aprende com a morte: evita a espécie que o matou por um tempo e passa na vila antes de voltar
  b.bold = Math.max(-1, b.bold - 0.4);
  const killer = monsterIdByName(w, b.lastHitBy);
  if (killer) b.avoid[killer] = w.now + 25 * 60000;
  b.prepare = true;
  // quem morre volta para a vila com o orgulho ferido
  if (b.pkLostTo) heroSay(w, h, 'pkLose', { player: b.pkLostTo }, 0);
  else heroSay(w, h, 'death', { monster: b.lastHitBy ?? 'aquele monstro' }, 0);
  b.pkLostTo = null;
  restoreMainWeapon(w, h);
  // caveira vermelha: perdeu tudo — compra barato e caça com cuidado enquanto ela durar
  b.diedRed = skullOf(w, h.id)?.kind === 'red';
  setMode(w, h, 'decide');
  // em grupo: nunca volta sem poção — compra vida e mana antes (se tiver dinheiro), seja qual for a ordem
  if (partyOf(w, h.id) && canResupply(w, h) && !isPzLocked(w, h.id)) {
    b.townWhy = 'morreu';
    planTown(w, h, undefined, 'decide', true);
    if ((b.mode as HeroMode) === 'town') {
      b.townOrdered = true;
      b.partyTrip = { at: w.now, why: 'morreu' };
      tellParty(w, h, 'deathRestock', {}, 'morreu e foi comprar poções. Volta em seguida.');
    }
  }
}
