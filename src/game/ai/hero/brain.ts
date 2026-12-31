// One think step of a hero: the ordered list of concerns, from staying alive to small talk.
import { respawnPlayer } from '../../combat/combat';
import type { HeroEntity } from '../../entities/types';
import { isMoving } from '../../movement/movement';
import type { World } from '../../simulation/World';
import { actorById, attackedRecently, atWar, isPzLocked, partyOf, skullOf } from '../../social/social';
import { watchDanger } from './danger';
import { decide } from './decide';
import { follow, followingHuman } from './follow';
import { restoreMainWeapon } from './gear';
import { handleInvites, heroGroupLife, stayWithHuman, summoned } from './group';
import { hunt } from './hunt';
import { engagedByMonsters } from './loot';
import { goTo, sidestep, strongerPlayerNear, unstick } from './moves';
import { callForHelp, orderTick } from './orders';
import { partyTripTick, tellParty } from './partyTrips';
import { pk, plannedRevenge, selfDefense, thinkPvp } from './pvp';
import { monsterIdByName } from './quarry';
import { recover, retreat } from './retreat';
import { greetNearby, humanRoutine, social, whims } from './social';
import { type HeroMode, setMode, THINK_MS } from './state';
import { canResupply, redCautious } from './supplies';
import { supportParty } from './support';
import { breakOut, fightBack, survive } from './survival';
import { planTown, town } from './town';
import { conjurePotions, idleTraining, train } from './training';
import { heroSay } from './voice';
import { raid, thinkWar, warChooser, warPkCheck } from './war';

export function updateHeroBrain(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (w.now < b.nextThinkAt) return;
  b.nextThinkAt = w.now + THINK_MS;
  if (h.dead) {
    if (b.mode !== 'dead') {
      b.mode = 'dead';
      b.deadAt = w.now;
      b.mood = Math.max(-1, b.mood - 0.6);
    } else if (w.now - b.deadAt > 5000) {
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
        planTown(w, h, undefined, 'decide', true);
        if ((b.mode as HeroMode) === 'town') {
          b.townOrdered = true;
          b.partyTrip = { at: w.now, why: 'morreu' };
          tellParty(w, h, 'deathRestock', {}, 'morreu e foi comprar poções. Volta em seguida.');
        }
      }
    }
    return;
  }
  // anda preso? replaneja
  if (h.x !== b.lastPos.x || h.y !== b.lastPos.y) b.lastPos = { x: h.x, y: h.y, at: w.now };
  // parado com caminho por mais de 2,5 s (alguém no corredor, porta, ponte): desvia e tenta de novo
  const stuck = w.now - b.lastPos.at > 2500 && !!h.path?.length && !isMoving(h, w.now);
  if (stuck) {
    b.lastPos.at = w.now;
    const goal = h.pathGoal;
    sidestep(w, h);
    h.path = null;
    if (goal) goTo(w, h, goal.x, goal.y);
  }
  if ((partyOf(w, h.id)?.members.length ?? 0) >= 3) b.bigGroupUntil = w.now + 10 * 60000;
  survive(w, h);
  stayWithHuman(w, h);
  // caveira vermelha depois de morrer: personagem mais forte chegou perto da caça — troca de área
  if (b.mode === 'hunt' && redCautious(w, h) && !engagedByMonsters(w, h) && strongerPlayerNear(w, h, h, 10)) {
    if (b.quarry) b.avoid[b.quarry] = w.now + 5 * 60000;
    heroSay(w, h, 'dangerSeen', { player: 'alguém mais forte' }, 120000);
    setMode(w, h, 'decide');
  }
  // a cura do grupo vem antes de qualquer outra decisão (até do "jeito de gente": o curandeiro não some no AFK com o
  // time apanhando)
  if (partyOf(w, h.id)) supportParty(w, h);
  // jeito de gente: resposta "digitando", AFK, fim de sessão (sair e voltar depois)
  if (humanRoutine(w, h)) return;
  callForHelp(w, h);
  // chamado pelo grupo: larga tudo (caça, vila, loot) e vai até o líder; só as poções continuam valendo
  if ((b.summonedUntil ?? 0) > w.now && (b.mode !== 'retreat' || b.summonTo === w.human.id)) return summoned(w, h);
  // ordem tática do jogador (painel do grupo): atacar o alvo dele ou segurar a posição
  if (b.order && (w.now > b.order.until || !partyOf(w, h.id))) b.order = null;
  if (b.order && b.mode !== 'retreat' && orderTick(w, h)) return;
  fightBack(w, h);
  // (antes de abrir caminho num cerco: a briga com gente que não leva a nada é largada mesmo assim)
  if (b.mode === 'pk' && atWar(w)) {
    const v = actorById(w, b.pkTargetId);
    if (v) warPkCheck(w, h, v);
  }
  if (breakOut(w, h)) return;
  unstick(w, h);
  heroGroupLife(w, h);
  partyTripTick(w, h);
  handleInvites(w, h);
  // em grupo o herói segue a dinâmica do líder: não escolhe vítimas de PK sozinho (só ataca as do líder, ver follow)
  // (no treino entre membros, friendlyFire, ele continua revidando)
  const group = partyOf(w, h.id);
  const solo = !group || group.friendlyFire;
  // em grupo o PK é o do líder, mas a legítima defesa vale sempre
  // (na guerra o líder escolhe as vítimas do grupo: o PK dele continua)
  if (
    b.mode === 'pk' &&
    !solo &&
    !(atWar(w) && warChooser(w, h)) &&
    !attackedRecently(w, b.pkTargetId ?? '', h.id, 10000)
  )
    setMode(w, h, 'decide');
  // guerra: olha em volta antes de tudo — foge do que não aguenta, ataca o que vale a pena
  if (b.mode !== 'retreat' && thinkWar(w, h)) return;
  if (b.mode !== 'retreat' && selfDefense(w, h)) return;
  if (watchDanger(w, h)) return;
  // revanche planejada: sozinho ou como líder do grupo (os membros atacam o alvo do líder)
  if (b.mode !== 'retreat' && (solo || group?.leaderId === h.id) && plannedRevenge(w, h)) return;
  if (b.mode !== 'retreat' && solo && thinkPvp(w, h)) return;
  if (
    b.mode !== 'pk' &&
    b.mode !== 'retreat' &&
    b.mode !== 'town' &&
    followingHuman(w, h) &&
    b.mode !== 'follow'
  )
    setMode(w, h, 'follow');
  conjurePotions(w, h);
  idleTraining(w, h);
  whims(w, h);
  greetNearby(w, h);
  switch (b.mode) {
    case 'decide':
      decide(w, h);
      break;
    case 'hunt':
      hunt(w, h, false);
      break;
    case 'train':
      train(w, h);
      break;
    case 'town':
      town(w, h);
      break;
    case 'social':
      social(w, h);
      break;
    case 'retreat':
      retreat(w, h);
      break;
    case 'recover':
      recover(w, h);
      break;
    case 'dead':
      setMode(w, h, 'decide');
      break;
    case 'follow':
      follow(w, h);
      break;
    case 'pk':
      pk(w, h);
      break;
    case 'raid':
      raid(w, h);
      break;
  }
}
