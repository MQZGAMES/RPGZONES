// What to do next: town, hunt, explore, socialize, raid.
import { countItem, freeSlots } from '../../../domain/rules/inventory';
import { chebyshev } from '../../../domain/value-objects/position';
import type { HeroEntity, PlayerEntity } from '../../entities/types';
import type { World } from '../../simulation/World';
import { actorById, atWar, canAttackActor, isPzLocked, partyOf, sameParty } from '../../social/social';
import { isPz } from '../../world/GameMap';
import { ROLES } from '../heroRoles';
import { rollSession, sessionTuning, worstKiller } from '../heroSession';
import { personaOf } from '../heroTactics';
import { power } from '../heroWar';
import { strengthWithAllies } from './danger';
import { followingHuman } from './follow';
import { bestUpgrade, equipBagUpgrades, goalOffer, lootValue, nextUpgrade, updateGoal } from './gear';
import { canInviteHuman, humanInParty, inviteHuman, loyalToHuman } from './group';
import { startHunt } from './hunt';
import { inTown, npcByShop } from './moves';
import { levelGapOk, onTruce, waitOutLock } from './pvp';
import { chooseQuarry } from './quarry';
import { maybeRecoverGrave } from './retreat';
import { setMode, TRAINING_WEAPON } from './state';
import {
  healGoal,
  hpPct,
  manaGoal,
  manaRestockCost,
  manaStock,
  potionHeal,
  potionPrice,
  potionsOf,
  pvpStocked,
  unarmed,
  warStocked,
} from './supplies';
import { supplyPlan } from './supplyPlan';
import { planTown } from './town';
import { startTraining } from './training';
import { affinityOf, changeAffinity, heroSay, huntLevels } from './voice';
import { pickRaidTarget, startRaid, warChooser, warRecovering } from './war';

/** Quanto loot (em múltiplos do que ele costuma juntar) paga uma viagem só para vender. */
const LOOT_TRIP = 8;

/** Vale a viagem à vila? Só com motivo de verdade (mochila cheia, loot que compensa, poções acabando
 * com ouro para repor de uma vez, upgrade ao alcance) — viagens curtas e frequentes matam a caça. */
export function needsTown(w: World, h: HeroEntity): boolean {
  const why = townReason(w, h);
  if (why) h.brain.townWhy = why;
  return !!why;
}

export function townReason(w: World, h: HeroEntity): string | null {
  if (isPzLocked(w, h.id)) return null; // com PZ lock não entra em lojas/templo
  const t = h.hero.temperament;
  const c = h.character;
  if (freeSlots(c.inventory) < 2) return 'mochila cheia';
  // acabou de voltar da vila: só a mochila cheia ou a falta de poções justifica outra viagem (evita o vai e volta)
  const price = potionPrice(w);
  const spendable = c.gold + lootValue(w, h) + c.bankGold;
  if (w.now < h.brain.nextTownAt)
    return w.now > h.brain.nextTownAt - 3 * 60000 && potionsOf(w, h) <= 1 && spendable >= price * 12 ? 'poucas poções' : null;
  // perdeu a arma numa morte e já tem ouro (bolsa, banco ou loot) para uma: é a primeira coisa a resolver — antes ele
  // ficava horas caçando desarmado, morrendo de novo e perdendo o ouro junto (sem arma, o mago quase não dá dano)
  if (unarmed(h) && bestUpgrade(w, h, c.gold + c.bankGold + lootValue(w, h) - 5, 'mainHand')) return 'sem arma';
  // (loot sozinho só justifica a viagem quando é muito: o resto espera a próxima ida por poção)
  if (lootValue(w, h) >= (250 + t.greed * 600 + c.level * 60) * LOOT_TRIP * personaOf(t).lootTrip) return 'loot';
  const potions = potionsOf(w, h);
  const minPotions = 1 + Math.round(t.caution * 4) + (atWar(w) ? 3 : 0);
  // guerra: sem estoque para brigar (cura e mana) ele vira presa — repõe antes de sair
  if (atWar(w) && !warStocked(w, h) && spendable >= price * 10) return 'estoque para a guerra';
  // repõe só quando dá para comprar um bom estoque (senão volta à vila a cada 2 minutos)
  if (potions === 0 && spendable >= price * 5) return 'sem poção';
  if (potions < minPotions && spendable >= price * 12) return 'poucas poções';
  // mana acabando (e dinheiro para repor)
  // (só vale a viagem com ouro para um reforço de verdade: ida e volta custam mais que comprar duas poções)
  if (
    ROLES[h.character.vocation].manaTrips &&
    manaGoal(w, h) &&
    manaStock(w, h) < Math.min(manaGoal(w, h) * 0.3, h.stats.maxMana * 1.2) &&
    spendable >= Math.max(45 * 6, manaRestockCost(w, h) * 0.5)
  )
    return 'mana';
  // estoque de cura abaixo de ~1,5 vidas cheias (ou de ~5 min do consumo real) e dinheiro para um bom reforço
  if (
    potionHeal(w, h) < Math.max(h.stats.maxHealth * 1.5, healGoal(h, w.now) * 0.2) &&
    spendable >= price * 8
  )
    return 'cura';
  if (w.now < h.brain.nextUpgradeTripAt) return null;
  // equipamento é o que sobra depois do estoque mínimo de poções
  const room = c.gold + c.bankGold - keepGold(w, h) - 40 - supplyPlan(w, h).minCost;
  if (goalOffer(w, h, room)) return 'meta de equipamento';
  const up = nextUpgrade(w, h, room);
  return up ? 'upgrade' : null;
}

/** Fim de uma caça: passar na cidade agora adianta alguma coisa? (meio estoque gasto, mochila enchendo ou bom loot) */
export function tripPaysOff(w: World, h: HeroEntity): boolean {
  const c = h.character;
  if (isPzLocked(w, h.id)) return false;
  if (freeSlots(c.inventory) < 5) return true;
  const loot = lootValue(w, h);
  const t = h.hero.temperament;
  if (loot >= (250 + t.greed * 600 + c.level * 60) * 1.6) return true;
  const plan = supplyPlan(w, h);
  const low = plan.heal.have < plan.heal.goal * 0.5 || (ROLES[c.vocation].manaTrips && plan.mana.have < plan.mana.goal * 0.45);
  return !!low && c.gold + c.bankGold + loot >= plan.goalCost * 0.4;
}

/** Ouro que o herói gosta de manter na bolsa (o resto vai para o banco). */
export function keepGold(w: World, h: HeroEntity): number {
  if (w.social.pvp) return 40 + h.character.level * 5;
  return 60 + h.character.level * 15 + Math.round((1 - h.hero.temperament.greed) * 60);
}

/**
 * Entrou no jogo: sorteia como vai jogar hoje (ver heroSession) e lembra quem o matou nas outras sessões — quem mais
 * o matou vira a rixa da vez (dura mais quanto mais vezes morreu para ele).
 */
function startSession(w: World, h: HeroEntity): void {
  const b = h.brain;
  b.session = rollSession(h.hero.temperament, w.rng.next(), w.now, w.rng.next(), w.rng.next());
  const k = worstKiller(w, h.id);
  if (k && (!b.grudge || b.grudge.until < w.now)) {
    b.grudge = { id: k.id, until: w.now + Math.min(3, k.count) * 30 * 60000 };
    changeAffinity(h, k.id, -0.2 * Math.min(3, k.count));
  }
}

/** No meio do jogo ele muda de ideia: outro estilo, outra companhia (nunca no meio de um grupo com você). */
function maybeChangeMind(w: World, h: HeroEntity): void {
  if (w.now < h.brain.session!.until || humanInParty(w, h)) return;
  h.brain.session = rollSession(h.hero.temperament, w.rng.next(), w.now, w.rng.next(), w.rng.next());
}

/** Ajustes do estilo da sessão atual. */
export const tuning = (h: HeroEntity) => sessionTuning(h.brain.session?.style);

/**
 * Vingança ativa: quem o matou está no mundo, o PK permite e o lado dele (com os colegas) vence com folga — dá para
 * ir atrás dele (a caçada usa a mesma rotina da guerra). Sem chance, guarda a conta (plannedRevenge avisa).
 */
function revengeFoe(w: World, h: HeroEntity): PlayerEntity | null {
  const g = h.brain.grudge;
  if (!g || w.now > g.until || !w.social.pvp || atWar(w)) return null;
  const foe = actorById(w, g.id);
  if (!foe || foe.dead || sameParty(w, h.id, foe.id) || inTown(w, foe) || chebyshev(foe, h) > 120) return null;
  // sem poção não se vinga: primeiro caça e se recupera (a rixa espera)
  if (canAttackActor(w, h, foe) || !pvpStocked(w, h) || onTruce(w, h, foe.id)) return null;
  return strengthWithAllies(w, h) / Math.max(1, power(foe)) > 1.25 && hpPct(h) > 0.8 && levelGapOk(w, h, foe)
    ? foe
    : null;
}

export function decide(w: World, h: HeroEntity): void {
  const t = h.hero.temperament;
  const c = h.character;
  const b = h.brain;
  if (!b.session) startSession(w, h);
  else maybeChangeMind(w, h);
  equipBagUpgrades(w, h);
  updateGoal(w, h);
  // morreu e perdeu tudo: volta ao local da morte para pegar o saco (o que caiu fica no chão para qualquer um)
  const grave = [...w.lootBags.values()].find((l) => l.ownerId === h.id);
  // o saco de morte tem as poções, o ouro e (caveira vermelha) a arma: se dá para pegar, vai buscar ANTES de comprar tudo de novo
  if (maybeRecoverGrave(w, h, true)) return;
  // com você de líder, a ida à vila só vale quando é "ordenada" (senão stayWithHuman a desfaz e ele volta sem poção)
  const loyal = loyalToHuman(w, h);
  const restock = (): void => {
    b.townWhy = 'se recuperar';
    planTown(w, h, undefined, 'decide', true);
    if (loyal && b.mode === 'town') b.townOrdered = true;
  };
  if (b.prepare && !isPzLocked(w, h.id) && isPz(w.map, h.x, h.y)) {
    // voltou da morte/fuga: cura, saca, repõe as poções e só então decide o resto
    return restock();
  }
  if (!grave) b.recoverTries = 0;
  if (waitOutLock(w, h)) return;
  if (hpPct(h) < 0.5 && potionsOf(w, h) === 0 && !isPzLocked(w, h.id)) {
    // sem poções: descansa na área protegida até recuperar (regeneração dobrada) ou pede a bênção
    if (!isPz(w.map, h.x, h.y)) return setMode(w, h, 'retreat');
    // no templo: bênção do sacerdote (grátis) e, se der, repõe poções — nada de ficar parado esperando a vida voltar
    return restock();
  }
  if (loyal && !inTown(w, h)) return setMode(w, h, 'follow'); // (longe da vila quem decide a ida é follow, com aviso)
  if (needsTown(w, h)) return loyal ? restock() : planTown(w, h);
  if (followingHuman(w, h)) return setMode(w, h, 'follow');
  const human = w.human;
  const humanNear = !human.dead && chebyshev(human, h) <= 10;
  const untried = Object.entries(huntLevels(w)).some(
    ([id, lv]) => !h.brain.areaStats[id] && lv <= c.level + 1,
  );
  // guerra: ir caçar um inimigo que o seu lado vence com folga (mais vontade em quem é corajoso ou lidera um grupo)
  const raidFoe =
    atWar(w) && w.now >= (b.nextRaidAt ?? 0) && hpPct(h) > 0.8 && !warRecovering(w, h) && warChooser(w, h)
      ? pickRaidTarget(w, h)
      : null;
  const leads = partyOf(w, h.id)?.leaderId === h.id;
  const avenge = w.now >= (b.nextRaidAt ?? 0) ? revengeFoe(w, h) : null;
  const tune = tuning(h);
  // cada opção recebe uma nota; a escolha é sorteada com peso (quase sempre a melhor, às vezes improvisa)
  const options: [string, number][] = [
    // vingança: vai atrás de quem o matou (mais vontade no corajoso e em quem está numa sessão de PK)
    ['avenge', avenge ? 0.3 + t.bravery * 0.3 + tune.pkBias * 0.5 - t.caution * 0.2 + (b.revengePending ? 0.6 : 0) : 0],
    ['hunt', 0.75 + h.brain.mood * 0.1],
    ['explore', untried ? 0.12 + t.bravery * 0.15 : 0],
    // RPGZONES: sem skills, não existe treino (os atributos vêm dos equipamentos)
    ['social', t.sociability * 0.03 + (humanNear ? 0.04 : 0)], // pouco tempo de praça: a caça é o que rende
    ['invite', canInviteHuman(w, h) ? t.sociability * 0.5 + affinityOf(h, human.id) * 0.4 + tune.groupBias : 0],
    ['raid', raidFoe ? 0.35 + t.bravery * 0.35 + (leads ? 0.25 : 0) + b.mood * 0.1 - t.caution * 0.2 : 0],
  ];
  const total = options.reduce((s2, [, v]) => s2 + Math.max(0, v) ** 2, 0);
  let roll = w.rng.next() * total;
  let pick = 'hunt';
  for (const [k, v] of options) {
    roll -= Math.max(0, v) ** 2;
    if (roll <= 0) {
      pick = k;
      break;
    }
  }
  switch (pick) {
    case 'train':
      if (countItem(c.inventory, TRAINING_WEAPON) === 0)
        return planTown(
          w,
          h,
          [{ kind: 'shop', npcId: npcByShop(w, 'equipment')?.id ?? '', trainingWeapon: true }],
          'train',
        );
      return startTraining(w, h);
    case 'social':
      return setMode(w, h, 'social', 5000 + w.rng.next() * 5000);
    case 'invite':
      inviteHuman(w, h);
      return startHunt(w, h);
    case 'raid':
      return startRaid(w, h, raidFoe!);
    case 'avenge':
      // (fugiu sem poção e se recuperou: agora cobra a conta)
      heroSay(w, h, b.revengePending ? 'revengeReady' : 'revenge', { player: avenge!.character.name }, 120000);
      b.revengePending = false;
      return startRaid(w, h, avenge!);
    case 'explore': {
      const q = chooseQuarry(w, h, true);
      heroSay(w, h, 'explore', { monster: w.data.monsters[q]?.name ?? q }, 60000);
      return startHunt(w, h, q);
    }
    default:
      startHunt(w, h);
  }
}
