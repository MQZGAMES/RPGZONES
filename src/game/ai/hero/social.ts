// Life among people: the plaza, greetings, small habits.
import { chebyshev } from '../../../domain/value-objects/position';
import type { HeroEntity } from '../../entities/types';
import { isMoving } from '../../movement/movement';
import type { World } from '../../simulation/World';
import { isPzLocked, leaveParty, partyOf, sameParty } from '../../social/social';
import { isPz } from '../../world/GameMap';
import { companyOf, humanInParty } from './group';
import { startHunt } from './hunt';
import { engagedByMonsters } from './loot';
import { goTo, plazaOf, safeSpot } from './moves';
import { tellParty } from './partyTrips';
import { chooseQuarry } from './quarry';
import { setMode } from './state';
import { heroActivity, heroSay, profileOf } from './voice';

export function social(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (b.modeUntil && w.now > b.modeUntil) return setMode(w, h, 'decide');
  const human = w.human;
  if (!human.dead && chebyshev(human, h) <= 5)
    heroSay(w, h, 'greetPlayer', { player: human.character.name }, 90000);
  if (isMoving(h, w.now) || h.path?.length) return;
  fidget(w, h);
  if (w.rng.chance(0.08)) heroSay(w, h, 'idle', {}, 25000);
  if (w.rng.chance(0.15)) {
    // passeia pela praça da vila (em volta do chafariz)
    const plaza = plazaOf(w);
    goTo(w, h, plaza.x + w.rng.int(-8, 8), plaza.y + w.rng.int(-4, 4));
  }
}

export function whims(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (w.now < b.nextWhimAt) return;
  b.nextWhimAt = w.now + 20000 + w.rng.next() * 40000;
  const human = w.human;
  if (!human.dead && chebyshev(human, h) <= 6 && b.mode !== 'pk') {
    const c = human.character;
    heroSay(
      w,
      h,
      'comment',
      {
        player: c.name,
        plevel: c.level,
        weapon: w.data.items[c.equipment.mainHand?.itemId ?? '']?.name ?? 'as mãos',
      },
      90000,
    );
  }
  // atitude rara: vontade de PK (só fora do grupo; nunca ataca nem desafia quem está no grupo dele)
  const t = h.hero.temperament;
  if (
    !human.dead &&
    chebyshev(human, h) <= 6 &&
    b.mode !== 'pk' &&
    !w.social.pvp &&
    !sameParty(w, h.id, human.id) &&
    (t.bravery > 0.6 || b.mood < -0.2) &&
    w.rng.chance(0.04)
  ) {
    heroSay(w, h, 'pkWish', { player: human.character.name }, 600000);
  }
  // caçando sozinho mas querendo companhia, às vezes chama gente para caçar junto
  if (b.mode === 'hunt' && !partyOf(w, h.id) && companyOf(w, h) >= 2 && b.quarry && w.rng.chance(t.sociability * 0.15))
    heroSay(w, h, 'lfg', { monster: w.data.monsters[b.quarry]?.name ?? 'monstros', area: heroActivity(w, h) }, 12 * 60000);
  // às vezes muda de ideia no meio da caça (outra área com mais monstros)
  if (b.mode === 'hunt' && w.rng.chance(0.08)) {
    const q = chooseQuarry(w, h, w.rng.chance(0.4));
    if (q !== b.quarry) startHunt(w, h, q);
  }
}

/**
 * Reage como gente: na primeira vez que percebe a situação marca o momento, e só age depois do tempo de reação dele
 * (alguns décimos de segundo, varia um pouco a cada vez).
 */
export function reacted(w: World, h: HeroEntity, what: 'potion' | 'mana'): boolean {
  const n = h.brain.human.noticed;
  const since = n[what];
  if (since === undefined) {
    n[what] = w.now;
    return false;
  }
  return w.now - since >= profileOf(h).reactionMs * (0.8 + w.rng.next() * 0.5);
}

/** Pode deslogar/ficar AFK sem atrapalhar ninguém nem correr risco: fora de luta, de grupo com você e de PK. */
function freeToLeave(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  return (
    !h.dead &&
    b.mode !== 'pk' &&
    b.mode !== 'retreat' &&
    b.mode !== 'dead' &&
    b.mode !== 'recover' &&
    !humanInParty(w, h) &&
    !engagedByMonsters(w, h) &&
    !isPzLocked(w, h.id) &&
    !h.targetId
  );
}

/**
 * A rotina de quem joga de verdade (só no jogo, com `lifelike`): responde o que ficou "digitando", fica AFK de vez em
 * quando (e volta se alguém o ataca), e ao fim da sessão avisa que vai sair, vai a um lugar seguro e desloga — a
 * simulação o tira do mundo e ele volta depois de uma pausa, dizendo que voltou. Nunca sai de um grupo com você.
 * Retorna true se tomou conta do turno.
 */
export function humanRoutine(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  const hm = b.human;
  const prof = profileOf(h);
  // fala marcada ("digitando" a resposta)
  // (se acabou de falar outra coisa, espera a vez; depois de 10 s a conversa já passou)
  if (hm.pendingSay && w.now >= hm.pendingSay.at) {
    const p = hm.pendingSay;
    if (heroSay(w, h, p.key, p.vars, 0) || w.now - p.at > 10000) hm.pendingSay = null;
  }
  if (hm.justBack) {
    hm.justBack = false;
    heroSay(w, h, 'back', {}, 0);
  }
  if (!w.lifelike) return false;
  if (!hm.sessionEnds) hm.sessionEnds = w.now + (prof.sessionMin[0] + w.rng.next() * (prof.sessionMin[1] - prof.sessionMin[0])) * 60000;
  // AFK: parado no lugar seguro; volta na hora se alguém bate nele
  if (hm.afkUntil > w.now) {
    if (engagedByMonsters(w, h) || h.targetId) hm.afkUntil = 0;
    else return true;
  }
  // fim da sessão: avisa (cansado, depois tchau), vai ao templo e desloga
  if (!hm.leaving && w.now >= hm.sessionEnds - 5 * 60000 && w.now < hm.sessionEnds) heroSay(w, h, 'tired', {}, 10 * 60000);
  if (!hm.leaving && w.now >= hm.sessionEnds && freeToLeave(w, h)) {
    hm.leaving = true;
    if (partyOf(w, h.id)) {
      tellParty(w, h, 'bye');
      leaveParty(w, h.id);
    } else heroSay(w, h, 'bye', {}, 0);
  }
  if (hm.leaving) {
    if (humanInParty(w, h)) {
      // (alguém o chamou para um grupo com você no caminho: fica mais um pouco)
      hm.leaving = false;
      hm.sessionEnds = w.now + 20 * 60000;
      return false;
    }
    if (isPz(w.map, h.x, h.y) && !engagedByMonsters(w, h)) {
      hm.logoutReady = true;
      return true;
    }
    if (!isMoving(h, w.now) && !h.path?.length) {
      const spot = safeSpot(w);
      goTo(w, h, spot.x, spot.y, 150000, 2);
    }
    return true;
  }
  return false;
}

/** Cumprimenta quem chega perto na vila (e o outro responde depois de "digitar"); um cumprimento por pessoa a cada 10 min. */
export function greetNearby(w: World, h: HeroEntity): void {
  const hm = h.brain.human;
  if (h.brain.mode !== 'social' && h.brain.mode !== 'town') return;
  if (!w.rng.chance(h.hero.temperament.sociability * 0.4)) return;
  for (const o of w.heroes.values()) {
    if (o === h || o.dead || chebyshev(o, h) > 4 || o.brain.human.afkUntil > w.now) continue;
    if (w.now - (hm.greeted[o.id] ?? -Infinity) < 10 * 60000) continue;
    if (!heroSay(w, h, 'greetHero', { player: o.character.name }, 30000)) return;
    hm.greeted[o.id] = w.now;
    o.brain.human.greeted[h.id] = w.now;
    if (!o.brain.human.pendingSay)
      o.brain.human.pendingSay = { key: 'replyHero', vars: { player: h.character.name }, at: w.now + 1500 + w.rng.next() * 2500 };
    return;
  }
}

/** Parado, ninguém fica estático: olha para os lados de vez em quando. */
function fidget(w: World, h: HeroEntity): void {
  const hm = h.brain.human;
  if (w.now < hm.nextFidgetAt || isMoving(h, w.now) || h.path?.length) return;
  hm.nextFidgetAt = w.now + 2500 + w.rng.next() * 5000;
  const dirs = ['down', 'left', 'right', 'up'] as const;
  h.facing = dirs[w.rng.int(0, dirs.length - 1)]!;
}

/**
 * Quem está por perto reage ao que acontece com alguém (como num MMO de verdade): "gz" no nível novo, "F" na morte.
 * Cada um responde depois de "digitar" (1 a 4 s), e nem todo mundo fala (depende de quão sociável ele é).
 */
export function reactNearby(
  w: World,
  who: { id: string; x: number; y: number },
  key: 'congrats' | 'rip',
  vars: Record<string, string | number>,
): void {
  for (const o of w.heroes.values()) {
    if (o.id === who.id || o.dead || chebyshev(o, who) > 8 || o.brain.human.afkUntil > w.now || o.brain.human.pendingSay) continue;
    if (w.now - (o.brain.lastSpeech[key] ?? -Infinity) < 3 * 60000) continue;
    if (!w.rng.chance(0.25 + o.hero.temperament.sociability * 0.5)) continue;
    o.brain.human.pendingSay = { key, vars, at: w.now + 1000 + w.rng.next() * 3000 };
  }
}
