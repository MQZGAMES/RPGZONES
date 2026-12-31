// One think step of a hero, written as data: an ordered list of rules, from staying alive to small talk.
//
// How to evolve it (see docs/AI.md):
//  - each rule does one thing; returning true ends the step (the rules below it do not run);
//  - the order IS the priority: to change what matters more, move the line;
//  - the last rule is the routine of the current mode (MODES), the slowest kind of decision;
//  - `h.brain.rule` holds the rule that ended the last step: it is what the diagnostics panel and the scorecard read.
import type { HeroEntity } from '../../entities/types';
import { isMoving } from '../../movement/movement';
import type { World } from '../../simulation/World';
import { actorById, attackedRecently, atWar, partyOf } from '../../social/social';
import { standForTrade, waitsForTrade } from '../../social/tradeService';
import { watchDanger } from './danger';
import { deadTick } from './death';
import { decide } from './decide';
import { follow, followingHuman } from './follow';
import { handleInvites, heroGroupLife, stayWithHuman, summoned } from './group';
import { hunt } from './hunt';
import { engagedByMonsters } from './loot';
import { goTo, sidestep, strongerPlayerNear, unstick } from './moves';
import { callForHelp, orderTick } from './orders';
import { partyTripTick } from './partyTrips';
import { pk, plannedRevenge, selfDefense, thinkPvp } from './pvp';
import { recover, retreat } from './retreat';
import { greetNearby, humanRoutine, social, whims } from './social';
import { type HeroMode, setMode, THINK_MS } from './state';
import { redCautious } from './supplies';
import { supportParty } from './support';
import { breakOut, fightBack, survive } from './survival';
import { town } from './town';
import { conjurePotions, train } from './training';
import { heroSay } from './voice';
import { raid, thinkWar, warChooser, warPkCheck } from './war';

type Think = (w: World, h: HeroEntity) => unknown;

export interface Rule {
  /** Stable name, shown in the diagnostics and in the scorecard. */
  id: string;
  /** Cheap test before running (absent = always). */
  when?: (w: World, h: HeroEntity) => boolean;
  /** Does the job. In a rule with `ends`, true means "this was my step": nothing below it runs. */
  run: Think;
  /** Can this rule end the step? Without it, whatever `run` returns is ignored. */
  ends?: boolean;
}

/** Routine of each mode: runs when no rule above it took the step. */
const MODES: Record<HeroMode, Think> = {
  decide,
  hunt: (w, h) => hunt(w, h, false),
  train,
  town,
  social,
  retreat,
  recover,
  dead: (w, h) => setMode(w, h, 'decide'),
  follow,
  pk,
  raid,
};

const calm = (_w: World, h: HeroEntity) => h.brain.mode !== 'retreat';

/** Em grupo o herói segue a dinâmica do líder: não escolhe vítimas de PK sozinho (no treino entre membros, sim). */
const solo = (w: World, h: HeroEntity) => {
  const group = partyOf(w, h.id);
  return !group || !!group.friendlyFire;
};

export const RULES: readonly Rule[] = [
  // ---- 1. corpo: não ficar preso, não morrer
  { id: 'walk', run: keepWalking },
  { id: 'survive', run: survive },
  { id: 'stay-with-human', run: stayWithHuman },
  { id: 'red-skull-caution', when: (_w, h) => h.brain.mode === 'hunt', run: leaveStronger },
  // a cura do grupo vem antes de qualquer outra decisão (até do "jeito de gente": o curandeiro não some no AFK com o
  // time apanhando)
  { id: 'support-party', when: (w, h) => !!partyOf(w, h.id), run: supportParty },
  // com a janela de troca aberta com ele, espera parado (apanhando, luta)
  { id: 'trading', ends: true, when: waitsForTrade, run: standForTrade },
  // ---- 2. gente: resposta "digitando", AFK, fim de sessão (sair e voltar depois)
  { id: 'human-routine', ends: true, run: humanRoutine },
  { id: 'call-for-help', run: callForHelp },
  // ---- 3. ordens do grupo: chamado larga tudo; só as poções continuam valendo
  {
    id: 'summoned',
    ends: true,
    when: (w, h) =>
      (h.brain.summonedUntil ?? 0) > w.now && (h.brain.mode !== 'retreat' || h.brain.summonTo === w.human.id),
    run: (w, h) => (summoned(w, h), true),
  },
  { id: 'order', ends: true, when: (_w, h) => !!h.brain.order, run: obeyOrder },
  // ---- 4. briga em que ele já está
  { id: 'fight-back', run: fightBack },
  // (antes de abrir caminho num cerco: a briga com gente que não leva a nada é largada mesmo assim)
  { id: 'war-pk-check', when: (w, h) => h.brain.mode === 'pk' && atWar(w), run: dropUselessFight },
  { id: 'break-out', ends: true, run: breakOut },
  { id: 'unstick', run: unstick },
  // ---- 5. vida em grupo
  { id: 'group-life', run: heroGroupLife },
  { id: 'party-trip', run: partyTripTick },
  { id: 'invites', run: handleInvites },
  { id: 'group-pk', when: (w, h) => h.brain.mode === 'pk' && !solo(w, h), run: leaveOwnPk },
  // ---- 6. perigo e gente: guerra, legítima defesa (vale sempre), jogadores perigosos, vingança, PK
  { id: 'war', ends: true, when: calm, run: thinkWar },
  { id: 'self-defense', ends: true, when: calm, run: selfDefense },
  { id: 'danger', ends: true, run: watchDanger },
  // (sozinho ou como líder do grupo: os membros atacam o alvo do líder)
  {
    id: 'revenge',
    ends: true,
    when: (w, h) => calm(w, h) && (solo(w, h) || partyOf(w, h.id)?.leaderId === h.id),
    run: plannedRevenge,
  },
  { id: 'pvp', ends: true, when: (w, h) => calm(w, h) && solo(w, h), run: thinkPvp },
  // ---- 7. rotina
  { id: 'follow-human', run: followIfAsked },
  { id: 'conjure-potions', run: conjurePotions },
  { id: 'whims', run: whims },
  { id: 'greet', run: greetNearby },
];

export function updateHeroBrain(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (w.now < b.nextThinkAt) return;
  b.nextThinkAt = w.now + THINK_MS;
  if (h.dead) return deadTick(w, h);
  for (let i = 0; i < RULES.length; i++) {
    const r = RULES[i]!;
    if (r.when && !r.when(w, h)) continue;
    if (r.run(w, h) === true && r.ends) {
      b.rule = r.id;
      return;
    }
  }
  b.rule = b.mode;
  MODES[b.mode](w, h);
}

/** Parado com caminho por mais de 2,5 s (alguém no corredor, porta, ponte): desvia e tenta de novo. */
function keepWalking(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (h.x !== b.lastPos.x || h.y !== b.lastPos.y) b.lastPos = { x: h.x, y: h.y, at: w.now };
  if (w.now - b.lastPos.at > 2500 && h.path?.length && !isMoving(h, w.now)) {
    b.lastPos.at = w.now;
    const goal = h.pathGoal;
    sidestep(w, h);
    h.path = null;
    if (goal) goTo(w, h, goal.x, goal.y);
  }
  if ((partyOf(w, h.id)?.members.length ?? 0) >= 3) b.bigGroupUntil = w.now + 10 * 60000;
}

/** Caveira vermelha depois de morrer: personagem mais forte chegou perto da caça — troca de área. */
function leaveStronger(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (!redCautious(w, h) || engagedByMonsters(w, h) || !strongerPlayerNear(w, h, h, 10)) return;
  if (b.quarry) b.avoid[b.quarry] = w.now + 5 * 60000;
  heroSay(w, h, 'dangerSeen', { player: 'alguém mais forte' }, 120000);
  setMode(w, h, 'decide');
}

/** Ordem tática do jogador (painel do grupo): atacar o alvo dele ou segurar a posição. */
function obeyOrder(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  if (b.order && (w.now > b.order.until || !partyOf(w, h.id))) b.order = null;
  return !!b.order && b.mode !== 'retreat' && !!orderTick(w, h);
}

function dropUselessFight(w: World, h: HeroEntity): void {
  const v = actorById(w, h.brain.pkTargetId);
  if (v) warPkCheck(w, h, v);
}

/** Em grupo o PK é o do líder; ficam a legítima defesa e, na guerra, o alvo de quem escolhe pelo grupo. */
function leaveOwnPk(w: World, h: HeroEntity): void {
  if (!(atWar(w) && warChooser(w, h)) && !attackedRecently(w, h.brain.pkTargetId ?? '', h.id, 10000))
    setMode(w, h, 'decide');
}

function followIfAsked(w: World, h: HeroEntity): void {
  const m = h.brain.mode;
  if (m !== 'pk' && m !== 'retreat' && m !== 'town' && m !== 'follow' && followingHuman(w, h)) setMode(w, h, 'follow');
}
