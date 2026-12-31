// Trips to town made as a group: who calls it, what is said and when.
import type { HeroLineKey } from '../../../domain/entities/definitions';
import { chebyshev } from '../../../domain/value-objects/position';
import type { HeroEntity } from '../../entities/types';
import type { World } from '../../simulation/World';
import { atWar, isPzLocked, partyOf } from '../../social/social';
import { townReason } from './decide';
import { groupLeader, humanInParty } from './group';
import { engagedByMonsters } from './loot';
import { inTown } from './moves';
import { canResupply, healLow, hpPct, LOW_POTIONS, needsRestock, potionsOf } from './supplies';
import { planTown } from './town';
import { heroSay } from './voice';

/** Depois deste tempo longe, a viagem avisada caduca (a próxima avisa de novo). */
const PARTY_TRIP_MS = 10 * 60000;

/**
 * Recado para o grupo: sai na hora, mesmo que ele tenha acabado de falar outra coisa. Com você no grupo, a `note` vai
 * também para o chat (longe dele o balão de fala não aparece na tela).
 */
export function tellParty(w: World, h: HeroEntity, key: HeroLineKey, vars: Record<string, string | number> = {}, note?: string): void {
  if (!partyOf(w, h.id)) return;
  h.brain.lastSpokeAt = -Infinity;
  heroSay(w, h, key, vars, 0);
  if (note && humanInParty(w, h))
    w.human.scope.events.emit('message', { text: `${h.character.name} ${note}`, kind: 'system' });
}

/** Motivo da ida à cidade, do jeito que ele conta para o grupo. */
const TRIP_WHY: Record<string, string> = {
  loot: 'vender o loot',
  'poucas poções': 'minhas poções estão acabando',
  mana: 'repor poções de mana',
  cura: 'repor poções de vida',
  'sem arma': 'estou sem arma',
  upgrade: 'comprar equipamento',
  'meta de equipamento': 'comprar equipamento',
};

export function tripReason(w: World, h: HeroEntity): string {
  const why = townReason(w, h);
  if (healLow(w, h)) return TRIP_WHY['poucas poções']!;
  if (needsRestock(w, h)) return TRIP_WHY.mana!;
  if (why) return TRIP_WHY[why] ?? why;
  if (potionsOf(w, h) <= LOW_POTIONS + 1) return 'minhas poções estão acabando';
  return hpPct(h) < 0.65 ? 'preciso me curar' : 'vender o loot e repor poções';
}

/** Avisa o grupo que vai à cidade (uma vez por viagem). O líder herói chama todo mundo para ir junto. */
export function announceTrip(w: World, h: HeroEntity, reason: string, key?: HeroLineKey): void {
  const b = h.brain;
  const party = partyOf(w, h.id);
  if (!party || (b.partyTrip && w.now - b.partyTrip.at < PARTY_TRIP_MS)) return;
  const leader = groupLeader(w, h);
  b.partyTrip = { at: w.now, why: reason };
  // o grupo já está na cidade com o líder: ele só passa nas lojas, não está largando ninguém
  if (leader && inTown(w, leader)) return void heroSay(w, h, 'partyTown', { reason }, 60000);
  if (!leader && party.formation !== 'free')
    return tellParty(w, h, 'partyTownLead', { reason }, `está levando o grupo à cidade: ${reason}.`);
  tellParty(w, h, key ?? 'partyTown', { reason, potions: potionsOf(w, h) }, `foi à cidade: ${reason}. Volta em seguida.`);
}

/**
 * Longe do grupo: se nenhuma rotina avisou (recuou ferido, por exemplo), avisa assim que se afasta; de volta para perto
 * do líder, conta que voltou.
 */
export function partyTripTick(w: World, h: HeroEntity): void {
  const b = h.brain;
  const party = partyOf(w, h.id);
  if (!party) {
    b.partyTrip = null;
    return;
  }
  const leader = groupLeader(w, h);
  const away = b.mode === 'town' || b.mode === 'retreat';
  if (!b.partyTrip) {
    if (away && leader && !leader.dead && !inTown(w, leader) && chebyshev(leader, h) > 8)
      announceTrip(w, h, b.fleeFrom ? 'estou sem poção e tem gente atrás de mim' : tripReason(w, h));
    return;
  }
  if (w.now - b.partyTrip.at > PARTY_TRIP_MS) b.partyTrip = null;
  else if (!away && !leader) b.partyTrip = null; // o líder leva o grupo com ele: não precisa dizer que voltou
  else if (!away && leader && chebyshev(leader, h) <= 8) {
    b.partyTrip = null;
    if (inTown(w, leader)) return; // (o grupo ainda está na cidade)
    const potions = potionsOf(w, h);
    tellParty(w, h, 'partyBack', { potions }, `voltou ao grupo com ${potions} poções.`);
  }
}

/**
 * Líder herói: metade ou mais dos heróis do grupo com a poção no fim (e dinheiro para repor)? Vão todos juntos à cidade,
 * em vez de cada um sair por sua conta e o grupo se desfazer. Retorna true se convocou.
 */
export function leadPartyTown(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  const party = partyOf(w, h.id);
  if (!party || party.leaderId !== h.id || party.formation === 'free' || w.now < (b.nextPartyTripAt ?? 0)) return false;
  b.nextPartyTripAt = w.now + 5000;
  if (atWar(w) || engagedByMonsters(w, h) || isPzLocked(w, h.id) || inTown(w, h)) return false;
  const team = party.members.map((id) => w.heroes.get(id)).filter((a): a is HeroEntity => !!a && !a.dead);
  const short = team.filter((a) => a.brain.mode !== 'town' && potionsOf(w, a) <= LOW_POTIONS + 1 && canResupply(w, a));
  if (team.length < 2 || !short.length || short.length * 2 < team.length) return false;
  b.nextPartyTripAt = w.now + 3 * 60000;
  b.townWhy = 'o grupo precisa repor';
  announceTrip(w, h, 'o grupo está ficando sem poção');
  planTown(w, h);
  // o líder não tem nada a resolver: leva o grupo mesmo assim (acerta a bolsa no banco e espera por eles)
  if (b.mode !== 'town') planTown(w, h, [{ kind: 'bank', op: 'settle' }]);
  return true;
}
