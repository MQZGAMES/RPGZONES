// Hunting: picking targets, resting for mana, keeping the pace.
import { chebyshev } from '../../../domain/value-objects/position';
import { currentTarget, hasLineOfSight, setTarget } from '../../combat/combat';
import { monstersWithin } from '../../entities/monsterQuery';
import type { HeroEntity, MonsterEntity, PlayerEntity } from '../../entities/types';
import { LOOT_RANGE } from '../../interaction/interaction';
import { useInventoryItem } from '../../inventory/inventoryService';
import { isMoving } from '../../movement/movement';
import type { World } from '../../simulation/World';
import { isPzLocked, lureTankId, partyOf } from '../../social/social';
import { isPz, regionAt } from '../../world/GameMap';
import { escapePath } from '../heroEscape';
import {
  alliesAround,
  alliesNear,
  engagedOrJoining,
  fightMargin,
  monsterDps,
  monstersNear,
  RISKY_MARGIN,
} from '../heroThreat';
import { needsTown, tripPaysOff } from './decide';
import { keepDistance, kiteTick, kiteTrain, soloKiter } from './kiting';
import { chaseLoot, collectLootWhileFighting, engagedByMonsters, nearestLoot } from './loot';
import { goTo } from './moves';
import { leadPartyTown } from './partyTrips';
import { bestSpawn, betterToMove, chooseQuarry, needMargin } from './quarry';
import { maybeRecoverGrave } from './retreat';
import { castsNow, fightSpells, novaApproach } from './spells';
import { setMode } from './state';
import {
  drinkMana,
  groupHasHealer,
  hpPct,
  lowOnPotions,
  pickManaPotion,
  pickPotion,
  potionsOf,
  suppliesRunningOut,
} from './supplies';
import { baitMonsters, helpHuman, lureTick, supportParty } from './support';
import { isLethal } from './survival';
import { planTown } from './town';
import { keepHaste } from './training';
import { heroSay, profileOf } from './voice';

export function startHunt(w: World, h: HeroEntity, quarry = chooseQuarry(w, h)): void {
  const spawns = w.map.spawns.filter((s) => s.monsterId === quarry);
  const spawn = bestSpawn(w, h, quarry) ?? spawns[w.rng.int(0, spawns.length - 1)];
  h.brain.quarry = quarry;
  h.brain.noTargetSince = 0;
  h.brain.spot = spawn ? { x: spawn.x, y: spawn.y } : null;
  setMode(w, h, 'hunt', (10 + w.rng.next() * 8) * 60000);
  const def = w.data.monsters[quarry];
  // a zona pela forma exata (as zonas de caça cobrem o mapa todo no retângulo: pelo retângulo, toda caça fora de um
  // marco virava "Campos do Norte")
  const region = spawn ? regionAt(w.map, spawn.x, spawn.y) : null;
  heroSay(w, h, 'hunt', { monster: def?.name ?? quarry, area: region?.name ?? 'a caça' }, 4 * 60000);
}

export function hunt(w: World, h: HeroEntity, training: boolean, assisting = false): void {
  const b = h.brain;
  if (!training && b.mode === 'hunt' && leadPartyTown(w, h)) return;
  const over = !training && b.mode === 'hunt' && !!b.modeUntil && w.now > b.modeUntil;
  const needs = !training && b.mode === 'hunt' && needsTown(w, h);
  // cansou desta caça, mas ainda tem poção e espaço na mochila: troca de presa sem passar na cidade
  if (over && !needs && !engagedByMonsters(w, h) && !tripPaysOff(w, h)) return startHunt(w, h);
  if (needs || over) {
    if (!needs) b.townWhy = 'fim da caça';
    if (!partyOf(w, h.id)) heroSay(w, h, 'town', {}, 4 * 60000); // (em grupo o aviso leva o motivo, ver announceTrip)
    return planTown(w, h);
  }
  if (!training && b.mode === 'hunt') {
    if (maybeRecoverGrave(w, h)) return;
    // poções no fim e dinheiro para repor: avisa, corre à vila vender o loot, compra e volta (não fica lá até morrer)
    if (lowOnPotions(w, h)) {
      b.nextSupplyAt = w.now + 90000;
      b.townWhy = 'poções no fim';
      if (!partyOf(w, h.id)) heroSay(w, h, 'lowPotions', { potions: potionsOf(w, h) }, 0);
      keepHaste(w, h);
      if (engagedByMonsters(w, h) && !isPz(w.map, h.x, h.y)) return setMode(w, h, 'retreat');
      return planTown(w, h);
    }
    // previsão: no ritmo dos últimos minutos o estoque acaba antes de dar tempo de chegar à vila? volta já
    if (suppliesRunningOut(w, h) && !engagedByMonsters(w, h)) {
      b.nextSupplyAt = w.now + 90000;
      b.townWhy = 'previsão de estoque';
      if (!partyOf(w, h.id)) heroSay(w, h, 'supplyRun', {}, 0);
      return planTown(w, h);
    }
  }
  helpHuman(w, h);
  supportParty(w, h);
  // tanque em grupo: segura as criaturas que foram para cima dos colegas (fica entre elas e os frágeis)
  if (h.character.vocation === 'knight' && partyOf(w, h.id) && !training && baitMonsters(w, h)) {
    const t = currentTarget(w);
    if (!t || chebyshev(t, h) > 1) return;
  }
  const target = currentTarget(w);
  const hm = b.human;
  if (target) hm.lastTarget = target.id;
  else if (hm.lastTarget) {
    // o alvo caiu: como gente, olha a tela (o loot, a próxima criatura) antes de puxar outra
    hm.lastTarget = null;
    // (em grupo o ritmo é mais rápido: o próximo já está vindo)
    hm.lookUntil = w.now + profileOf(h).reactionMs * (1.2 + w.rng.next() * 1.6) * (alliesNear(w, h) ? 0.4 : 1);
  }
  // Paladin solo: lura (puxa mais criaturas enquanto a régua de kiting aprova) e escolhe o alvo do trem
  if (!training && soloKiter(w, h) && kiteTick(w, h)) return;
  if (target) {
    // alvo fora do alcance: persegue com Corrida ativa (renovando sempre que possível)
    if (chebyshev(target, h) > Math.max(1, h.stats.weapon.range)) keepHaste(w, h);
    // golpes especiais quando vale a pena
    const adjacent = monstersWithin(w, h, 1);
    if (!training || assisting) {
      if (castsNow(w, h, adjacent.length)) fightSpells(w, h, target, adjacent.length);
      // Sorcerer com a Nova de Fogo pronta: chega mais perto do bolo para pegar o máximo de criaturas de uma vez
      if (!soloKiter(w, h) && !novaApproach(w, h)) keepDistance(w, h);
    }
    // Loot no mesmo passo do combate: o que já está ao alcance é pego sem largar a criatura e, se for
    // seguro, ele já vai buscando o que caiu mais longe (sobreviver e atacar continuam em primeiro lugar).
    collectLootWhileFighting(w, h);
    if (!soloKiter(w, h) || !kiteTrain(w, h).length) chaseLoot(w, h, target);
    return;
  }
  // pega o loot da tela toda antes de procurar o próximo (a menos que alguém esteja batendo nele)
  const bag = nearestLoot(w, h);
  if (bag && !engagedByMonsters(w, h)) {
    if (chebyshev(bag, h) <= LOOT_RANGE) {
      collectLootWhileFighting(w, h);
    } else if (!isMoving(h, w.now) && !h.path?.length) goTo(w, h, bag.x, bag.y);
    return;
  }
  if (assisting) return;
  // (olhando a tela depois da última: só não espera se uma criatura já estiver batendo nele)
  if (w.now < hm.lookUntil && !engagedByMonsters(w, h)) return;
  // modo lurar do grupo: puxa as criaturas da tela até os colegas antes de escolher vítimas sozinho
  const lureParty = partyOf(w, h.id);
  if (
    !training &&
    lureParty?.targeting === 'lure' &&
    lureTankId(w, lureParty) === h.id &&
    lureTick(w, h, lureParty)
  )
    return;
  // próximo alvo: quem está batendo nele primeiro, depois a presa da área
  const quarry = training ? 'slime' : b.quarry;
  const candidates = monstersWithin(w, h, 7).filter(
    (m) =>
      m.alive &&
      !isPz(w.map, m.x, m.y) &&
      chebyshev(m, h) <= 7 &&
      (m.targetId === h.id || m.def.id === quarry) &&
      hasLineOfSight(w, h, m),
  );
  // quem já está nele tem prioridade; para puxar uma criatura nova, a régua precisa aprovar o grupo todo
  // (ela e as vizinhas que se juntariam à briga) e ele precisa estar com a vida em dia
  const engaged = engagedOrJoining(w, h);
  // mago com a mana no fim e criatura à vista: antes de avaliar a caça, espera a mana voltar (sem mana a régua
  // reprovaria a presa de sempre e ele trocaria por uma mais fraca à toa). Espera fora da vista das criaturas paradas:
  // perto demais elas o notam e a espera vira luta sem mana
  if (!training && candidates.length && !engaged.some((m) => m.targetId === h.id) && restingForMana(w, h)) {
    if (engaged.length && !isMoving(h, w.now) && !h.path?.length) {
      const away = escapePath(w, h, engaged, null);
      if (away) {
        h.path = away;
        h.pathGoal = { ...away[away.length - 1]! };
      }
    }
    return;
  }
  const approve = (m: MonsterEntity) =>
    training ||
    m.targetId === h.id ||
    (!isLethal(h, m) &&
      fightMargin(w, h, [...new Set([m, ...monstersNear(w, m, 3), ...engaged])]) >= needMargin(w, h));
  // ordem de abate: entre as que já batem nele, primeiro a que mais machuca por vida restante (some mais dano
  // que chega por segundo de luta); para puxar, a mais perto e sem vizinhas
  // em grupo: o alvo que os colegas já atacam morre primeiro (foco); atiradores batendo nele também vêm antes
  const mates = alliesAround(w, h);
  const near = candidates
    .filter(approve)
    .map((m) => ({
      m,
      score:
        chebyshev(m, h) +
        monstersNear(w, m, 3).length * 1.5 -
        (m.targetId === h.id ? 100 + (60 * monsterDps(w, h, m)) / Math.max(1, m.hp) : 0) -
        mates.filter((a) => a.targetId === m.id).length * 3 -
        (m.def.attack.kind === 'ranged' && m.targetId === h.id ? 2 : 0),
    }))
    .sort((a, c) => a.score - c.score)
    .map((o) => o.m);
  const next = near[0];
  if (!training && !next && candidates.length && !engaged.length) {
    // viu criaturas que a régua reprova: se uma sozinha já é demais, abandona a área; senão espera/escolhe outro ponto
    const bad = candidates.find((m) => m.targetId !== h.id && fightMargin(w, h, [m]) < RISKY_MARGIN + 0.3);
    if (bad) {
      b.avoid[bad.def.id] = w.now + 25 * 60000;
      if (quarry) b.avoid[quarry] = w.now + 10 * 60000;
      heroSay(w, h, 'retreat', {}, 20000);
      return startHunt(w, h, chooseQuarry(w, h));
    }
  }
  // líder (ou membro) de grupo: não puxa a próxima enquanto um colega por perto está ferido ou sem mana — espera ele
  // se recompor (o time inteiro entra inteiro na próxima luta)
  if (next && !training && next.targetId !== h.id && !engaged.length && partyNeedsBreath(w, h)) return;
  // só puxa criatura nova com a vida em dia: bebe uma poção sobrando ou vai se curar
  if (next && !training && next.targetId !== h.id && !engaged.length && hpPct(h) < 0.75) {
    if (potionsOf(w, h) > 3) {
      const idx = pickPotion(w, h);
      if (idx >= 0) useInventoryItem(w, idx);
    } else if (hpPct(h) < 0.55 && !isPzLocked(w, h.id)) {
      b.townWhy = 'ferido';
      return planTown(w, h, undefined, 'decide', true);
    }
    return;
  }
  if (next) {
    b.noTargetSince = 0;
    setTarget(w, next.id);
    return;
  }
  // nada por perto: vai até a área (ou procura onde ainda tem monstro vivo)
  const spot = b.spot;
  if (!spot) return startHunt(w, h);
  if (!b.noTargetSince) b.noTargetSince = w.now;
  const idle = w.now - b.noTargetSince;
  // a área esvaziou (outro caçador, respawn lento): vai para o ponto com mais monstros vivos. Espera no máximo 20 s e
  // sai antes se andar até lá leva menos que esperar o próximo renascimento daqui (no mapa de área dobrada, esperar
  // parado custava caro: com isto o Druid voltou de 44 para 48,5 de nível médio em 3 h; ver docs/BALANCE.md)
  if (quarry && idle > 2500 && (idle > 20000 || betterToMove(w, h, quarry, b.spot ?? spot))) {
    b.noTargetSince = w.now;
    const best = bestSpawn(w, h, quarry);
    if (best) b.spot = best;
    else if (!training) return startHunt(w, h, chooseQuarry(w, h));
  }
  if (isMoving(h, w.now) || h.path?.length) return;
  if (chebyshev(b.spot ?? spot, h) > 4) goTo(w, h, (b.spot ?? spot).x, (b.spot ?? spot).y);
  else if (w.rng.chance(0.3))
    goTo(w, h, (b.spot ?? spot).x + w.rng.int(-3, 3), (b.spot ?? spot).y + w.rng.int(-3, 3));
}

/**
 * Mago (Sorcerer/Druid) com a mana no fim: espera antes de puxar a próxima, como gente (começa abaixo de 30% e só
 * volta com 60%). Com poção de mana, bebe e segue.
 */
function restingForMana(w: World, h: HeroEntity): boolean {
  const voc = h.character.vocation;
  if (voc !== 'sorcerer' && voc !== 'druid') return false;
  const b = h.brain;
  // caça fácil (presa bem abaixo do nível dele): a varinha dá conta, não para nem bebe poção por mana
  const prey = w.data.monsters[b.quarry ?? ''];
  if (prey && !prey.elite && (prey.level ?? 1) < h.character.level - 3 && !partyOf(w, h.id)) {
    b.manaRest = false;
    return false;
  }
  const pct = h.character.mana / Math.max(1, h.stats.maxMana);
  if (pct < 0.3) b.manaRest = true;
  else if (pct >= 0.6) b.manaRest = false;
  if (!b.manaRest) return false;
  const idx = pickManaPotion(w, h);
  if (idx >= 0) drinkMana(w, h, idx);
  return true;
}

/**
 * O alvo está fugindo do herói? Sem lentidão e se afastando (a distância cresceu desde a última olhada, já fora do
 * corpo a corpo) ou voltando para casa. Usado pelo Druid para abrir com a Rajada Glacial.
 */
export function isFleeing(w: World, h: HeroEntity, t: MonsterEntity | PlayerEntity): boolean {
  const b = h.brain;
  const d = chebyshev(t, h);
  const seen = b.chaseSeen?.id === t.id ? b.chaseSeen : null;
  // distância de ONDE O ALVO ESTAVA até onde o herói está agora: o recuo do próprio herói (kiting) não conta como fuga
  const prev = seen
    ? seen.x !== undefined && seen.y !== undefined
      ? chebyshev({ x: seen.x, y: seen.y }, h)
      : seen.d
    : d;
  b.chaseSeen = { id: t.id, d, x: t.x, y: t.y };
  if (w.now < t.slowUntil) return false;
  if (t.kind === 'monster') {
    if (t.state === 'returning') return true;
    if (t.targetId === h.id) return false; // vem para cima dele: não está fugindo
  }
  return d >= 2 && d > prev;
}

/** Algum colega de grupo por perto precisa respirar (vida abaixo de 55% ou mago com menos de 25% de mana)? */
function partyNeedsBreath(w: World, h: HeroEntity): boolean {
  // com o Druid curando, o grupo emenda as lutas (espera só quem está bem machucado)
  const healer = groupHasHealer(w, h);
  return alliesAround(w, h).some((a) => {
    const mage = a.character.vocation === 'sorcerer' || a.character.vocation === 'druid';
    return (
      a.character.health < a.stats.maxHealth * (healer ? 0.45 : 0.55) ||
      (mage && a.character.mana < a.stats.maxMana * (healer ? 0.18 : 0.25))
    );
  });
}
