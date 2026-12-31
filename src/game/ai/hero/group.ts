// Group life: joining, inviting, leaving, being called by the player.
import { chebyshev } from '../../../domain/value-objects/position';
import { setTarget } from '../../combat/combat';
import type { HeroEntity, PlayerEntity } from '../../entities/types';
import { asActor, type World } from '../../simulation/World';
import {
  acceptInvite,
  actorById,
  atWar,
  declineInvite,
  invite,
  isPzLocked,
  isWarAlly,
  leaveParty,
  partyOf,
  pendingInviteFor,
  sameParty,
} from '../../social/social';
import { alliesAround } from '../heroThreat';
import { followingHuman, walkToLeader } from './follow';
import { engagedByMonsters } from './loot';
import { inTown } from './moves';
import { tellParty } from './partyTrips';
import { setMode } from './state';
import { synergy } from './support';
import { keepHaste } from './training';
import { affinityOf, changeAffinity, heroSay } from './voice';

/** Aviso de poções: com você de líder, o herói avisa quando restam até tantas poções de vida. */
export const POTION_WARNING = 5;

/**
 * Leal a você: está no seu grupo com você de líder (seguindo) ou foi chamado por você. Não foge, não vai à vila por
 * conta própria e não sai do grupo — faz de tudo para ficar perto de você.
 */
export function loyalToHuman(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  if ((b.summonedUntil ?? 0) > w.now && b.summonTo === w.human.id) return true;
  const l = groupLeader(w, h);
  return !!l && l.id === w.human.id && followingHuman(w, h);
}

/** Rede de segurança: se algo o mandou recuar ou à vila longe de você, volta a seguir. */
export function stayWithHuman(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (h.dead || !loyalToHuman(w, h) || b.dryRun) return;
  const back = followingHuman(w, h) ? 'follow' : 'decide';
  if (b.mode === 'retreat') setMode(w, h, back);
  else if (b.mode === 'town' && !b.townOrdered && !inTown(w, w.human)) setMode(w, h, back);
}

/** De quantos ele quer o grupo hoje (1 = sozinho). Na guerra de cada um por si todos pensam em bando, como antes. */
export function companyOf(w: World, h: HeroEntity): number {
  return atWar(w) ? 4 : (h.brain.session?.company ?? 1);
}

/** Aceita um grupo deste tamanho? Quem quer companhia tolera um a mais do que pediu; quem quer ficar só, ninguém. */
function acceptsSize(w: World, h: HeroEntity, size: number): boolean {
  const want = companyOf(w, h);
  return size <= 1 || (want > 1 && size <= want + 1);
}

/** O grupo pode crescer? O líder vai até o tamanho que ele quer, se todos os outros aceitarem mais um. */
function partyCanGrow(w: World, leader: HeroEntity, members: readonly string[]): boolean {
  const size = members.length + 1;
  return size <= companyOf(w, leader) && members.every((id) => { const o = w.heroes.get(id); return !o || acceptsSize(w, o, size); });
}

/** Quem lidera: o Knight (tanque) e, empatando, o de maior nível. */
const leaderScore = (x: PlayerEntity): number =>
  x.character.level + (x.character.vocation === 'knight' ? 4 : 0);

function leaveHeroParty(w: World, h: HeroEntity, why: 'town' | 'time' | 'gap', reason: string): void {
  if (!partyOf(w, h.id) || humanInParty(w, h)) return;
  tellParty(w, h, 'partyGoodbye', { reason });
  leaveParty(w, h.id);
  h.brain.nextGroupAt = w.now + (why === 'town' ? 3 : 1 + w.rng.next() * 3) * 60000;
  h.brain.groupUntil = 0;
}

/**
 * Os heróis se juntam e se separam por conta própria: duplas, trios ou quartetos, quando quiserem. Grupos com o
 * jogador humano são decididos por ele; os só de heróis duram alguns minutos e se desfazem quando um precisa da vila.
 */
export function heroGroupLife(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (b.mode === 'dead' || b.mode === 'pk' || b.mode === 'raid' || w.now < (b.groupThinkAt ?? 0)) return;
  // guerra de guildas: o grupo é a guilda inteira (fixo)
  if (w.social.war.mode === 'guilds') return;
  b.groupThinkAt = w.now + 4000 + w.rng.next() * 4000;
  const party = partyOf(w, h.id);
  if (party) {
    if (humanInParty(w, h)) return;
    const leader = actorById(w, party.leaderId);
    if (!leader || leader.dead) return;
    // (cada um por si: grupos de ocasião, mais curtos)
    if (!b.groupUntil)
      b.groupUntil = w.now + (atWar(w) ? 4 + w.rng.next() * 10 : 8 + w.rng.next() * 17) * 60000;
    // cansou do grupo, nível muito diferente ou o líder foi para longe demais
    // (não larga o time no meio de uma luta: espera acabar)
    const busy = engagedByMonsters(w, h) || alliesAround(w, h).some((a) => 'brain' in a && engagedByMonsters(w, a as HeroEntity));
    if (w.now > b.groupUntil && !busy) return leaveHeroParty(w, h, 'time', 'vou caçar sozinho um pouco');
    // mudou de ideia: hoje quer menos gente (ou ninguém) por perto
    if (!acceptsSize(w, h, party.members.length) && !busy) return leaveHeroParty(w, h, 'time', 'vou caçar sozinho um pouco');
    if (Math.abs(leader.character.level - h.character.level) > 10 && !busy)
      return leaveHeroParty(w, h, 'gap', 'nossos níveis ficaram muito diferentes');
    // (quem foi repor na vila volta para o grupo: só desiste se o líder sumiu de vez no mapa)
    if (leader.id !== h.id && chebyshev(leader, h) > (['town', 'follow', 'retreat', 'recover'].includes(b.mode) ? 160 : 40))
      return leaveHeroParty(w, h, 'gap', 'a gente se afastou demais');
    // o líder convida mais um enquanto todos aceitam mais gente
    if (party.leaderId !== h.id || !partyCanGrow(w, h, party.members)) return;
  } else if (
    companyOf(w, h) < 2 || // hoje prefere caçar sozinho
    w.now < b.nextGroupAt ||
    (b.mode !== 'hunt' && b.mode !== 'decide') ||
    (isPzLocked(w, h.id) && !atWar(w))
  )
    return;
  // (cada um por si: uns andam em bando, outros preferem ir sozinhos — o temperamento decide)
  else if (!w.rng.chance(0.3 + h.hero.temperament.sociability * 0.3 + (atWar(w) ? 0.1 : 0))) return; // gosta de caçar em grupo (a margem sobe e rende mais)
  if (pendingInviteFor(w, h.id)) return;
  const mine = partyOf(w, h.id);
  const size = (mine?.members.length ?? 1) + 1;
  // candidatos: heróis livres e por perto; o convite só parte de quem lideraria o grupo
  const picks = [...w.heroes.values()]
    .filter(
      (o) =>
        o.id !== h.id &&
        !o.dead &&
        !partyOf(w, o.id) &&
        !pendingInviteFor(w, o.id) &&
        w.now >= o.brain.nextGroupAt &&
        // (de vez em quando chama quem não quer, e ouve um não)
        (acceptsSize(w, o, size) || (companyOf(w, o) === 1 && w.rng.chance(0.04))) &&
        o.brain.mode !== 'pk' &&
        o.brain.mode !== 'town' &&
        chebyshev(o, h) <= 25,
    )
    .filter(
      (o) =>
        Math.abs(o.character.level - h.character.level) <= (atWar(w) ? 12 : 7) &&
        affinityOf(h, o.id) > -0.3 &&
        affinityOf(o, h.id) > -0.3 &&
        // guerra de guildas: só com a própria guilda; e ninguém chama para o grupo quem está tentando matar
        (w.social.war.mode !== 'guilds' || isWarAlly(w, h.id, o.id)) &&
        o.brain.pkTargetId !== h.id &&
        b.pkTargetId !== o.id,
    )
    .filter((o) =>
      mine ? true : leaderScore(h) > leaderScore(o) || (leaderScore(h) === leaderScore(o) && h.id < o.id),
    )
    .map((o) => ({
      o,
      score:
        synergy(h.character.vocation, o.character.vocation) -
        chebyshev(o, h) * 0.02 +
        affinityOf(h, o.id) * 0.3 +
        (companyOf(w, o) === companyOf(w, h) ? 0.5 : 0), // quem quer um trio procura quem também quer
    }))
    .sort((x, y) => y.score - x.score);
  const pick = picks[0];
  if (!pick || pick.score < 0.25) return;
  if (invite(w, h.id, pick.o.id)) return;
  if (!mine) b.groupUntil = w.now + (8 + w.rng.next() * 17) * 60000;
  heroSay(w, h, 'invite', { player: pick.o.character.name }, 30000);
  // o convidado responde logo (heróis não fazem o outro esperar)
  asActor(w, pick.o, () => answerInviteNow(w, pick.o));
}

/** Líder do grupo do herói (jogador ou outro herói); null se não está num grupo ou ele mesmo é o líder. */
export function groupLeader(w: World, h: HeroEntity): PlayerEntity | null {
  const p = partyOf(w, h.id);
  if (!p || p.leaderId === h.id) return null;
  return actorById(w, p.leaderId);
}

/** O grupo tem o jogador humano dentro? (grupos só de heróis se formam e se desfazem sozinhos) */
export function humanInParty(w: World, h: HeroEntity): boolean {
  return !!partyOf(w, h.id)?.members.includes(w.human.id);
}

export function canInviteHuman(w: World, h: HeroEntity): boolean {
  const human = w.human;
  return (
    !human.dead &&
    companyOf(w, h) >= 2 &&
    w.now >= h.brain.nextInviteAt &&
    chebyshev(human, h) <= 10 &&
    !partyOf(w, human.id) &&
    !partyOf(w, h.id) &&
    affinityOf(h, human.id) > 0.05 &&
    Math.abs(human.character.level - h.character.level) <= 8 &&
    !pendingInviteFor(w, human.id)
  );
}

export function inviteHuman(w: World, h: HeroEntity): void {
  h.brain.nextInviteAt = w.now + 5 * 60000;
  if (invite(w, h.id, w.human.id)) return;
  heroSay(w, h, 'invite', { player: w.human.character.name }, 0);
}

/** Responde a convites de grupo depois de "pensar" um pouco, conforme a relação e o temperamento. */
export function handleInvites(w: World, h: HeroEntity): void {
  const inv = pendingInviteFor(w, h.id);
  if (!inv) {
    h.brain.inviteSeenAt = 0;
    return;
  }
  if (!h.brain.inviteSeenAt) {
    h.brain.inviteSeenAt = w.now;
    return;
  }
  if (w.now - h.brain.inviteSeenAt < 1500 + w.rng.next() * 1500) return;
  answerInviteNow(w, h);
}

/** Responde o convite pendente na hora. Convite do jogador humano: aceita, salvo rixa ou relação ruim. */
export function answerInviteNow(w: World, h: HeroEntity): void {
  const inv = pendingInviteFor(w, h.id);
  if (!inv) return;
  h.brain.inviteSeenAt = 0;
  const t = h.hero.temperament;
  const from = actorById(w, inv.fromId);
  const aff = affinityOf(h, inv.fromId);
  const grudge = h.brain.grudge?.id === inv.fromId && w.now < h.brain.grudge.until;
  const levelGap = from ? Math.abs(from.character.level - h.character.level) : 99;
  const hostile = grudge || h.brain.pkTargetId === inv.fromId || h.brain.raidTargetId === inv.fromId;
  // convite do jogador humano nunca é recusado (sai de qualquer outro grupo); entre heróis, conforme a relação
  const fromHuman = inv.fromId === w.human.id;
  const chance = fromHuman
    ? 1
    : hostile
      ? 0
      : companyOf(w, h) < 2
        ? Math.max(0, aff - 0.4) * 0.4 // hoje quer ficar sozinho: só um bom amigo o convence
        : (atWar(w) ? 0.55 : 0.45) + t.sociability * 0.45 + aff * 0.5 - (levelGap > 10 ? 0.3 : 0);
  if (fromHuman || w.rng.chance(Math.max(0, Math.min(0.97, chance)))) {
    if (fromHuman && hostile) {
      h.brain.grudge = null;
      h.brain.pkTargetId = null;
    }
    // um amigo o convenceu: passa a querer dupla
    if (!fromHuman && h.brain.session?.company === 1) h.brain.session.company = 2;
    const wasFree = !partyOf(w, h.id);
    if (acceptInvite(w, h.id, inv.fromId)) return declineInvite(w, h.id);
    changeAffinity(h, inv.fromId, 0.1);
    h.brain.groupUntil = w.now + (8 + w.rng.next() * 17) * 60000;
    if (wasFree || from?.id === w.human.id)
      heroSay(w, h, 'inviteAccept', { player: from?.character.name ?? '' }, 0);
    setMode(w, h, followingHuman(w, h) ? 'follow' : 'decide');
  } else {
    declineInvite(w, h.id);
    heroSay(w, h, 'inviteDecline', { player: from?.character.name ?? '' }, 0);
  }
}

/**
 * Botão "Chamar" do painel do grupo: o herói para o que estiver fazendo e vai até o líder (se ele próprio for o
 * líder, vai até quem chamou). Chega a 2 tiles e volta a seguir o grupo.
 */
export function summonHero(w: World, h: HeroEntity, callerId: string): boolean {
  const party = partyOf(w, h.id);
  if (!party || h.dead || !party.members.includes(callerId)) return false;
  // chamado por você: vai até você (não até o líder) e insiste até chegar
  const byHuman = callerId === w.human.id;
  h.brain.summonedUntil = w.now + (byHuman ? 10 * 60000 : 90000);
  h.brain.summonTo = byHuman || party.leaderId === h.id ? callerId : party.leaderId;
  asActor(w, h, () => {
    setTarget(w, null);
    h.path = null;
    h.pathGoal = null;
    h.brain.walkReq = null;
    if (h.brain.mode !== 'follow') setMode(w, h, 'follow');
  });
  return true;
}

export function summoned(w: World, h: HeroEntity): void {
  const b = h.brain;
  const to = actorById(w, b.summonTo);
  if (!to || to.dead || !sameParty(w, h.id, to.id)) {
    b.summonedUntil = 0;
    return;
  }
  if (h.targetId) setTarget(w, null);
  if (chebyshev(to, h) <= 2) {
    b.summonedUntil = 0;
    h.path = null;
    heroSay(w, h, 'followLeader', { player: to.character.name }, 5 * 60000);
    return setMode(w, h, followingHuman(w, h) ? 'follow' : 'decide');
  }
  keepHaste(w, h);
  walkToLeader(w, h, to, { x: to.x, y: to.y, near: 2 }, chebyshev(to, h) > 15);
}
