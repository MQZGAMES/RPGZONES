// Attack spells against creatures: when an area spell pays off, how much mana to spend.
import { spellManaCost } from '../../../domain/rules/spells';
import { chebyshev } from '../../../domain/value-objects/position';
import { castCheck } from '../../abilities/spells';
import { hasLineOfSight, setTarget } from '../../combat/combat';
import { monstersOn, monstersWithin } from '../../entities/monsterQuery';
import type { HeroEntity, MonsterEntity } from '../../entities/types';
import { actorSpeed as speedOf } from '../../movement/follow';
import { canEnter, isMoving, tryStep } from '../../movement/movement';
import type { World } from '../../simulation/World';
import { partyOf } from '../../social/social';
import { isPz, isSolid } from '../../world/GameMap';
import { aoeWorth, spellAverage } from '../heroTactics';
import { alliesAround, alliesNear, engagedOrJoining } from '../heroThreat';
import { loyalToHuman } from './group';
import { isFleeing } from './hunt';
import { kiteTrain, outrunnable, soloKiter } from './kiting';
import { hpPct } from './supplies';
import { SINGLE_SPELLS, smartStrike, tryCast } from './survival';
import { keepFocus } from './training';
import { partyMembers, profileOf } from './voice';

/** A criatura com mais vizinhas na briga (raio `radius`) ao alcance e à vista: o melhor centro para uma magia de área. */
function bestClusterTarget(
  w: World,
  h: HeroEntity,
  range: number,
  radius = 1,
): { m: MonsterEntity; n: number } | null {
  let best: { m: MonsterEntity; n: number } | null = null;
  for (const m of monstersWithin(w, h, range)) {
    if (!m.alive || isPz(w.map, m.x, m.y) || chebyshev(m, h) > range || !hasLineOfSight(w, h, m)) continue;
    const n = engagedAround(w, h, m, radius, m) + 1;
    if (!best || n > best.n) best = { m, n };
  }
  return best;
}

/**
 * Criaturas já na briga (batendo nele ou num colega) a até `radius` do ponto: o que uma magia de área acertaria sem
 * acordar o resto da caça.
 */
function engagedAround(
  w: World,
  h: HeroEntity,
  at: { x: number; y: number },
  radius: number,
  except?: MonsterEntity,
): number {
  const members = partyMembers(w, h);
  let n = 0;
  for (const m of monstersWithin(w, at, radius))
    if (
      m.alive &&
      m !== except &&
      m.targetId &&
      (m.targetId === h.id || members.includes(m.targetId)) &&
      chebyshev(m, at) <= radius
    )
      n++;
  return n;
}

/** Alguma criatura parada (fora da briga) a até `radius` do ponto? A magia de área a acordaria e puxaria um trem. */
/** Criaturas paradas (sem alvo) que uma magia de área em `at` acordaria. */
export function idleAround(w: World, at: { x: number; y: number }, radius: number): number {
  let n = 0;
  for (const m of monstersWithin(w, at, radius))
    if (m.alive && !m.targetId && m.state !== 'returning' && chebyshev(m, at) <= radius && !isPz(w.map, m.x, m.y)) n++;
  return n;
}

export function wakesIdle(w: World, at: { x: number; y: number }, radius: number): boolean {
  for (const m of monstersWithin(w, at, radius))
    if (
      m.alive &&
      !m.targetId &&
      m.state !== 'returning' &&
      chebyshev(m, at) <= radius &&
      !isPz(w.map, m.x, m.y)
    )
      return true;
  return false;
}

/**
 * Magias de combate de cada vocação. A de área só sai quando compensa (conta de dano por mana contra a de alvo único,
 * ver aoeWorth); quem foge leva primeiro a magia que deixa lento; o Druid em grupo guarda mana para curar.
 */
/** Ninguém aperta todo botão a cada segundo: fora de aperto, às vezes ele deixa passar uma brecha para magia. */
export function castsNow(w: World, h: HeroEntity, adjacent: number): boolean {
  return hpPct(h) <= 0.6 || adjacent >= 2 || !w.rng.chance(1 - profileOf(h).apm);
}

/**
 * Disciplina de mana: quanto a luta pede de magia (e de poção de mana).
 * - `easy`: uma criatura só, bem abaixo do nível dele — varinha/arco e, com mana sobrando, a magia barata;
 * - `normal`: duas criaturas ou uma do nível dele — magias fortes e área quando compensam;
 * - `heavy`: três ou mais, chefe ou vida abaixo da metade — tudo, e poção de mana para manter o ritmo.
 */
export type ManaEffort = 'easy' | 'normal' | 'heavy';

export function manaEffort(w: World, h: HeroEntity, target?: MonsterEntity | null): ManaEffort {
  // modo de ataque extremo (grupo): toda luta é "pesada" — tudo de magia e poção de mana cedo
  if (extremeMode(w, h)) return 'heavy';
  const n = Math.max(engagedAround(w, h, h, 6), target ? 1 : 0);
  const lv = h.character.level;
  const hard = (m: MonsterEntity) => !!m.def.elite || (m.def.level ?? 1) >= lv - 3;
  const anyHard = (target && hard(target)) || monstersOn(w, h.id).some((m) => hard(m));
  if (n >= 3 || hpPct(h) < 0.5 || target?.def.elite || (n >= 2 && anyHard)) return 'heavy';
  if (n >= 2 || anyHard) return 'normal';
  return 'easy';
}

/** A magia barata de cada vocação (a que segura o ritmo sem pedir poção). */
const CHEAP_SPELL: Record<string, string> = {
  sorcerer: 'arcane_bolt',
  druid: 'earth_thorn',
  paladin: 'holy_arrow',
  knight: 'brutal_strike',
};

/** O grupo dele está no modo de ataque extremo? */
function extremeMode(w: World, h: HeroEntity): boolean {
  return partyOf(w, h.id)?.attackMode === 'extreme';
}

/**
 * Modo extremo: a cada brecha, a magia de ataque que mais tira por uso (área inclusive, mesmo numa criatura só),
 * sem pensar no custo de mana. O Druid ainda guarda mana para curar o grupo; o Knight mantém a Fúria.
 */
function extremeSpells(w: World, h: HeroEntity, target: MonsterEntity): void {
  const voc = h.character.vocation;
  const manaPct = h.character.mana / Math.max(1, h.stats.maxMana);
  const reserve = voc === 'druid' && alliesNear(w, h) > 0 ? 0.25 : 0;
  if (manaPct <= reserve) return;
  if (voc === 'knight') tryCast(w, h, 'berserk');
  if (voc === 'paladin' && chebyshev(target, h) <= 6) keepFocus(w, h);
  const dist = chebyshev(target, h);
  const ranked = w.data.vocations[voc].spells
    .map((id) => w.data.spells[id])
    .filter((sp): sp is NonNullable<typeof sp> => !!sp && sp.effect === 'damage')
    // magia em volta dele (sem alcance de mira) só serve com o alvo perto
    .filter((sp) => (sp.range ?? 0) > 0 || dist <= Math.max(1, sp.radius ?? 1))
    .map((sp) => ({ id: sp.id, avg: spellAverage(w, h, sp.id) }))
    .sort((a, c) => c.avg - a.avg);
  for (const s of ranked) if (tryCast(w, h, s.id)) return;
}

export function fightSpells(w: World, h: HeroEntity, target: MonsterEntity, adjacent: number): void {
  const voc = h.character.vocation;
  if (extremeMode(w, h)) return extremeSpells(w, h, target);
  const manaPct = h.character.mana / Math.max(1, h.stats.maxMana);
  // com mana para seguir lutando o limite é a exaustão (uma magia de ataque a cada 2 s): vale a que mais tira por uso;
  // com a mana curta, a que mais tira por ponto de mana
  const rich = manaPct > 0.4;
  // acordar criaturas paradas com a área: em grupo até 2 a mais (o grupo segura); sozinho só 1 e com a vida boa
  const wakesIdle = (at: { x: number; y: number }, r: number) =>
    idleAround(w, at, r) > (alliesNear(w, h) > 0 ? 2 : hpPct(h) > 0.6 ? 1 : 0);
  // o Druid em grupo é a cura do time: não gasta em dano a mana que vai salvar um colega
  const reserve = voc === 'druid' && alliesNear(w, h) > 0 ? (loyalToHuman(w, h) ? 0.45 : 0.3) : 0;
  // magia de área mirada (Rajada Glacial, Chuva de Fogo, Chuva de Flechas): vai no meio do bolo de criaturas na briga
  // (onde acerta mais), não só em volta do alvo atual — sozinho ou em grupo. Fica com o alvo de antes para o resto.
  const areaAt = (spellId: string, single: string, minMana: number): boolean => {
    const spell = w.data.spells[spellId];
    if (!spell || manaPct <= minMana || !spell.vocations.includes(voc)) return false;
    const cl = bestClusterTarget(w, h, spell.range, spell.radius ?? 1);
    const lure = voc === 'paladin' && soloKiter(w, h);
    if (!cl || cl.n < 2 || (!lure && (wakesIdle(cl.m, spell.radius ?? 1) || !aoeWorth(w, h, spellId, single, cl.n, rich))))
      return false;
    const keep = target.id;
    if (cl.m.id !== keep) setTarget(w, cl.m.id);
    const ok = tryCast(w, h, spellId);
    if (cl.m.id !== keep) setTarget(w, keep);
    return ok;
  };
  // briga com 2+ criaturas (dele ou do grupo) por perto: a área vem antes do golpe de misericórdia de alvo único
  const crowd = engagedAround(w, h, h, 5) >= 2;
  const dist = chebyshev(target, h);
  const fleeing = isFleeing(w, h, target) || target.state === 'returning';
  const slowed = w.now < target.slowUntil;
  const cast = (id: string): boolean => tryCast(w, h, id);
  // disciplina de mana: luta fácil (uma criatura fraca) é na varinha/arco e na magia barata — sem gastar poção
  if (manaEffort(w, h, target) === 'easy') {
    // Knight: o Golpe Brutal é barato e a regeneração dele paga (acelera a caça sem poção)
    if (voc === 'knight') {
      if (dist <= 1 && manaPct > 0.3) cast('brutal_strike');
      return;
    }
    // quem foge leva a lentidão (o Estilhaço de Gelo libera no nível 12; antes disso, a Rajada Glacial)
    if (fleeing && !slowed && voc === 'druid' && manaPct > 0.3 && (cast('ice_shard') || cast('frost_burst'))) return;
    if (voc === 'paladin' && dist <= 2 && target.def.attack.range <= 2 && manaPct > 0.4 && cast('stunning_arrow')) return;
    if (manaPct > 0.55) cast(CHEAP_SPELL[voc]!);
    return;
  }
  // golpe de misericórdia: o básico já mata (não gasta mana) ou a magia mais barata que mata
  // (o giro/área do Knight e a lentidão em quem foge continuam valendo antes)
  if (voc !== 'knight' && !fleeing && !crowd) {
    const fin = smartStrike(w, h, target, SINGLE_SPELLS[voc], voc === 'paladin' ? 0.25 : 0.2 + reserve, false);
    // (com várias criaturas na briga, o "básico já mata" não impede a magia de área logo abaixo)
    if (fin === 'cast' || (fin === 'skip' && engagedAround(w, h, h, 4) <= 1)) return;
  }
  switch (voc) {
    case 'knight':
      if (
        !wakesIdle(h, 2) &&
        aoeWorth(w, h, 'steel_whirlwind', 'brutal_strike', engagedAround(w, h, h, 2), rich) &&
        tryCast(w, h, 'steel_whirlwind')
      )
        return;
      // quem tenta escapar (ou está quase morto e vai fugir) leva o golpe que deixa lento
      if (
        dist <= 1 &&
        !slowed &&
        (fleeing || target.hp < target.def.health * 0.3) &&
        tryCast(w, h, 'crippling_blow')
      )
        return;
      // Fúria (+30% de velocidade de ataque por 6 s): em toda luta que não é fácil, com mana para o Golpe Brutal depois
      if (manaPct > 0.35) tryCast(w, h, 'berserk');
      // (golpe mais forte = luta mais curta = menos dano recebido: sai com qualquer vida)
      if (dist <= 1 && tryCast(w, h, 'brutal_strike')) return;
      if (dist <= 1 && manaPct > 0.6 && tryCast(w, h, 'crippling_blow')) return;
      if (adjacent >= 3 && manaPct > 0.3) tryCast(w, h, 'steel_whirlwind'); // cercado: o giro acerta todos
      return;
    case 'sorcerer':
      if (
        engagedOrJoining(w, h).length >= 3 &&
        manaPct > 0.75 &&
        !h.buffs.some((b) => b.kind === 'manaShield')
      )
        tryCast(w, h, 'mana_shield');
      if (
        manaPct > 0.3 &&
        !wakesIdle(h, 4) &&
        aoeWorth(w, h, 'fire_nova', 'flame_lance', engagedAround(w, h, h, 4), rich) &&
        cast('fire_nova')
      )
        return;
      if (areaAt('inferno_rain', 'flame_lance', 0.35)) return;
      if (manaPct > 0.4 && cast('thunder_strike')) return;
      if (manaPct > 0.3 && cast('flame_lance')) return;
      if (manaPct > 0.2) cast('arcane_bolt');
      return;
    case 'druid':
      // alvo fugindo (ou se afastando enquanto ele persegue) e ainda sem lentidão: Rajada Glacial primeiro, para
      // deixá-lo lento; só depois as outras magias
      if (fleeing && !slowed && manaPct > 0.12 && (cast('ice_shard') || cast('frost_burst'))) return;
      if (
        engagedOrJoining(w, h).length >= 3 &&
        manaPct > 0.75 &&
        !h.buffs.some((b) => b.kind === 'manaShield')
      )
        tryCast(w, h, 'mana_shield');
      if (areaAt('frost_burst', 'earth_thorn', 0.3 + reserve)) return;
      if (manaPct > 0.2 + reserve) cast('earth_thorn');
      return;
    case 'paladin': {
      // lurando sozinho: a Chuva de Flechas no bolo vem primeiro (é para isso que ele junta as criaturas)
      if (soloKiter(w, h) && areaAt('arrow_rain', 'holy_arrow', 0.2)) return;
      // criatura corpo a corpo mais rápida que ele chegando perto: a flecha que atordoa antes de ela encostar
      if (soloKiter(w, h)) {
        const runner = kiteTrain(w, h).find((m) => !outrunnable(w, h, m) && m.def.attack.range <= 2 && chebyshev(m, h) <= 3 && w.now >= m.slowUntil);
        if (runner && manaPct > 0.15) {
          const keep = target.id;
          setTarget(w, runner.id);
          const ok = cast('stunning_arrow');
          setTarget(w, keep);
          if (ok) return;
        }
      }
      if (dist <= 6 && manaPct > 0.4) keepFocus(w, h);
      // perto demais (corpo a corpo) ou fugindo: a flecha que deixa lento — dá tempo de recuar ou de alcançar
      if (
        ((dist <= 3 && target.def.attack.range <= 2) || (fleeing && !slowed)) &&
        manaPct > 0.2 &&
        cast('stunning_arrow')
      )
        return;
      if (areaAt('arrow_rain', 'holy_arrow', 0.3)) return;
      if (
        manaPct > 0.35 &&
        !wakesIdle(h, 2) &&
        aoeWorth(w, h, 'sacred_fire', 'holy_arrow', engagedAround(w, h, h, 2), rich) &&
        cast('sacred_fire')
      )
        return;
      // lurando, o dano forte sai mais cedo (o trem morre mais rápido; a mana volta com as poções)
      if (manaPct > (soloKiter(w, h) ? 0.35 : 0.55) && cast('divine_shot')) return;
      if (manaPct > 0.25) cast('holy_arrow');
      return;
    }
  }
}

/**
 * Sorcerer: com a Nova de Fogo (área em volta dele, raio 4) pronta e mana para ela, dá um passo na direção do bolo de
 * criaturas da briga quando isso coloca mais delas dentro do raio (e sem acordar as paradas). Com vida boa e alguém
 * segurando (Knight por perto, Escudo de Mana ou a vida quase cheia). Lançada a Nova, o recuo de sempre volta.
 * Retorna true se andou.
 */
export function novaApproach(w: World, h: HeroEntity): boolean {
  if (h.character.vocation !== 'sorcerer' || isMoving(h, w.now) || h.path?.length) return false;
  const nova = w.data.spells.fire_nova;
  if (!nova || h.character.level < nova.minLevel || !castCheck(w, nova).ok) return false;
  if (h.character.mana < spellManaCost(nova, h.character.level) + h.stats.maxMana * 0.1) return false;
  const pct = hpPct(h);
  const tank = alliesAround(w, h).some((a) => a.character.vocation === 'knight' && chebyshev(a, h) <= 6);
  const shield = h.buffs.some((b) => b.kind === 'manaShield');
  if (pct < 0.6 || (!tank && !shield && pct < 0.85)) return false;
  const r = (nova.radius ?? 4) + 0.5;
  const members = partyMembers(w, h);
  const fighting = monstersWithin(w, h, 8).filter(
    (m) => m.alive && !!m.targetId && (m.targetId === h.id || members.includes(m.targetId)) && chebyshev(m, h) <= 8,
  );
  if (fighting.length < 2) return false;
  const hits = (at: { x: number; y: number }) =>
    fighting.filter((m) => Math.hypot(m.x - at.x, m.y - at.y) <= r && hasLineOfSight(w, at, m)).length;
  const allowIdle = alliesNear(w, h) > 0 ? 2 : 0;
  const here = hits(h);
  let best: { dx: number; dy: number; n: number } | null = null;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if ((!dx && !dy) || !canEnter(w, h.x + dx, h.y + dy, false, h.id) || isPz(w.map, h.x + dx, h.y + dy)) continue;
      if (dx && dy && (isSolid(w.map, h.x + dx, h.y) || isSolid(w.map, h.x, h.y + dy))) continue;
      const at = { x: h.x + dx, y: h.y + dy };
      // não entra encostado em mais criaturas do que aguenta (com tanque, até 1; sem, nenhuma)
      if (fighting.filter((m) => m.def.attack.range <= 2 && chebyshev(m, at) <= 1).length > (tank || shield ? 1 : 0)) continue;
      if (idleAround(w, at, Math.ceil(r)) > allowIdle) continue;
      const n = hits(at);
      if (!best || n > best.n) best = { dx, dy, n };
    }
  if (!best || best.n < Math.max(2, here + 1)) return false;
  if (!aoeWorth(w, h, 'fire_nova', 'flame_lance', best.n, h.character.mana > h.stats.maxMana * 0.4)) return false;
  return tryStep(w, h, best.dx, best.dy, speedOf(w, h), false);
}
