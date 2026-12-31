// Fights between characters: self defence, revenge, grudges and spells.
import { spellManaCost } from '../../../domain/rules/spells';
import { chebyshev } from '../../../domain/value-objects/position';
import { castCheck } from '../../abilities/spells';
import { hasLineOfSight, setTarget } from '../../combat/combat';
import { monstersWithin } from '../../entities/monsterQuery';
import type { HeroEntity, PlayerEntity } from '../../entities/types';
import { canEnter } from '../../movement/movement';
import { allActors, type World } from '../../simulation/World';
import {
  actorById,
  attackedRecently,
  atWar,
  canAttackActor,
  hasSkull,
  isPzLocked,
  isSparring,
  isWarEnemy,
  leaveParty,
  partyOf,
  pkNow,
  sameParty,
  sparMode,
  UNJUST_KILLS_FOR_RED,
  UNJUST_WINDOW_MS,
} from '../../social/social';
import { isPz } from '../../world/GameMap';
import { isRanged } from '../heroRoles';
import { forgetKiller } from '../heroSession';
import { spellAverage } from '../heroTactics';
import { alliesNear } from '../heroThreat';
import { power, warEnemiesNear, warOdds } from '../heroWar';
import { strengthWithAllies } from './danger';
import { tuning } from './decide';
import { lootValue } from './gear';
import { loyalToHuman } from './group';
import { isFleeing, startHunt } from './hunt';
import { engagedByMonsters } from './loot';
import { goTo, inTown } from './moves';
import { chooseQuarry } from './quarry';
import { fleeFromPlayer } from './retreat';
import { wakesIdle } from './spells';
import { setMode } from './state';
import { hpPct, LOW_POTIONS, potionsOf, pvpStocked } from './supplies';
import { tryCast } from './survival';
import { keepFocus, keepHaste } from './training';
import { affinityOf, changeAffinity, heroSay, partyMembers } from './voice';
import { runFrom, warFlee, warNeed, warPkCheck, warRecovering } from './war';

/**
 * Legítima defesa contra QUALQUER personagem que o atacou há pouco (o jogador ou outro herói), sozinho ou em grupo:
 * revida se aguenta, foge se está perdendo feio. Antes só valia sozinho e contra o jogador — em grupo ele ficava parado
 * apanhando até morrer. Retorna true se tomou conta do turno.
 */
export function selfDefense(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  if (b.mode === 'pk' || h.dead) return false;
  const foes = allActors(w).filter(
    (a) =>
      a !== h &&
      !a.dead &&
      chebyshev(a, h) <= 12 &&
      attackedRecently(w, a.id, h.id, 8000) &&
      !isSparring(w, a.id, h.id) &&
      !canAttackActor(w, h, a),
  );
  if (!foes.length) return false;
  // (quem está em trégua com ele fica por último: um atacante novo vem antes)
  const truce = (a: PlayerEntity) => (!atWar(w) && onTruce(w, h, a.id) ? 1 : 0);
  const foe = foes.sort((a, c) => truce(a) - truce(c) || power(a) - power(c))[0]!;
  // na guerra a conta é lado contra lado (ele e os aliados por perto contra o atacante e os dele)
  const ratio = atWar(w) ? warOdds(w, h, foe) : power(h) / Math.max(1, power(foe));
  // com o grupo por perto ele aguenta mais: os colegas ajudam (ver follow, alvo do líder)
  const backup = atWar(w) ? 0 : alliesNear(w, h) * 0.25;
  const foeHp = foe.character.health / Math.max(1, foe.stats.maxHealth);
  if (potionsOf(w, h) === 0 && !loyalToHuman(w, h)) {
    const finish = foeHp < 0.25 && hpPct(h) > 0.35; // ele já está caindo: termina
    // sem poção não troca golpe: foge, caça para se recuperar e cobra depois (com o time por perto e em vantagem, luta)
    if (!atWar(w) && !finish && !(backup > 0 && ratio + backup > 1.2 && hpPct(h) > 0.5) && w.now >= (b.corneredUntil ?? 0))
      return fleeFromPlayer(w, h, foe);
    // na guerra, idem — só enfrenta com vantagem clara ou se ele já encostou e a conta não é perdida
    if (atWar(w) && !finish && ratio < 1.5 && (chebyshev(foe, h) > 1 || ratio < 0.8) && (warFlee(w, h, foe) || runFrom(w, h, foe)))
      return true;
  }
  // o outro furou a trégua (segue mirando nele depois de uns segundos): ela acabou, defende-se como sempre
  if (!atWar(w) && foe.targetId === h.id && (b.warTruce?.[foe.id] ?? Infinity) - w.now < FEUD_TRUCE_MS - 5000)
    delete b.warTruce![foe.id];
  // com trégua (a briga já empatou), não volta a trocar poção com ele — sai de perto se puder
  if (
    onTruce(w, h, foe.id) &&
    hpPct(h) > 0.25 &&
    (atWar(w) ? warFlee(w, h, foe) || runFrom(w, h, foe) : !loyalToHuman(w, h) && runFrom(w, h, foe, true))
  )
    return true;
  if ((hpPct(h) > 0.35 && ratio + backup > 0.7) || hpPct(h) > 0.8) return startPk(w, h, foe.id, 'revenge');
  if (atWar(w)) return warFlee(w, h, foe) || startPk(w, h, foe.id, 'revenge');
  if (loyalToHuman(w, h)) return false; // com você de líder ele não foge: segue o grupo (e o alvo do líder)
  heroSay(w, h, 'flee', { player: foe.character.name }, 20000);
  if (b.mode !== 'retreat') setMode(w, h, 'retreat');
  return true;
}

/** Reage a ataques e, com o PK ligado, decide se vale atacar alguém. Retorna true se tomou conta do turno. */
export function thinkPvp(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  const human = w.human;
  if (b.mode === 'pk') return false;
  // treino no grupo: revida quem o atacou, mas para antes de se machucar demais
  if (isSparring(w, h.id, human.id) && !human.dead && !h.dead && attackedRecently(w, human.id, h.id, 6000)) {
    // treino: o combate já para com 50% de vida de quem apanha; duelo: revida até o fim (mas bebe poção e se cura no caminho)
    if (sparMode(w, h.id, human.id) === 'duel' || hpPct(h) > 0.5) {
      if (h.targetId !== human.id) setTarget(w, human.id);
      return h.targetId === human.id;
    }
    if (h.targetId === human.id) h.targetId = null;
    return false;
  }
  // (na guerra quem decide é thinkWar: o jogador é um inimigo como qualquer outro)
  if (!w.social.pvp || atWar(w) || h.dead || isPz(w.map, h.x, h.y)) return false;
  if (w.now < b.nextPkThinkAt) return false;
  // sem poção não procura briga; e ninguém começa uma nas ruas da cidade (lá só se defende)
  if (!pvpStocked(w, h) || inTown(w, h)) return false;
  // quem está numa sessão de PK (minoria) olha também os outros heróis; os demais só pensam em você
  const pker = tuning(h).pkBias > 0;
  const victims = [human, ...(pker ? w.heroes.values() : [])].filter(
    (v) =>
      v !== h &&
      !v.dead &&
      !sameParty(w, h.id, v.id) &&
      !inTown(w, v) &&
      !onTruce(w, h, v.id) &&
      chebyshev(v, h) <= 9,
  );
  if (!victims.length) return false;
  b.nextPkThinkAt = w.now + 6000 + w.rng.next() * 6000;
  const t = h.hero.temperament;
  for (const v of victims.sort((a, c) => chebyshev(a, h) - chebyshev(c, h))) {
    if (!hasLineOfSight(w, h, v) || canAttackActor(w, h, v)) continue;
    const ratio = power(h) / Math.max(1, power(v));
    // 3) oportunidade: só vale se houver o que ganhar ou um motivo (caveira, rivalidade)
    const gold = v.character.gold;
    const skull = hasSkull(w, v.id);
    const aff = affinityOf(h, v.id);
    if (gold < 25 && !skull && aff > -0.3 && !pker) {
      if (v === human && w.rng.chance(0.15)) heroSay(w, h, 'pkSpare', { player: v.character.name }, 300000);
      continue;
    }
    // nunca puxa briga com quem está muitos níveis acima (perde e ainda fica com caveira)
    if (!levelGapOk(w, h, v)) continue;
    const lootScore = Math.min(1, gold / (150 + h.character.level * 40));
    const vHp = v.character.health / Math.max(1, v.stats.maxHealth);
    const desire =
      t.greed * lootScore * 1.2 +
      t.bravery * Math.max(0, Math.min(1, ratio - 1)) +
      (vHp < 0.4 ? 0.3 : 0) +
      (skull ? 0.45 : 0) -
      aff * 0.9 +
      (b.mood < 0 ? 0.15 : 0) +
      (w.social.enforced ? 0.15 : 0) - // PvP Enforced: matar não dá caveira, então vale mais a pena
      t.caution * 0.3 +
      tuning(h).pkBias;
    // o PK de sessão só ataca quem ele vence com folga (ele quer matar, não morrer)
    const enough = pker ? ratio > 1.15 : ratio > 0.9;
    if (desire > 0.75 && enough && w.rng.chance(0.55)) return startPk(w, h, v.id, 'greed');
  }
  return false;
}

/** Fim da vingança (uma vez só, vencendo ou não): esquece a rixa e a conta com ele; da próxima vez, recomeça. */
export function endRevenge(w: World, h: HeroEntity, foe: PlayerEntity, won: boolean): void {
  h.brain.grudge = null;
  h.brain.revengePending = false;
  forgetKiller(w, h.id, foe.id);
  if (won) heroSay(w, h, 'revengeDone', { player: foe.character.name }, 0);
}

/**
 * Com 4 mortes injustas (a caveira vermelha + 1) ele para de ser agressivo por conta própria: só ataca quem o atacou
 * (legítima defesa). No seu time isso não vale: ele ataca o seu alvo e cumpre a sua ordem (ver follow e orders).
 */
export function pacifist(w: World, h: HeroEntity): boolean {
  return unjustKills(w, h) >= UNJUST_KILLS_FOR_RED + 1;
}

export function startPk(w: World, h: HeroEntity, targetId: string, why: 'greed' | 'revenge' | 'war'): boolean {
  const victim = actorById(w, targetId);
  if (!victim) return false;
  // quem já passou da caveira vermelha só revida, a não ser que você mande
  const o = h.brain.order;
  const ordered = o?.kind === 'attack' && o.targetId === targetId;
  if (!ordered && pacifist(w, h) && !attackedRecently(w, targetId, h.id, 30000)) return false;
  h.brain.pkWhy = why;
  setMode(w, h, 'pk');
  // larga a rota de antes (ida à caça, à vila...): senão ele segue andando para lá no meio da briga
  h.path = null;
  h.pathGoal = null;
  h.brain.walkReq = null;
  h.brain.pkTargetId = targetId;
  h.brain.pkPotions = potionsOf(w, h);
  setTarget(w, targetId);
  if (h.targetId !== targetId) {
    setMode(w, h, 'decide');
    return false;
  }
  changeAffinity(h, targetId, why === 'war' ? -0.05 : -0.2);
  if (why === 'war') heroSay(w, h, 'warAttack', { player: victim.character.name }, 20000);
  else
    heroSay(
      w,
      h,
      why === 'revenge' ? 'revenge' : 'pkThreat',
      { player: victim.character.name, gold: victim.character.gold },
      0,
    );
  return true;
}

export function pk(w: World, h: HeroEntity): void {
  const b = h.brain;
  const victim = actorById(w, b.pkTargetId);
  if (!victim || !w.social.pvp || sameParty(w, h.id, victim.id)) return setMode(w, h, 'decide');
  if (atWar(w) && !victim.dead && !isWarEnemy(w, h.id, victim.id)) return setMode(w, h, 'decide');
  if (victim.dead) {
    heroSay(w, h, atWar(w) ? 'warWin' : 'pkWin', { player: victim.character.name }, 0);
    h.brain.mood = Math.min(1, h.brain.mood + 0.3);
    if (b.grudge?.id === victim.id) endRevenge(w, h, victim, true);
    // volta a caçar (e pega o que caiu, se estiver perto)
    return startHunt(w, h, b.quarry ?? chooseQuarry(w, h));
  }
  if (isPz(w.map, victim.x, victim.y) || chebyshev(victim, h) > (atWar(w) ? 18 : 14)) {
    heroSay(w, h, 'pkEscaped', { player: victim.character.name }, 60000);
    return setMode(w, h, 'decide');
  }
  const ordered = b.order?.kind === 'attack' && b.order.targetId === victim.id;
  if (!ordered && !loyalToHuman(w, h)) {
    // a vítima chegou à cidade e não está revidando: acabou a perseguição (nada de matança na rua, nem na guerra)
    if (inTown(w, victim) && !attackedRecently(w, victim.id, h.id, 4000)) {
      heroSay(w, h, 'pkEscaped', { player: victim.character.name }, 60000);
      return setMode(w, h, 'decide');
    }
  }
  if (!atWar(w) && !ordered && !loyalToHuman(w, h)) {
    // acabou a poção e a briga não está ganha: larga, se recupera e volta depois
    const vhp = victim.character.health / Math.max(1, victim.stats.maxHealth);
    const winning = vhp < 0.25 ? hpPct(h) > 0.35 : hpPct(h) >= 0.6 && vhp < hpPct(h);
    if (potionsOf(w, h) === 0 && !winning && w.now >= (b.corneredUntil ?? 0)) return void fleeFromPlayer(w, h, victim);
    if (feudCheck(w, h, victim, vhp)) return;
  }
  if (hpPct(h) < 0.3 && potionsOf(w, h) === 0) {
    heroSay(w, h, 'flee', { player: victim.character.name }, 0);
    return setMode(w, h, 'retreat');
  }
  if (warPkCheck(w, h, victim)) return;
  if (h.targetId !== victim.id) setTarget(w, victim.id);
  keepHaste(w, h);
  if (h.targetId === victim.id) pvpSpells(w, h, victim);
}

/** Fora da guerra: depois deste tempo sem ninguém ceder, a briga é empate (e a trégua dura alguns minutos). */
const FEUD_STALE_MS = 45000;

const FEUD_TRUCE_MS = 5 * 60000;

/**
 * Briga empatada fora da guerra (as poções curam o que o outro tira): trégua entre os dois LADOS. Só entre os dois não
 * bastava — a magia de área acerta os colegas, cada um revida por si e a confusão arrastava o campo inteiro por minutos.
 * Contra você não há trégua marcada (quem decide parar é você). True se largou.
 */
function feudCheck(w: World, h: HeroEntity, foe: PlayerEntity, foeHp: number): boolean {
  const b = h.brain;
  if (foe.id === w.human.id || w.now < (b.corneredUntil ?? 0)) return false;
  if (onTruce(w, h, foe.id) && foeHp > 0.25) {
    setMode(w, h, 'decide');
    return true;
  }
  if (!b.feud || w.now - b.feud.last > 20000) b.feud = { since: w.now, last: w.now };
  b.feud.last = w.now;
  // (o outro está quase caindo: insiste mais um pouco)
  const patience = foeHp > 0.35 ? FEUD_STALE_MS : FEUD_STALE_MS * 1.7;
  if (w.now - b.feud.since < patience || foeHp < 0.2) return false;
  const side = (id: string): HeroEntity[] =>
    (partyOf(w, id)?.members ?? [id]).flatMap((m) => w.heroes.get(m) ?? []);
  const until = w.now + FEUD_TRUCE_MS;
  const [ours, theirs] = [side(h.id), side(foe.id)];
  for (const [from, to] of [[ours, theirs], [theirs, ours]] as const)
    for (const a of from) {
      const t = (a.brain.warTruce ??= {});
      for (const [id, end] of Object.entries(t)) if (end <= w.now) delete t[id];
      for (const c of to) t[c.id] = until;
      a.brain.feud = null;
    }
  heroSay(w, h, 'pkTruce', { player: foe.character.name }, 0);
  setMode(w, h, 'decide');
  return true;
}

/** Magias que deixam lento, por vocação: abrem a perseguição de quem foge (ou está para fugir). */
const PVP_SLOW: Record<HeroEntity['character']['vocation'], string[]> = {
  knight: ['crippling_blow'],
  sorcerer: [],
  druid: ['ice_shard', 'frost_burst'],
  paladin: ['stunning_arrow'],
};

/**
 * Magias no PK — sozinho (modo pk) ou ajudando o grupo a matar o personagem que o líder ataca (antes, em grupo, os
 * colegas só davam o ataque básico). Pensado para matar gente, que bebe poção e foge:
 * 1. defesa quando é ele quem apanha (Escudo de Mana, Pele de Pedra, Rugido de Ferro);
 * 2. reforço de ataque já na briga (Fúria encostado, Foco do Caçador no alcance);
 * 3. lentidão em quem foge ou está com pouca vida (vai fugir) e ainda não está lento;
 * 4. o resto pela magia que mais tira vida agora — a de área quando pega a vítima e outros inimigos (sem acordar
 *    criaturas paradas); com a mana curta, a que rende mais dano por ponto de mana.
 * Com a vida baixa guarda mana para a própria cura; o Druid em grupo guarda um pouco para curar os colegas.
 */
export function pvpSpells(w: World, h: HeroEntity, victim: PlayerEntity): void {
  const voc = h.character.vocation;
  const lv = h.character.level;
  const manaPct = h.character.mana / Math.max(1, h.stats.maxMana);
  const reserve = hpPct(h) < 0.45 ? 0.35 : voc === 'druid' && alliesNear(w, h) > 0 ? 0.15 : 0.05;
  const d = chebyshev(victim, h);
  if (d > 7 || !hasLineOfSight(w, h, victim)) return;
  // 1) apanhando de um personagem (a vítima ou outro): defesa antes de atacar
  const hitBy = allActors(w).filter(
    (a) =>
      a !== h &&
      !a.dead &&
      chebyshev(a, h) <= 7 &&
      attackedRecently(w, a.id, h.id, 4000) &&
      !canAttackActor(w, h, a),
  ).length;
  if (hitBy && hpPct(h) < 0.6) {
    if (
      isRanged(voc) &&
      manaPct > 0.5 &&
      !h.buffs.some((b) => b.kind === 'manaShield') &&
      tryCast(w, h, 'mana_shield')
    )
      return;
    if (tryCast(w, h, voc === 'knight' ? 'iron_roar' : 'stone_skin')) return;
  }
  if (manaPct <= reserve) return;
  // 2) reforço de ataque
  if (voc === 'knight' && d <= 1 && manaPct > 0.3) tryCast(w, h, 'berserk');
  if (voc === 'paladin' && d <= 6 && manaPct > 0.3) keepFocus(w, h);
  // 3) quem foge (ou vai fugir, com pouca vida) leva primeiro a magia que deixa lento
  const victimHp = victim.character.health / Math.max(1, victim.stats.maxHealth);
  if ((isFleeing(w, h, victim) || victimHp < 0.35) && w.now >= victim.slowUntil)
    for (const id of PVP_SLOW[voc]) if (tryCast(w, h, id)) return;
  // 4) a de mais dano agora (área conta todos os inimigos que pega; mana curta: dano por mana)
  const hostile = (a: PlayerEntity) => a !== h && !a.dead && !canAttackActor(w, h, a);
  const foes = allActors(w).filter(hostile);
  const thrifty = manaPct < 0.4;
  let best: { id: string; score: number } | null = null;
  for (const id of w.data.vocations[voc].spells) {
    const sp = w.data.spells[id];
    if (!sp || sp.effect !== 'damage' || sp.attract || !castCheck(w, sp).ok) continue; // (o grito de isca é para criaturas)
    let hits = 1;
    if (sp.target === 'areaSelf' || sp.target === 'areaTarget') {
      const at = sp.target === 'areaSelf' ? h : victim;
      const r = sp.radius ?? 1;
      if (sp.target === 'areaSelf' && d > r) continue; // a área em volta dele não chega na vítima
      if (wakesIdle(w, at, r)) continue;
      hits = foes.filter((a) => chebyshev(a, at) <= r).length;
      // criaturas já brigando com o grupo também levam (bônus pequeno: o alvo é a vítima)
      hits +=
        monstersWithin(w, at, r).filter((m) => m.alive && m.targetId && chebyshev(m, at) <= r).length * 0.3;
      if (hits < 1) continue;
    }
    const dmg = spellAverage(w, h, id) * hits;
    const score = thrifty ? dmg / Math.max(1, spellManaCost(sp, lv)) : dmg;
    if (!best || score > best.score) best = { id, score };
  }
  if (best) tryCast(w, h, best.id);
}

/** Mortes injustas dele nas últimas 24 h (a 3ª dá caveira vermelha). */
export function unjustKills(w: World, h: HeroEntity): number {
  return (w.social.unjust.get(h.id) ?? []).filter((t) => pkNow(w) - t < UNJUST_WINDOW_MS).length;
}

/**
 * Diferença de nível aceitável para COMEÇAR uma briga com outro personagem (guerra, PK, vingança): a força em números
 * (power) subestima quem está muitos níveis acima (magias, skills e equipamento crescem juntos), então ninguém puxa
 * briga com quem está bem acima — nem em grupo, em qualquer formação. Com colegas por perto a folga cresce um pouco;
 * inimigo quase morto (golpe final) sempre vale. Defender-se de quem ataca não passa por aqui.
 */
export function levelGapOk(w: World, h: HeroEntity, foe: PlayerEntity): boolean {
  const gap = foe.character.level - h.character.level;
  const allow = Math.max(5, Math.round(h.character.level * 0.15)) + Math.min(3, alliesNear(w, h)) * 2;
  const foeHp = foe.character.health / Math.max(1, foe.stats.maxHealth);
  return gap <= allow || foeHp < 0.3;
}

/**
 * Cada um por si: um grupo só de heróis pode ser traído. Quem é ganancioso (e não gosta tanto do colega) olha o
 * colega ferido ou carregado de ouro; se vence ele E quem ficar do lado dele, sai do grupo e ataca. O grupo do
 * jogador nunca trai.
 */
export function maybeBetray(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  if (w.social.war.mode !== 'ffa' || w.now < (b.nextBetrayAt ?? 0)) return false;
  b.nextBetrayAt = w.now + 20000 + w.rng.next() * 20000;
  const p = partyOf(w, h.id);
  if (!p || p.guild !== undefined || p.members.includes(w.human.id)) return false;
  if (hpPct(h) < 0.6 || engagedByMonsters(w, h) || warRecovering(w, h) || inTown(w, h)) return false;
  const t = h.hero.temperament;
  const loyalty = (1 - t.greed) * 0.5 + t.sociability * 0.25 + t.caution * 0.25;
  for (const id of p.members) {
    const mate = id !== h.id ? actorById(w, id) : null;
    if (
      !mate ||
      mate.dead ||
      chebyshev(mate, h) > 6 ||
      !hasLineOfSight(w, h, mate) ||
      isPz(w.map, mate.x, mate.y)
    )
      continue;
    const defenders = p.members
      .map((m) => actorById(w, m))
      .filter((a): a is PlayerEntity => !!a && a !== h && a !== mate && !a.dead && chebyshev(a, mate) <= 8);
    const odds = power(h) / Math.max(1, power(mate) + defenders.reduce((s2, a) => s2 + power(a) * 0.8, 0));
    const mateHp = mate.character.health / Math.max(1, mate.stats.maxHealth);
    const loot = mate.character.gold + ('brain' in mate ? lootValue(w, mate as HeroEntity) : 0);
    const temptation =
      t.greed * 0.8 +
      (1 - mateHp) * 0.6 +
      Math.min(1, loot / (300 + h.character.level * 50)) * 0.5 +
      (b.grudge?.id === mate.id ? 0.6 : 0) -
      affinityOf(h, mate.id) * 0.8 -
      loyalty * 0.6;
    if (temptation < 0.45 || odds < warNeed(w, h, mate) || !w.rng.chance(0.35)) continue;
    leaveParty(w, h.id);
    for (const m of p.members) {
      const o = w.heroes.get(m);
      if (!o) continue;
      changeAffinity(o, h.id, -0.7);
      o.brain.dangerous[h.id] = w.now + 30 * 60000;
    }
    const victim = w.heroes.get(mate.id);
    if (victim) victim.brain.grudge = { id: h.id, until: w.now + 30 * 60000 };
    heroSay(w, h, 'warBetray', { player: mate.character.name }, 0);
    return startPk(w, h, mate.id, 'war');
  }
  return false;
}

/** Trégua com o inimigo (a última briga empatou): ainda não volta a atacá-lo. */
export function onTruce(w: World, h: HeroEntity, id: string): boolean {
  return (h.brain.warTruce?.[id] ?? 0) > w.now;
}

/** Seguindo o grupo na guerra: o inimigo por perto que está batendo num colega (ou que um colega ataca) — o mais ferido. */
export function groupAggressor(w: World, h: HeroEntity): PlayerEntity | null {
  const members = partyMembers(w, h);
  return (
    warEnemiesNear(w, h, 8)
      .filter((f) =>
        members.some((m) => attackedRecently(w, f.id, m, 4000) || actorById(w, m)?.targetId === f.id),
      )
      .sort((a, c) => a.character.health / a.stats.maxHealth - c.character.health / c.stats.maxHealth)[0] ??
    null
  );
}

/**
 * Guerra com PZ lock (não entra na vila para repor) e o estoque no fim ou a vida baixa: espera o lock passar perto da
 * porta mais próxima, fora da área protegida (caçar seco seria morrer). Retorna true se está esperando.
 */
export function waitOutLock(w: World, h: HeroEntity): boolean {
  if (!atWar(w) || !isPzLocked(w, h.id) || isPz(w.map, h.x, h.y)) return false;
  if (potionsOf(w, h) > LOW_POTIONS + 1 && hpPct(h) >= 0.5) return false;
  if (engagedByMonsters(w, h)) return false;
  const doors = [...w.map.doors].sort((a, c) => chebyshev(a, h) - chebyshev(c, h));
  for (const door of doors.slice(0, 3))
    for (const dy of [2, -2, 3, -3]) {
      const x = door.x;
      const y = door.y + dy;
      if (isPz(w.map, x, y) || !canEnter(w, x, y, false, h.id)) continue;
      h.brain.townWhy = 'esperando o PZ lock passar';
      if (chebyshev({ x, y }, h) > 2 && !h.path?.length) goTo(w, h, x, y, 60000, 1);
      return true;
    }
  return false;
}

/**
 * Revanche planejada contra quem o matou (o jogador ou outro herói): só ataca quando ele (com os colegas por perto)
 * está bem mais forte e com a vida em dia; senão avisa que a conta fica para depois e espera a hora certa.
 */
export function plannedRevenge(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  const g = b.grudge;
  if (!g || w.now > g.until || !w.social.pvp || b.mode === 'pk') return false;
  const foe = actorById(w, g.id);
  if (!foe || foe.dead || sameParty(w, h.id, foe.id) || (!atWar(w) && onTruce(w, h, foe.id))) return false;
  if (
    chebyshev(foe, h) > 9 ||
    isPz(w.map, foe.x, foe.y) ||
    isPz(w.map, h.x, h.y) ||
    !hasLineOfSight(w, h, foe)
  )
    return false;
  if (canAttackActor(w, h, foe)) return false;
  // (sem poção, ou na rua da cidade, a conta espera)
  if (
    strengthWithAllies(w, h) / Math.max(1, power(foe)) > 1.1 &&
    hpPct(h) > 0.6 &&
    (atWar(w) || (pvpStocked(w, h) && !inTown(w, foe) && !inTown(w, h)))
  ) {
    b.revengePending = false;
    return startPk(w, h, foe.id, 'revenge');
  }
  heroSay(w, h, 'revengeLater', { player: foe.character.name }, 120000);
  return false;
}
