// Guild war and raids: targets, calls for help, disengaging, regrouping.
import { chebyshev } from '../../../domain/value-objects/position';
import { hasLineOfSight, setTarget } from '../../combat/combat';
import type { HeroEntity, PlayerEntity } from '../../entities/types';
import { canEnter, isMoving } from '../../movement/movement';
import { allActors, asActor, type World } from '../../simulation/World';
import {
  actorById,
  attackedRecently,
  atWar,
  isPzLocked,
  isWarAlly,
  isWarEnemy,
  partyOf,
  skullOf,
  skullSeenBy,
  UNJUST_KILLS_FOR_RED,
} from '../../social/social';
import { isPz } from '../../world/GameMap';
import { alliesAround, alliesNear } from '../heroThreat';
import { engageNeed, power, sideStrength, warEnemiesNear, warOdds } from '../heroWar';
import { markDanger } from './danger';
import { tuning } from './decide';
import { followingHuman } from './follow';
import { loyalToHuman } from './group';
import { hunt } from './hunt';
import { engagedByMonsters } from './loot';
import { goTo, inTown } from './moves';
import { levelGapOk, maybeBetray, onTruce, pacifist, startPk, unjustKills } from './pvp';
import { setMode } from './state';
import { hpPct, LOW_POTIONS, potionsOf, warBroke } from './supplies';
import { keepHaste } from './training';
import { affinityOf, heroSay } from './voice';

/**
 * Guerra, no meio de uma briga com gente: larga se chegou reforço do outro lado (ou a vida despencou), se a briga
 * empatou (as poções curam o que o outro tira) ou se ele não consegue acertar a vítima. Roda também quando outra rotina
 * toma o turno (ex.: abrindo caminho num cerco), senão ele ficava preso mirando quem não alcança. True se largou.
 */
export function warPkCheck(w: World, h: HeroEntity, victim: PlayerEntity): boolean {
  if (!atWar(w) || victim.dead) return false;
  const b = h.brain;
  const odds = warOdds(w, h, victim);
  if (((odds < 0.6 && hpPct(h) < 0.6) || (hpPct(h) < 0.25 && odds < 1.2)) && warFlee(w, h, victim)) return true;
  const elapsed = w.now - b.stepStartedAt;
  const used = (b.pkPotions ?? potionsOf(w, h)) - potionsOf(w, h);
  const vhp = victim.character.health / Math.max(1, victim.stats.maxHealth);
  // acabou a poção no meio da briga e ela não está ganha: sai para repor em vez de morrer trocando golpe
  if (potionsOf(w, h) === 0 && odds < 1.5 && vhp > 0.25 && warFlee(w, h, victim)) return true;
  const teamwork = allActors(w).some((a) => a !== h && a.targetId === victim.id && isWarAlly(w, h.id, a.id)) ? 1.4 : 1;
  const stale =
    // (com colegas no mesmo alvo, insiste mais: o time acaba vencendo a cura do outro)
    (elapsed > 45000 * teamwork && vhp > 0.35 && used >= 6) ||
    (elapsed > 60000 * teamwork && vhp > 0.25) ||
    // (não alcança a vítima: atrás de criaturas, do outro lado de um obstáculo — bater nas criaturas em volta não conta)
    (elapsed > 20000 && !attackedRecently(w, h.id, victim.id, 15000));
  if (stale) {
    warDisengage(w, h, victim);
    return true;
  }
  if (onTruce(w, h, victim.id) && vhp > 0.25) {
    setMode(w, h, 'decide');
    return true;
  }
  return false;
}

/**
 * Em recuperação (ele ou a maior parte do grupo por perto sem dinheiro, itens ou poções): prioriza caçar para se
 * refazer e só briga por oportunidade (inimigo quase morto) ou com vitória certa.
 */
export function warRecovering(w: World, h: HeroEntity): boolean {
  if (warBroke(w, h)) return true;
  const mates = alliesAround(w, h).filter((a): a is HeroEntity => 'brain' in a);
  return mates.length >= 2 && mates.filter((m) => warBroke(w, m)).length * 2 > mates.length + 1;
}

/** Escolhe as vítimas? Sozinho, líder do grupo ou em formação livre; quem segue o líder ataca o alvo dele. */
export function warChooser(w: World, h: HeroEntity): boolean {
  const p = partyOf(w, h.id);
  return !p || p.leaderId === h.id || !followingHuman(w, h);
}

/** Caveira do inimigo como ele a vê (vermelha, branca ou a amarela da vingança): matá-lo é justo. */
function warSkullBonus(w: World, h: HeroEntity, foe: PlayerEntity): number {
  const s = skullSeenBy(w, h.id, foe.id);
  return s === 'red' ? 1 : s === 'white' ? 0.6 : s === 'yellow' ? 0.45 : 0;
}

/**
 * Vantagem que ele exige para atacar este inimigo: o temperamento dá a base; caveira no inimigo baixa (é justo);
 * perto da caveira vermelha, atacar quem não tem caveira pede mais folga (mas não deixa de acontecer); com caveira
 * vermelha a morte custa tudo — mais cuidado; em recuperação, só com vitória certa.
 */
export function warNeed(w: World, h: HeroEntity, foe: PlayerEntity | null): number {
  let need = engageNeed(h.hero.temperament, h.brain.mood);
  if (foe && warSkullBonus(w, h, foe) > 0) need -= 0.15;
  else if (unjustKills(w, h) >= UNJUST_KILLS_FOR_RED - 1) need += 0.2;
  if (skullOf(w, h.id)?.kind === 'red') need += 0.25;
  if (warRecovering(w, h)) need = Math.max(need + 0.6, 2);
  return need;
}

/**
 * Pede ajuda à guilda/grupo para matar um inimigo que ele sozinho não vence: chama os aliados livres (não seguem você,
 * não estão brigando nem na vila) a até 90 tiles, se com eles a conta fecha. Eles saem em caçada até o inimigo. True se
 * pediu agora ou se ainda espera os que já chamou.
 */
function callForWarHelp(w: World, h: HeroEntity, foe: PlayerEntity): boolean {
  if (!atWar(w)) return false;
  const b = h.brain;
  if (w.now < (b.warCallUntil ?? 0)) return true; // já chamou: espera chegarem
  if (w.now < (b.nextWarCallAt ?? 0)) return false;
  b.nextWarCallAt = w.now + 45000;
  const free = [...w.heroes.values()]
    .filter(
      (m) =>
        m !== h &&
        !m.dead &&
        isWarAlly(w, h.id, m.id) &&
        chebyshev(m, h) <= 90 &&
        chebyshev(m, h) > 8 &&
        !loyalToHuman(w, m) &&
        !['raid', 'pk', 'town', 'retreat', 'dead', 'recover'].includes(m.brain.mode) &&
        hpPct(m) > 0.7 &&
        !warRecovering(w, m),
    )
    .sort((a, c) => chebyshev(a, h) - chebyshev(c, h))
    .slice(0, 3);
  if (!free.length) return false;
  const odds = (sideStrength(w, h) + free.reduce((s, m) => s + power(m) * 0.8, 0)) / Math.max(1, sideStrength(w, foe));
  if (odds < warNeed(w, h, foe) || !levelGapOk(w, h, foe)) return false;
  heroSay(w, h, 'warCallHelp', { player: foe.character.name }, 0);
  for (const m of free) asActor(w, m, () => startRaid(w, m, foe, h));
  b.warCallUntil = w.now + 40000;
  return true;
}

/** Nota de um alvo de guerra (maior = melhor): caveira primeiro, depois vantagem, vida baixa, foco do time e rixa. */
function warTargetScore(w: World, h: HeroEntity, foe: PlayerEntity, odds: number): number {
  const foeHp = foe.character.health / Math.max(1, foe.stats.maxHealth);
  const focusers = allActors(w).filter((a) => a !== h && a.targetId === foe.id && isWarAlly(w, h.id, a.id)).length;
  const guilds = w.social.war.mode === 'guilds';
  // guildas: o time inteiro no mesmo alvo (cada colega já nele pesa mais) e o curandeiro do outro lado cai primeiro
  const healer = guilds && foe.character.vocation === 'druid' ? 0.6 : 0;
  return (
    warSkullBonus(w, h, foe) * 1.2 +
    Math.min(odds, 3) * 0.6 +
    (1 - foeHp) * (guilds ? 1.1 : 0.8) +
    Math.min(3, focusers) * (guilds ? 0.7 : 0.4) +
    healer +
    (h.brain.grudge?.id === foe.id ? 0.6 : 0) -
    affinityOf(h, foe.id) * 0.4 -
    chebyshev(foe, h) * 0.04
  );
}

/**
 * Guerra: a cada ~1,2 s olha em volta.
 * 1. Inimigos demais para o seu lado (todos somados contra ele e os aliados por perto): sai dali.
 * 2. Quem escolhe vítimas (sozinho, líder ou em formação livre): ataca o inimigo à vista que o seu lado vence com a
 *    folga exigida (warNeed) — sozinho contra alguém muito mais forte a conta não fecha, com o grupo fecha. Quem está
 *    quase morto vale o golpe final (oportunidade). Caveiras vêm primeiro.
 * 3. Sem ninguém à vista: trai o grupo (cada um por si), vai ajudar um aliado que está brigando, ou sai para caçar
 *    um inimigo que esteja dando sopa. Fora disso, segue caçando criaturas.
 * Retorna true se tomou conta do turno.
 */
export function thinkWar(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  if (!atWar(w) || h.dead || b.mode === 'pk' || b.mode === 'dead' || isPz(w.map, h.x, h.y)) return false;
  if (w.now < (b.nextWarThinkAt ?? 0)) return false;
  b.nextWarThinkAt = w.now + 900 + w.rng.next() * 700;
  const foes = warEnemiesNear(w, h, 10).filter((f) => hasLineOfSight(w, h, f));
  if (foes.length) {
    // 1) perigo: o meu lado perde feio para os inimigos em volta
    const close = foes.filter((f) => chebyshev(f, h) <= 7);
    const pressure = close.reduce((s2, f) => s2 + power(f), 0);
    const mode = w.social.war.mode;
    // nas ruas da cidade ninguém começa briga: quem não está sendo atacado segue a vida (repõe e sai para caçar), em vez
    // de recuar de quem só está de passagem — antes a guerra inteira ficava presa ali
    const street = inTown(w, h);
    const threatened = !street || close.some((f) => attackedRecently(w, f.id, h.id, 8000));
    const flee =
      warRecovering(w, h) || skullOf(w, h.id)?.kind === 'red' ? 0.9 : mode === 'ffa' ? 0.55 : alliesNear(w, h) ? 0.6 : 0.7;
    if (close.length && threatened && sideStrength(w, h) / Math.max(1, pressure) < flee) {
      const worst = [...close].sort((a, c) => power(c) - power(a))[0]!;
      if (warFlee(w, h, worst)) return true;
    }
    // 2) atacar: só quem escolhe as vítimas (os membros vão no alvo do líder, ver follow)
    if (warChooser(w, h)) {
      const hp = hpPct(h);
      const recovering = warRecovering(w, h);
      let best: { foe: PlayerEntity; score: number } | null = null;
      for (const foe of foes) {
        if ((street || inTown(w, foe)) && !attackedRecently(w, foe.id, h.id, 8000)) continue;
        const odds = warOdds(w, h, foe);
        const foeHp = foe.character.health / Math.max(1, foe.stats.maxHealth);
        const finisher = foeHp < 0.35 && odds >= (recovering ? 1.1 : 0.85) && hp > 0.35;
        // guildas: não entra sozinho (vira presa fácil) — só com um aliado perto ou com folga grande
        const alone = mode === 'guilds' && !alliesNear(w, h) && odds < warNeed(w, h, foe) + 0.5;
        if ((!(odds >= warNeed(w, h, foe) && hp > 0.55 && !onTruce(w, h, foe.id)) || alone) && !finisher) continue;
        // ninguém puxa briga com quem está muitos níveis acima (nem em grupo); quase morto, vale o golpe final
        if (!finisher && !levelGapOk(w, h, foe)) continue;
        const score = warTargetScore(w, h, foe, odds);
        if (!best || score > best.score) best = { foe, score };
      }
      if (best) return startPk(w, h, best.foe.id, 'war');
    }
  }
  return maybeBetray(w, h) || warAssist(w, h) || warUrge(w, h);
}

/** Vontade de caçar gente no meio da caça: de tempos em tempos, com vida e estoque em dia, vai atrás de um inimigo. */
function warUrge(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  if (b.mode !== 'hunt' || w.now < (b.nextRaidAt ?? 0) || !warChooser(w, h)) return false;
  // guildas: a guerra é o assunto do dia — sai à caça de inimigos com mais frequência (sem largar a própria vida)
  const guilds = w.social.war.mode === 'guilds';
  b.nextRaidAt = w.now + (guilds ? 20000 : 30000) + w.rng.next() * (guilds ? 20000 : 30000);
  if (hpPct(h) < 0.8 || warRecovering(w, h) || engagedByMonsters(w, h)) return false;
  const t = h.hero.temperament;
  const leads = partyOf(w, h.id)?.leaderId === h.id;
  if (!w.rng.chance(0.25 + t.bravery * 0.3 + (leads ? 0.15 : 0) + (guilds ? 0.15 : 0) + tuning(h).pkBias * 0.3 - t.caution * 0.1))
    return false;
  const foe = pickRaidTarget(w, h, 80);
  if (!foe) return false;
  startRaid(w, h, foe);
  return true;
}

/**
 * Busca o conflito: um aliado (grupo ou guilda) a até 35 tiles está brigando com um inimigo e, chegando lá, o lado
 * deles vence — vai ajudar. Em recuperação, não sai da caça para isso.
 */
function warAssist(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  if (w.now < (b.nextAssistAt ?? 0) || !warChooser(w, h)) return false;
  b.nextAssistAt = w.now + 3000;
  if (b.mode === 'raid' || b.mode === 'town' || b.mode === 'retreat' || hpPct(h) < 0.7) return false;
  if (warRecovering(w, h) || engagedByMonsters(w, h)) return false;
  let best: { foe: PlayerEntity; ally: PlayerEntity; d: number } | null = null;
  for (const ally of allActors(w)) {
    const reach = w.social.war.mode === 'guilds' ? 55 : 35; // guilda: atravessa o mapa para socorrer o time
    if (ally === h || ally.dead || !isWarAlly(w, h.id, ally.id) || chebyshev(ally, h) > reach) continue;
    for (const foe of warEnemiesNear(w, ally, 8)) {
      if (!(attackedRecently(w, foe.id, ally.id, 5000) || ally.targetId === foe.id) || inTown(w, foe))
        continue;
      const odds = (sideStrength(w, ally) + power(h) * 0.8) / Math.max(1, sideStrength(w, foe));
      if (odds < warNeed(w, h, foe) * 0.9 || !levelGapOk(w, h, foe)) continue;
      const d = chebyshev(foe, h);
      if (!best || d < best.d) best = { foe, ally, d };
    }
  }
  if (!best) return false;
  startRaid(w, h, best.foe, best.ally);
  return true;
}

/** Alvo para ir caçar: inimigo fora da vila que o meu lado (eu e quem está comigo) vence com folga. */
export function pickRaidTarget(w: World, h: HeroEntity, maxDist = 120): PlayerEntity | null {
  const mine = sideStrength(w, h, 10);
  let best: { foe: PlayerEntity; score: number } | null = null;
  for (const foe of allActors(w)) {
    if (foe === h || foe.dead || !isWarEnemy(w, h.id, foe.id) || inTown(w, foe) || onTruce(w, h, foe.id))
      continue;
    const d = chebyshev(foe, h);
    if (d > maxDist) continue;
    const odds = mine / Math.max(1, sideStrength(w, foe));
    if (odds < warNeed(w, h, foe) * 1.05 || !levelGapOk(w, h, foe)) continue;
    const foeHp = foe.character.health / Math.max(1, foe.stats.maxHealth);
    const score =
      warSkullBonus(w, h, foe) +
      Math.min(odds, 3) * 0.5 -
      d / 60 +
      (h.brain.grudge?.id === foe.id ? 0.6 : 0) +
      (1 - foeHp) * 0.3 -
      affinityOf(h, foe.id) * 0.3;
    if (!best || score > best.score) best = { foe, score };
  }
  return best?.foe ?? null;
}

export function startRaid(w: World, h: HeroEntity, foe: PlayerEntity, helping?: PlayerEntity): void {
  const b = h.brain;
  if (pacifist(w, h)) return setMode(w, h, 'decide'); // passou da caveira vermelha: não sai caçando gente
  setMode(w, h, 'raid', 4 * 60000);
  b.raidTargetId = foe.id;
  b.raidIntel = null;
  if (helping) heroSay(w, h, 'warHelp', { player: helping.character.name }, 30000);
  else heroSay(w, h, 'warRaid', { player: foe.character.name }, 60000);
}

/**
 * Caçando um inimigo: vai até onde ele foi visto por último (a posição é atualizada de tempos em tempos, como quem
 * pergunta no chat "onde ele tá?"). Ao avistá-lo, refaz a conta: vence, ataca; quase, espera o grupo chegar; perde
 * feio, desiste e guarda a rixa para depois. Desiste também se ele entrar na vila ou se faltar vida/poção.
 */
export function raid(w: World, h: HeroEntity): void {
  const b = h.brain;
  const foe = actorById(w, b.raidTargetId ?? null);
  const done = (cool = 45000): void => {
    b.raidTargetId = null;
    b.raidIntel = null;
    b.nextRaidAt = w.now + cool + w.rng.next() * cool;
    setMode(w, h, 'decide');
  };
  // fora da guerra, a caçada é a vingança contra quem o matou (PK ligado)
  const vendetta = !atWar(w) && !!foe && w.social.pvp && b.grudge?.id === foe.id && w.now <= b.grudge.until && !onTruce(w, h, foe.id);
  if (
    (!atWar(w) && !vendetta) ||
    !foe ||
    foe.dead ||
    (atWar(w) && !isWarEnemy(w, h.id, foe.id)) ||
    (b.modeUntil && w.now > b.modeUntil)
  )
    return done();
  if (hpPct(h) < 0.5 || potionsOf(w, h) <= LOW_POTIONS) return done();
  if (inTown(w, foe)) {
    heroSay(w, h, 'pkEscaped', { player: foe.character.name }, 60000);
    return done();
  }
  // criaturas no caminho: resolve primeiro (a caçada continua depois)
  if (engagedByMonsters(w, h)) return hunt(w, h, true, true);
  const d = chebyshev(foe, h);
  if (d <= 10 && hasLineOfSight(w, h, foe)) {
    const odds = warOdds(w, h, foe);
    const need = warNeed(w, h, foe);
    const foeHp = foe.character.health / Math.max(1, foe.stats.maxHealth);
    if ((odds >= need && levelGapOk(w, h, foe)) || (foeHp < 0.25 && odds >= 0.9)) {
      startPk(w, h, foe.id, vendetta ? 'revenge' : 'war');
      return;
    }
    // sozinho não fecha a conta, mas com a guilda/grupo sim: chama quem está livre e espera chegarem
    if (callForWarHelp(w, h, foe)) {
      if (h.path?.length) {
        h.path = null;
        h.pathGoal = null;
        b.walkReq = null;
      }
      return;
    }
    // perde feio (ou está sozinho, sem ninguém para chegar): desiste por agora e guarda a conta
    if (odds < need * 0.75 || !partyOf(w, h.id)) {
      markDanger(w, h, foe.id, 5 * 60000);
      heroSay(w, h, 'revengeLater', { player: foe.character.name }, 120000);
      return done(2 * 60000);
    }
    // quase: para e espera o grupo encostar (não entra na briga em desvantagem)
    if (h.path?.length) {
      h.path = null;
      h.pathGoal = null;
      b.walkReq = null;
    }
    return;
  }
  if (!b.raidIntel || w.now - b.raidIntel.at > 8000) b.raidIntel = { x: foe.x, y: foe.y, at: w.now };
  if (d > 12) keepHaste(w, h);
  const goal = b.raidIntel;
  if (!h.path?.length || !b.walkReq || chebyshev(b.walkReq, goal) > 3) goTo(w, h, goal.x, goal.y, 150000, 3);
}

/** Larga a briga empatada: trégua de ~3 min com ele; com a vida baixa, recua para se refazer. */
function warDisengage(w: World, h: HeroEntity, foe: PlayerEntity): void {
  const b = h.brain;
  const until = w.now + (2.5 + w.rng.next()) * 60000;
  (b.warTruce ??= {})[foe.id] = until;
  // a trégua vale para os dois lados (o outro também cansou de trocar poção): ele larga a briga no próximo pensamento
  const other = w.heroes.get(foe.id);
  if (other) (other.brain.warTruce ??= {})[h.id] = Math.max(other.brain.warTruce[h.id] ?? 0, until);
  for (const [id, t] of Object.entries(b.warTruce)) if (t <= w.now) delete b.warTruce[id];
  heroSay(w, h, 'revengeLater', { player: foe.character.name }, 60000);
  b.nextRaidAt = Math.max(b.nextRaidAt ?? 0, w.now + 60000);
  if (hpPct(h) < 0.5 && warFlee(w, h, foe)) return;
  setMode(w, h, 'decide');
}

/**
 * Sai de uma briga perdida: sem PZ lock, recua para o templo; com ele (não entra na área protegida), corre para perto
 * do aliado mais próximo. Sem ninguém para quem correr, retorna false (a legítima defesa decide: luta).
 */
export function warFlee(w: World, h: HeroEntity, foe: PlayerEntity): boolean {
  const b = h.brain;
  if (isPzLocked(w, h.id) && !nearestWarAlly(w, h)) return false;
  // pede reforço enquanto sai (os aliados livres vêm atrás do inimigo)
  callForWarHelp(w, h, foe);
  heroSay(w, h, 'flee', { player: foe.character.name }, 20000);
  markDanger(w, h, foe.id, 5 * 60000);
  b.retreatWhy = `guerra: inimigos demais (${foe.character.name})`;
  if (b.mode !== 'retreat') setMode(w, h, 'retreat');
  return true;
}

/** Afasta-se do inimigo (sem abrigo nem aliado para onde correr): um ponto livre do lado oposto a ele. */
export function runFrom(w: World, h: HeroEntity, foe: PlayerEntity, avoidTown = false): boolean {
  const dx = Math.sign(h.x - foe.x) || (w.rng.chance(0.5) ? 1 : -1);
  const dy = Math.sign(h.y - foe.y);
  if (h.targetId && !w.monsters.has(h.targetId)) setTarget(w, null);
  keepHaste(w, h);
  if (h.path?.length && isMoving(h, w.now)) return true;
  // sem poção: para fora da cidade (é onde todo mundo passa) e, se o lado oposto estiver fechado, pelos lados
  if (avoidTown) {
    const dirs = [[dx, dy], [dx, 0], [0, dy || 1], [dx, dy ? -dy : 1], [dy || 1, dx], [0, -(dy || 1)]] as const;
    for (const city of inTown(w, h) ? [false, true] : [false])
      for (const d of [14, 10, 7, 4])
        for (const [sx, sy] of dirs) {
          const p = { x: h.x + sx * d, y: h.y + sy * d };
          if (!canEnter(w, p.x, p.y, false, h.id) || isPz(w.map, p.x, p.y) || (!city && inTown(w, p))) continue;
          h.path = null;
          goTo(w, h, p.x, p.y, 4000);
          if (h.path) return true;
        }
    return false;
  }
  for (const d of [14, 10, 7, 4]) {
    const x = h.x + dx * d;
    const y = h.y + dy * d;
    if (canEnter(w, x, y, false, h.id) && !isPz(w.map, x, y)) {
      goTo(w, h, x, y, 40000);
      return true;
    }
  }
  return false;
}

function nearestWarAlly(w: World, h: HeroEntity): PlayerEntity | null {
  return (
    allActors(w)
      .filter(
        (a) => a !== h && !a.dead && isWarAlly(w, h.id, a.id) && chebyshev(a, h) <= 30 && chebyshev(a, h) > 2,
      )
      .sort((a, c) => chebyshev(a, h) - chebyshev(c, h))[0] ?? null
  );
}

/** Corre (Corrida) para perto do aliado mais próximo. Retorna false se não há aliado longe dele (já está junto). */
export function regroup(w: World, h: HeroEntity): boolean {
  const ally = nearestWarAlly(w, h);
  if (!ally) return false;
  if (h.targetId && !w.monsters.has(h.targetId)) setTarget(w, null);
  keepHaste(w, h);
  const b = h.brain;
  if (!h.path?.length || !b.walkReq || chebyshev(b.walkReq, ally) > 2) goTo(w, h, ally.x, ally.y, 60000, 1);
  return true;
}

/** A guerra mudou (ligou, desligou ou trocou de modo): cada herói reavalia tudo já no próximo pensamento. */
export function heroWarChanged(w: World, h: HeroEntity): void {
  const b = h.brain;
  b.nextWarThinkAt = 0;
  b.nextAssistAt = 0;
  b.nextBetrayAt = w.now + 30000 + w.rng.next() * 30000;
  b.nextRaidAt = w.now + 5000 + w.rng.next() * 15000;
  b.raidTargetId = null;
  b.raidIntel = null;
  b.warTruce = {};
  b.groupThinkAt = 0;
  b.nextGroupAt = Math.min(b.nextGroupAt, w.now);
  if (b.mode === 'pk' || b.mode === 'raid' || (b.mode === 'follow' && !followingHuman(w, h)))
    setMode(w, h, 'decide');
}

/**
 * Busca o conflito na escolha da caça: área com inimigos que o lado dele vence rende mais (é onde a guerra acontece);
 * com inimigos fortes demais por perto, rende menos. Em recuperação, só evita os fortes.
 */
export function warSpotFactor(w: World, h: HeroEntity, spawns: readonly { x: number; y: number }[]): number {
  if (!atWar(w)) return 1;
  const mine = sideStrength(w, h, 10);
  const recovering = warRecovering(w, h);
  let prey = 0;
  let threat = 0;
  for (const foe of allActors(w)) {
    if (foe === h || foe.dead || !isWarEnemy(w, h.id, foe.id) || !spawns.some((s) => chebyshev(s, foe) <= 15))
      continue;
    const odds = mine / Math.max(1, power(foe));
    if (odds >= warNeed(w, h, foe)) prey++;
    else if (odds < 0.8) threat++;
  }
  return (recovering ? 1 : 1 + Math.min(2, prey) * 0.3) * (threat ? 0.5 : 1);
}
