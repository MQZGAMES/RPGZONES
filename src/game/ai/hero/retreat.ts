// Running away, hiding, recovering and going back for the grave.
import { freeSlots } from '../../../domain/rules/inventory';
import { spellManaCost } from '../../../domain/rules/spells';
import { chebyshev } from '../../../domain/value-objects/position';
import { currentTarget, setTarget } from '../../combat/combat';
import { monstersOn } from '../../entities/monsterQuery';
import type { HeroEntity, MonsterEntity, PlayerEntity } from '../../entities/types';
import { LOOT_RANGE } from '../../interaction/interaction';
import { keepAwayStep } from '../../movement/keepAway';
import { isMoving } from '../../movement/movement';
import { planWalk } from '../../movement/walk';
import { allActors, type World } from '../../simulation/World';
import { actorById, attackedRecently, atWar, isPzLocked, isWarEnemy } from '../../social/social';
import { isPz } from '../../world/GameMap';
import { escapePath } from '../heroEscape';
import { fightMargin, heroDpsVs, monstersNear, SAFE_MARGIN } from '../heroThreat';
import { power, sideStrength, warEnemiesNear } from '../heroWar';
import { markDanger } from './danger';
import { hunt } from './hunt';
import { collectLootWhileFighting, engagedByMonsters } from './loot';
import { canHitNow, goTo, sidestep } from './moves';
import { startPk } from './pvp';
import { setMode } from './state';
import {
  canResupply,
  drinkHealth,
  drinkMana,
  hpPct,
  LOW_POTIONS,
  pickManaPotion,
  pickPotion,
  potionsOf,
} from './supplies';
import { isLethal, tryCast } from './survival';
import { heroSay } from './voice';
import { regroup, runFrom } from './war';

/** Vai até o saco de morte, pega tudo (e reequipa o que for melhor) e volta à vida normal. */
/**
 * Avalia o saco de morte: se ele dá conta das criaturas que estão ao redor (com o que tem agora, magias incluídas),
 * vai buscar. Reavalia de tempos em tempos (depois de comprar uma arma e poções a conta muda).
 */
export function maybeRecoverGrave(w: World, h: HeroEntity, now = false): boolean {
  const b = h.brain;
  if (!now && w.now < b.nextGraveCheckAt) return false;
  b.nextGraveCheckAt = w.now + 20000;
  const grave = [...w.lootBags.values()].find((l) => l.ownerId === h.id);
  if (!grave || b.recoverTries >= 3 || isPzLocked(w, h.id) || freeSlots(h.character.inventory) <= 0)
    return false;
  if (!graveSafe(w, h, grave)) return false;
  b.recoverTries++;
  heroSay(w, h, 'recover', {}, 0);
  setMode(w, h, 'recover', 4 * 60000);
  return true;
}

/** O saco de morte só vale o risco se as criaturas perto dele não forem demais para quem acabou de renascer. */
function graveSafe(w: World, h: HeroEntity, grave: { x: number; y: number }): boolean {
  if (fightMargin(w, h, monstersNear(w, grave, 8)) < SAFE_MARGIN) return false;
  // guerra: inimigos acampando o saco (esperando ele voltar) — só vai se o lado dele der conta
  if (!atWar(w)) return true;
  const campers = allActors(w).filter(
    (a) => !a.dead && isWarEnemy(w, h.id, a.id) && chebyshev(a, grave) <= 10,
  );
  return campers.reduce((s2, a) => s2 + power(a), 0) < sideStrength(w, h) * 0.8;
}

export function recover(w: World, h: HeroEntity): void {
  const b = h.brain;
  const grave = [...w.lootBags.values()].find((l) => l.ownerId === h.id);
  if (!grave || (b.modeUntil && w.now > b.modeUntil)) return setMode(w, h, 'decide');
  if (chebyshev(grave, h) <= LOOT_RANGE) {
    collectLootWhileFighting(w, h);
    // mochila cheia ou sobra: o que não coube continua no saco; sem espaço, desiste
    if ([...w.lootBags.values()].some((l) => l.ownerId === h.id) && freeSlots(h.character.inventory) <= 0)
      return setMode(w, h, 'decide');
    return;
  }
  // se alguém encosta, luta (hunt cuida do alvo); senão, vai direto ao saco
  if (engagedByMonsters(w, h)) return hunt(w, h, true, true);
  if (!isMoving(h, w.now) && !h.path?.length) goTo(w, h, grave.x, grave.y, 120000);
}

/**
 * Despistou? Ninguém mais o persegue nem o acerta há alguns segundos. Com poções na mochila ele respira (bebe até a
 * vida voltar) e retoma a vida dali mesmo, como gente — antes atravessava o mapa até a vila a cada susto. Sem poções
 * (ou fugindo de gente) segue para o abrigo.
 */
function shookThemOff(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  const why = b.retreatWhy ?? '';
  if (b.dryRun) return false; // sem poção: vai até a vila de qualquer jeito
  if (why.startsWith('guerra') || why.startsWith('jogador') || w.now - b.stepStartedAt < 2500) return false;
  const chased = monstersOn(w, h.id).some((m) => chebyshev(m, h) <= Math.max(9, m.def.attack.range + 2));
  if (chased || w.now - (b.lastHurtAt ?? -Infinity) < 3000) {
    b.clearSince = 0;
    return false;
  }
  b.clearSince ||= w.now;
  if (w.now - b.clearSince < 2500 || potionsOf(w, h) <= LOW_POTIONS + 1) return false;
  if (hpPct(h) < 0.7) {
    const idx = pickPotion(w, h);
    if (idx >= 0) drinkHealth(w, h, idx);
    return false;
  }
  b.clearSince = 0;
  return true;
}

/** Quanto tempo ele insiste em se livrar das criaturas por ali mesmo antes de desistir e correr para a cidade. */
const FIELD_RETREAT_MS = 25000;

/**
 * Com vida e poções, a fuga é só um recuo: ele se afasta uns passos, bebe e volta a lutar, sem atravessar o mapa até a
 * cidade. A cidade é o refúgio de quem está sem poções, fugindo de gente ou que não consegue se livrar delas.
 */
function fieldRetreat(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  const why = b.retreatWhy ?? '';
  return (
    !b.dryRun &&
    !b.fleeFrom &&
    !/^(guerra|jogador|recuperar|seco)/.test(why) &&
    w.now - b.stepStartedAt < FIELD_RETREAT_MS &&
    b.fieldRetreats.length <= 3 &&
    potionsOf(w, h) > LOW_POTIONS + 2
  );
}

/** O bolo se espalhou na corrida: as poucas que ainda estão perto dão uma luta folgada. Vira e luta. */
function canTurnAndFight(w: World, h: HeroEntity, chasers: readonly MonsterEntity[]): boolean {
  if (w.now - h.brain.stepStartedAt < 1500 || hpPct(h) < 0.65) return false;
  const close = chasers.filter((m) => chebyshev(m, h) <= Math.max(5, m.def.attack.range + 1));
  if (!close.length || close.some((m) => isLethal(h, m))) return false;
  return fightMargin(w, h, close) >= SAFE_MARGIN;
}

/**
 * Custo (em tiles) de recuar até a porta: a distância, passando pelo portão mais conveniente quando ela fica dentro da
 * vila e ele fora; e uma porta mais longe da vila do que ele (em terra mais perigosa) custa o triplo do trecho que avança
 * — recuar é voltar na direção da vila, não fugir para onde as criaturas são mais fortes. (Desde a 2ª versão do mundo
 * as únicas portas são as da vila: não há santuários no caminho.)
 */
function doorCost(w: World, h: HeroEntity, door: { x: number; y: number }): number {
  const home = w.map.playerStart;
  const outward = Math.max(0, chebyshev(door, home) - chebyshev(h, home)) * 3;
  const direct = chebyshev(door, h);
  const gates = w.map.gates;
  if (!gates?.length) return direct + outward;
  const city = (p: { x: number; y: number }) => w.map.city[p.y * w.map.width + p.x] === 1;
  if (city(h) || !city({ x: door.x, y: door.y - 1 })) return direct + outward;
  return Math.min(...gates.map((g) => chebyshev(g, h) + chebyshev(g, door)));
}

/**
 * Sem poção e com gente atrás (fora da guerra): não troca golpe. Guarda a rixa para quando se recuperar e corre — para
 * o abrigo, se der para entrar e houver dinheiro para repor; senão para longe, fora da cidade (ver runDry).
 */
export function fleeFromPlayer(w: World, h: HeroEntity, foe: PlayerEntity): boolean {
  const b = h.brain;
  const since = b.fleeFrom?.id === foe.id ? b.fleeFrom.since : w.now;
  b.fleeFrom = { id: foe.id, since, until: Math.min(w.now + 20000, since + 60000) };
  heroSay(w, h, 'fleeBroke', { player: foe.character.name }, 20000);
  markDanger(w, h, foe.id, 5 * 60000);
  postponeRevenge(w, h, foe);
  b.retreatWhy = `jogador: sem poção, fugindo de ${foe.character.name}`;
  if (b.mode !== 'retreat') setMode(w, h, 'retreat');
  return true;
}

/** A conta com quem o atacou fica para depois da recuperação (uma rixa por vez: a que já existe continua valendo). */
function postponeRevenge(w: World, h: HeroEntity, foe: PlayerEntity): void {
  const b = h.brain;
  const g = b.grudge && b.grudge.until > w.now ? b.grudge : null;
  if (g ? g.id !== foe.id : !attackedRecently(w, foe.id, h.id, 15000)) return;
  b.grudge = { id: foe.id, until: Math.max(g?.until ?? 0, w.now + 45 * 60000) };
  b.revengePending = true;
}

/**
 * Um passo da fuga de gente sem poção. Despistou: volta a decidir a vida (repor, se tiver dinheiro; senão caçar para se
 * recuperar). Encurralado e apanhando há um tempo: luta. Retorna false para seguir a fuga normal até o abrigo.
 */
function runDry(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  const run = b.fleeFrom!;
  const foe = actorById(w, run.id);
  if (!foe || foe.dead || isPz(w.map, foe.x, foe.y) || chebyshev(foe, h) > 14 || w.now > run.until) {
    b.fleeFrom = null;
    setMode(w, h, 'decide');
    return true;
  }
  if (attackedRecently(w, foe.id, h.id, 2500)) {
    run.until = Math.min(w.now + 20000, run.since + 60000);
    if (w.now - run.since > 6000 && chebyshev(foe, h) <= 2 && power(h) / Math.max(1, power(foe)) > 0.6) {
      b.fleeFrom = null;
      b.corneredUntil = w.now + 6000;
      if (startPk(w, h, foe.id, 'revenge')) return true;
    }
  }
  const locked = isPzLocked(w, h.id);
  const shelter = !locked && Math.min(...w.map.doors.map((d) => doorCost(w, h, d))) <= (canResupply(w, h) ? 60 : 15);
  return !shelter && runFrom(w, h, foe, true);
}

export function retreat(w: World, h: HeroEntity): void {
  if (h.brain.fleeFrom && !atWar(w) && !isPz(w.map, h.x, h.y) && runDry(w, h)) return;
  // guerra: fugiu de gente e já está longe dela, com a vida em dia — volta a caçar (não precisa atravessar o mapa até o templo)
  if (
    atWar(w) &&
    h.brain.retreatWhy?.startsWith('guerra') &&
    hpPct(h) > 0.5 &&
    w.now - h.brain.stepStartedAt > 3000 &&
    !warEnemiesNear(w, h, 14).length
  ) {
    h.brain.nextRaidAt = Math.max(h.brain.nextRaidAt ?? 0, w.now + 60000);
    return setMode(w, h, 'decide');
  }
  if (isPzLocked(w, h.id)) {
    // com PZ lock não há templo para onde recuar; na guerra ele corre para perto dos aliados (reagrupa)
    if (atWar(w) && warEnemiesNear(w, h, 10).length && regroup(w, h)) return;
    // na guerra o PZ lock é comum: perseguido por criaturas, foge mesmo assim para perto da vila (sem entrar no templo)
    const chased = monstersOn(w, h.id).some((m) => chebyshev(m, h) <= 8);
    if ((!atWar(w) && potionsOf(w, h) > 0) || !chased) return setMode(w, h, 'decide');
  }
  // travado e cercado: luta (a fuga sem saída só entrega as costas)
  if (w.now < h.brain.fightBackUntil && currentTarget(w)) return hunt(w, h, true, true);
  setTarget(w, null);
  if (isPz(w.map, h.x, h.y)) {
    // chegou vivo: com poções de sobra volta à caça sem passar pela vila (a vida volta com poção e regeneração);
    // sem elas, antes de caçar de novo cura e repõe o estoque
    h.brain.prepare = potionsOf(w, h) < 6 || hpPct(h) < 0.5;
    h.brain.fleeFrom = null;
    return setMode(w, h, 'decide');
  }
  if (shookThemOff(w, h)) return setMode(w, h, 'decide');
  const chasers = monstersOn(w, h.id).filter((m) => chebyshev(m, h) <= 9);
  const field = fieldRetreat(w, h);
  if (field) {
    if (canTurnAndFight(w, h, chasers)) {
      h.brain.standUntil = w.now + 6000;
      return setMode(w, h, 'decide');
    }
    // bebe correndo, para voltar inteiro
    if (hpPct(h) < 0.7) {
      const idx = pickPotion(w, h);
      if (idx >= 0) drinkHealth(w, h, idx);
    }
    // ninguém por perto: para e respira ali mesmo
    if (!chasers.length) return;
  }
  // corre (Corrida) para a área protegida mais próxima (porta de uma construção), desviando das criaturas. Sem mana
  // para a Corrida, bebe uma poção de mana antes: as criaturas contornam obstáculos e alcançam quem foge a pé
  const haste = w.data.spells.haste;
  if (
    haste &&
    !h.buffs.some((x) => x.kind === 'haste') &&
    h.character.level >= haste.minLevel &&
    h.character.mana < spellManaCost(haste, h.character.level)
  ) {
    const idx = pickManaPotion(w, h);
    if (idx >= 0) drinkMana(w, h, idx);
  }
  tryCast(w, h, 'haste');
  // a porta mais perto pelo caminho (medido: trocar por uma "menos cheia" mais longe matava mais no caminho; a rota já
  // desvia das criaturas). Uma porta da vila, para quem está fora dela, fica atrás da muralha: conta a volta pelo portão.
  const door = [...w.map.doors].sort((a, b) => doorCost(w, h, a) - doorCost(w, h, b))[0];
  const start = w.map.playerStart;
  const goal = door
    ? { x: door.x, y: door.y - 2 }
    : { x: start.x + w.rng.int(-2, 2), y: start.y + w.rng.int(-1, 2) };
  const b = h.brain;
  // perseguido de perto: trechos curtos para longe do bolo (ver heroEscape). A rota longa até o abrigo ficava cara e,
  // nas caças distantes, nem existia dentro do limite da busca — ele "não achava rota" e morria parado lutando
  const pressed = field || chasers.some((m) => chebyshev(m, h) <= Math.max(3, m.def.attack.range));
  if (pressed) {
    const stale = !h.path?.length || w.now - (b.escapeAt ?? -Infinity) > 700;
    if (!stale) return;
    const path = escapePath(w, h, chasers, goal);
    if (path) {
      b.escapeAt = w.now;
      b.walkReq = null;
      h.path = path;
      h.pathGoal = { ...path[path.length - 1]! };
      b.nextRouteAt = 0;
      return;
    }
    // encurralado (nenhuma casa melhor que esta): antes de parar, procura alguns passos adiante uma casa com saída
    // (contorna o bolo pela brecha em vez de ficar parado apanhando de criaturas fracas)
    if (isMoving(h, w.now)) return;
    const melee = chasers.filter((m) => m.def.attack.range <= 2);
    if (
      melee.length &&
      keepAwayStep(w, h, { threats: melee, gap: 3, range: Math.max(1, h.stats.weapon.range), depth: 5 })
    )
      return;
    b.routeFailedAt = w.now;
    h.path = null;
    // mago seco (varinha sem mana) não abre caminho: bebe mana para voltar a bater
    if (!canHitNow(w, h)) {
      const idx = pickManaPotion(w, h);
      if (idx >= 0) drinkMana(w, h, idx);
    }
    const foe = chasers.sort(
      (a, c) => chebyshev(a, h) - chebyshev(c, h) || a.hp / heroDpsVs(w, h, a, true) - c.hp / heroDpsVs(w, h, c, true),
    )[0];
    if (foe && canHitNow(w, h)) {
      setTarget(w, foe.id);
      hunt(w, h, true, true);
    }
    return;
  }
  if (isMoving(h, w.now) || h.path?.length || w.now < (b.nextRouteAt ?? 0)) return;
  if (planWalk(w, goal.x, goal.y, { quiet: true, avoidMonsters: true, maxNodes: 150000 })) return;
  // sem rota até o abrigo (longe demais, caminho fechado): segue na direção dele aos trechos e tenta de novo em 2 s
  b.nextRouteAt = w.now + 2000;
  const hop = escapePath(w, h, chasers, goal);
  if (hop) {
    h.path = hop;
    h.pathGoal = { ...hop[hop.length - 1]! };
  } else {
    b.routeFailedAt = w.now;
    sidestep(w, h);
  }
}
