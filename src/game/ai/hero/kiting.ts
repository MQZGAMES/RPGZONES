// Keeping distance: ranged vocations walk away while shooting.
import { chebyshev } from '../../../domain/value-objects/position';
import { currentTarget, hasLineOfSight, setTarget } from '../../combat/combat';
import { monstersOn, monstersWithin } from '../../entities/monsterQuery';
import type { HeroEntity, MonsterEntity } from '../../entities/types';
import { actorSpeed as speedOf } from '../../movement/follow';
import { keepAwayStep } from '../../movement/keepAway';
import { canEnter, isMoving, tryStep } from '../../movement/movement';
import type { World } from '../../simulation/World';
import { partyOf } from '../../social/social';
import { isPz } from '../../world/GameMap';
import { ROLES } from '../heroRoles';
import { backlineStep } from '../heroTactics';
import { alliesAround, fightMargin, monstersNear } from '../heroThreat';
import { needMargin } from './quarry';
import { idleAround } from './spells';
import { hpPct, LOW_POTIONS, potionsOf } from './supplies';
import { isLethal } from './survival';
import { keepHaste } from './training';
import { heroSay } from './voice';

/**
 * Posição de quem luta de longe. Com um Knight no grupo: fica na retaguarda — atrás do tanque, longe das criaturas
 * corpo a corpo e sem perder o alvo do alcance. Sozinho: kiting — logo depois de atirar, recua um passo de quem vem
 * bater corpo a corpo, se for mais rápido que ela (ou ela estiver lenta); cercado por 3 ou mais, luta.
 */
export function keepDistance(w: World, h: HeroEntity): void {
  const keep = ROLES[h.character.vocation].keepDistance;
  if (!keep || isMoving(h, w.now) || h.path?.length) return;
  const melee = monstersWithin(w, h, keep).filter(
    (m) =>
      m.alive &&
      m.def.attack.range <= 2 &&
      chebyshev(m, h) < keep &&
      (m.targetId === h.id || chebyshev(m, h) <= 2),
  );
  if (!melee.length) return;
  const tank =
    alliesAround(w, h).find((a) => a.character.vocation === 'knight' && !a.dead && chebyshev(a, h) <= 8) ??
    null;
  const chasing = melee.filter((m) => m.targetId === h.id);
  if (!tank) {
    if (!chasing.length || chasing.length >= 3) return;
    const fastest = Math.max(...chasing.map((m) => m.def.speed * (w.now < m.slowUntil ? m.slowFactor : 1)));
    if (fastest >= speedOf(w, h) * 1.02) return; // criatura mais rápida: recuar só dá golpe de graça
    // atira primeiro e recua depois (a menos que ela já esteja encostada)
    if (w.now - h.lastAttackAt > 700 && chasing.every((m) => chebyshev(m, h) > 1)) return;
  }
  const step = backlineStep(w, h, melee, tank, currentTarget(w) ?? null, Math.max(1, h.stats.weapon.range));
  if (step) tryStep(w, h, step.dx, step.dy, speedOf(w, h), false);
}

/** Até quantas criaturas o Paladin solo junta no trem. */
const KITE_MAX = 10;

/** Distância que ele mantém das criaturas corpo a corpo. */
const KITE_GAP = 3;

/** Fração da régua normal exigida para puxar mais uma criatura corpo a corpo (mais lenta que ele, quase não acerta). */
const KITE_MELEE_SHARE = 0.25;

/** Paladin com arco caçando sozinho (sem grupo, ou só treino no grupo). */
export function soloKiter(w: World, h: HeroEntity): boolean {
  if (h.character.vocation !== 'paladin' || h.stats.weapon.kind !== 'distance' || h.dead) return false;
  if (h.brain.mode !== 'hunt') return false;
  const p = partyOf(w, h.id);
  return !p || !!p.friendlyFire;
}

/** Criaturas que estão atrás dele (o trem). */
export function kiteTrain(w: World, h: HeroEntity): MonsterEntity[] {
  return monstersOn(w, h.id).filter((m) => chebyshev(m, h) <= 12);
}

/** Criatura corpo a corpo que ele deixa para trás andando (mais lenta que ele, com folga). */
export function outrunnable(w: World, h: HeroEntity, m: MonsterEntity): boolean {
  const mine = h.stats.speed + (h.character.mana > h.stats.maxMana * 0.15 ? 0.5 : 0); // conta com a Corrida
  return m.def.attack.range <= 2 && m.def.speed * (w.now < m.slowUntil ? m.slowFactor : 1) < mine * 0.92;
}

/**
 * Régua do kiting: as corpo a corpo que ele deixa para trás contam só uma fração do dano (quase não alcançam); as de
 * longe e as rápidas contam inteiras.
 */
function kiteMargin(w: World, h: HeroEntity, mons: readonly MonsterEntity[]): number {
  const full = mons.filter((m) => !outrunnable(w, h, m));
  const slow = mons.filter((m) => outrunnable(w, h, m));
  const a = full.length ? fightMargin(w, h, full) : Infinity;
  const b = slow.length ? fightMargin(w, h, slow) / KITE_MELEE_SHARE : Infinity;
  return 1 / (1 / a + 1 / b);
}

/** O kiting está dando certo: lurando sozinho, com vida, e o trem é de criaturas que ele deixa para trás. */
export function kiteWorks(w: World, h: HeroEntity): boolean {
  if (!soloKiter(w, h) || hpPct(h) < 0.45) return false;
  const train = kiteTrain(w, h);
  if (!train.length) return false;
  if (train.some((m) => isLethal(h, m))) return false;
  return train.filter((m) => !outrunnable(w, h, m)).length <= 1 && kiteMargin(w, h, train) >= needMargin(w, h) * 0.6;
}

/**
 * Turno do Paladin solo: puxa a próxima criatura (a mais perto, da caça ou que ele aguenta) enquanto a vida, a mana e
 * as poções deixam, e com o trem formado escolhe o alvo (a mais ferida ao alcance). Retorna true se tomou o turno.
 */
export function kiteTick(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  const k = (b.kite ??= { dir: w.rng.chance(0.5) ? 1 : -1, flipAt: 0, pullId: null, pullUntil: 0 });
  const train = kiteTrain(w, h);
  const range = Math.max(1, h.stats.weapon.range);
  keepHaste(w, h);
  // puxando: segue no alvo até ele vir (ou desistir depois de alguns segundos)
  if (k.pullId) {
    const m = w.monsters.get(k.pullId);
    if (m?.alive && m.targetId !== h.id && w.now < k.pullUntil) {
      if (h.targetId !== m.id) setTarget(w, m.id);
      return true;
    }
    k.pullId = null;
  }
  const manaPct = h.character.mana / Math.max(1, h.stats.maxMana);
  const canPull =
    train.length < KITE_MAX &&
    hpPct(h) >= 0.65 &&
    manaPct >= 0.3 &&
    potionsOf(w, h) > LOW_POTIONS + 2 &&
    train.filter((m) => !outrunnable(w, h, m)).length === 0;
  if (canPull) {
    const quarry = b.quarry;
    const preyXp = w.data.monsters[quarry ?? '']?.experience ?? 0;
    const pull = monstersWithin(w, h, range + 2)
      .filter(
        (m) =>
          m.alive &&
          !m.targetId &&
          m.state !== 'returning' &&
          !isPz(w.map, m.x, m.y) &&
          chebyshev(m, h) <= range + 2 &&
          outrunnable(w, h, m) &&
          !isLethal(h, m) &&
          // a presa da caça, ou outra que renda quase o mesmo XP (criatura fraca no caminho não vale o trem)
          (m.def.id === quarry || (!((b.avoid[m.def.id] ?? 0) > w.now) && m.def.experience >= preyXp * 0.6)) &&
          hasLineOfSight(w, h, m),
      )
      .sort((a, c) => chebyshev(a, h) - chebyshev(c, h))
      .find((m) => kiteMargin(w, h, [...new Set([...train, m, ...monstersNear(w, m, 2)])]) >= needMargin(w, h));
    if (pull) {
      k.pullId = pull.id;
      k.pullUntil = w.now + 3500;
      setTarget(w, pull.id);
      if (train.length >= 2) heroSay(w, h, 'lure', {}, 60000);
      return true;
    }
  }
  if (!train.length) return false;
  // alvo: entre as que estão ao alcance, a mais ferida (morre logo e o trem diminui); a Chuva de Flechas cuida do bolo
  const inRange = train.filter((m) => chebyshev(m, h) <= range && hasLineOfSight(w, h, m));
  const pick = (inRange.length ? inRange : train).sort(
    (a, c) => a.hp / a.def.health - c.hp / c.def.health || chebyshev(a, h) - chebyshev(c, h),
  )[0]!;
  const cur = currentTarget(w);
  if (!cur || !train.includes(cur) || chebyshev(cur, h) > range) setTarget(w, pick.id);
  return false;
}

/**
 * Passo do kiting (a cada passo da simulação): com uma criatura corpo a corpo a menos de KITE_GAP, anda em volta do
 * bolo — de lado, como gente, e não só para trás —, longe delas, sem entrar em canto, sem acordar mais do que quer e
 * sem perder o alvo do alcance. De vez em quando troca o sentido (e troca quando o caminho fecha).
 */
export function kiteStep(w: World, h: HeroEntity): void {
  if (!soloKiter(w, h) || isMoving(h, w.now) || isPz(w.map, h.x, h.y)) return;
  const melee = kiteTrain(w, h).filter((m) => m.def.attack.range <= 2);
  if (!melee.length) return;
  const near = Math.min(...melee.map((m) => chebyshev(m, h)));
  if (near > KITE_GAP) return; // longe o bastante: fica parado atirando
  const b = h.brain;
  const k = (b.kite ??= { dir: 1, flipAt: 0, pullId: null, pullUntil: 0 });
  if (w.now >= k.flipAt) {
    if (k.flipAt) k.dir = k.dir === 1 ? -1 : 1;
    k.flipAt = w.now + 6000 + w.rng.next() * 7000;
  }
  h.path = null;
  h.pathGoal = null;
  const cx = melee.reduce((s, m) => s + m.x, 0) / melee.length;
  const cy = melee.reduce((s, m) => s + m.y, 0) / melee.length;
  let rx = h.x - cx;
  let ry = h.y - cy;
  const len = Math.hypot(rx, ry) || 1;
  rx /= len;
  ry /= len;
  const tx = -ry * k.dir;
  const ty = rx * k.dir;
  const target = currentTarget(w);
  const range = Math.max(1, h.stats.weapon.range);
  const home = b.spot ?? { x: h.x, y: h.y };
  const free = (x: number, y: number) => canEnter(w, x, y, false, h.id) && !isPz(w.map, x, y);
  const options: { dx: number; dy: number; score: number }[] = [];
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue;
      const n = { x: h.x + dx, y: h.y + dy };
      if (!free(n.x, n.y)) continue;
      // diagonal rente a árvore/parede não passa (o movimento não corta quina)
      if (dx && dy && (!free(h.x + dx, h.y) || !free(h.x, h.y + dy))) continue;
      const gap = Math.min(...melee.map((m) => chebyshev(m, n)));
      let open = 0;
      for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) if ((ox || oy) && free(n.x + ox, n.y + oy)) open++;
      const dl = Math.hypot(dx, dy);
      const tangent = (dx * tx + dy * ty) / dl;
      const outward = (dx * rx + dy * ry) / dl;
      const score =
        Math.min(gap, KITE_GAP + 1) * 3 +
        tangent * 1.6 +
        outward * 0.6 +
        open * 0.35 -
        (chebyshev(n, home) > 10 ? 1.5 : 0) -
        idleAround(w, n, 3) * 0.8 -
        (target && chebyshev(target, n) > range ? 1.2 : 0) -
        (gap <= 1 ? 6 : 0) + // encostado só se não houver outra saída (parado ele apanha do mesmo jeito)
        w.rng.next() * 0.4;
      options.push({ dx, dy, score });
    }
  options.sort((a, c) => c.score - a.score);
  // sem saída boa de lado: troca o sentido para a próxima volta e procura uma saída alguns passos adiante (contorna o
  // canto/beco em vez de ficar encostado)
  if (!options.length || options[0]!.score < (KITE_GAP - 1) * 3) {
    k.flipAt = w.now;
    if (keepAwayStep(w, h, { threats: melee, gap: KITE_GAP, target, range, anchor: { ...home, leash: 12 } })) return;
  }
  // tenta da melhor para a pior (uma criatura pode ter acabado de entrar na casa escolhida)
  for (const o of options) if (tryStep(w, h, o.dx, o.dy, speedOf(w, h), false)) return;
}
