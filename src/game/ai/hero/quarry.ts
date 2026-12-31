// Which creature to hunt and where: expected XP, loot, risk and taste.
import { chebyshev } from '../../../domain/value-objects/position';
import { monsterList } from '../../entities/monsterQuery';
import type { HeroEntity, MonsterEntity } from '../../entities/types';
import { lootUnitValue } from '../../inventory/inventoryService';
import { actorSpeed as speedOf } from '../../movement/follow';
import { allActors, type World } from '../../simulation/World';
import { atWar, sameParty } from '../../social/social';
import { isRanged } from '../heroRoles';
import { personaOf } from '../heroTactics';
import { alliesAround, alliesNear, fightMargin, RISKY_MARGIN, SAFE_MARGIN, xpPerMinute } from '../heroThreat';
import { tuning } from './decide';
import { wantsMaterialFrom } from './forge';
import { crowdNear, inTown, strongerPlayerNear } from './moves';
import {
  groupHasHealer,
  isBroke,
  LOW_POTIONS,
  potionHeal,
  potionsOf,
  pvpStocked,
  redCautious,
  wellStocked,
} from './supplies';
import { isLethal } from './survival';
import { huntLevels } from './voice';
import { warSpotFactor } from './war';

/** Margem exigida para puxar uma luta: o corajoso aceita menos, o prudente exige mais. */
export function needMargin(w: World, h: HeroEntity): number {
  const scarce =
    (potionsOf(w, h) <= LOW_POTIONS ? 0.5 : 0) +
    (h.character.vocation === 'knight' && !wellStocked(w, h) ? 0.5 : 0); // sem poção não há folga: só luta o que é bem tranquilo
  return (
    SAFE_MARGIN -
    (h.hero.temperament.bravery - 0.5) * 0.4 -
    h.brain.bold * 0.35 +
    (h.brain.frugal ? 0.3 : 0) +
    scarce -
    // em grupo o dano e a cura se somam: aceita lutas mais duras (até -0,45 com 3 colegas por perto)
    Math.min(3, alliesNear(w, h)) * 0.15 -
    // grupo de 3+ arrisca mais (o tanque segura, a cura do Druid e o dano somado fecham a luta rápido)
    (alliesNear(w, h) >= 2 ? 0.15 + (groupHasHealer(w, h) ? 0.1 : 0) : 0) +
    // quem luta de longe não aguenta ser cercado (as criaturas contornam e tomam as casas em volta): mais folga
    (isRanged(h.character.vocation) ? 0.2 : 0) +
    personaOf(h.hero.temperament).margin +
    (redCautious(w, h) ? 0.6 : 0) // caveira vermelha depois de morrer: só o que é bem tranquilo
  );
}

/** Criaturas "de mentira" (vida cheia) para a régua avaliar uma área antes de ir até ela. */
function protoMonsters(w: World, id: string, n: number): MonsterEntity[] {
  const def = w.data.monsters[id];
  return def ? Array.from({ length: n }, () => ({ def, hp: def.health }) as unknown as MonsterEntity) : [];
}

/** Id da espécie pelo nome (o que o evento de dano informa). */
export function monsterIdByName(w: World, name: string | null): string | null {
  if (!name) return null;
  return Object.values(w.data.monsters).find((d) => d.name === name)?.id ?? null;
}

/** XP por minuto esperada numa caça: o que aprendeu (se já caçou lá) ou uma estimativa pelo monstro. */
function expectedRate(w: World, h: HeroEntity, id: string): number {
  const st = h.brain.areaStats[id];
  const def = w.data.monsters[id];
  // estimativa pela régua (quanto leva para matar cada uma); o que ele viveu lá pesa mais depois de uns minutos
  let prior = def ? xpPerMinute(w, h, id) : 10;
  // áreas longe da vila gastam tempo de viagem e de volta
  const sp = w.map.spawns
    .filter((s) => s.monsterId === id)
    .sort((a, b) => chebyshev(a, h) - chebyshev(b, h))[0];
  // (com as Terras do Sul o mapa ficou bem mais fundo: a viagem pesa mais — fugir de longe sem poção mata)
  if (sp) prior /= 1 + chebyshev(sp, h) / 250;
  if (!st || st.ms < 90000) return prior;
  const learned = (st.xp / st.ms) * 60000;
  return learned * 0.7 + prior * 0.3;
}

interface QuarryScore {
  id: string;
  level: number;
  margin: number;
  rate: number;
  safety: number;
  score: number;
}

/**
 * Custo-benefício de cada caça possível: XP por minuto (com o dano do grupo matando mais rápido e a XP dividida) vezes
 * a segurança (margem da régua contra 3 da presa, com os colegas por perto). Vizinhos perigosos, morte recente lá e
 * viagem longa descontam. Nada de cortar tudo e cair na caça mais fraca: sem opção "segura", fica com a menos arriscada
 * que ainda rende.
 */
function scoreQuarries(w: World, h: HeroEntity, explore = false): QuarryScore[] {
  const t = h.hero.temperament;
  // sem poções escolhe uma caça mais tranquila (sem precisar voltar à vila)
  h.brain.frugal = potionHeal(w, h) < h.stats.maxHealth * 1.5;
  const lvl =
    h.character.level +
    (t.bravery - 0.5) * 3 +
    h.brain.mood -
    (potionsOf(w, h) === 0 ? 4 : h.brain.frugal ? 3 : 0) +
    alliesNear(w, h) * 4 +
    tuning(h).huntLevel;
  const need = needMargin(w, h);
  // quantas da presa ele puxa de uma vez: sozinho 2-3 (o corajoso puxa mais); em grupo, mais uma por colega
  const cautious = redCautious(w, h);
  const pull = Math.max(1, Math.min(6, Math.round(2 + t.bravery + alliesNear(w, h))) - (cautious ? 1 : 0));
  // sem poção para brigar com gente: longe de onde está quem o atacou ou matou há pouco
  const hunters =
    w.social.pvp && !atWar(w) && !pvpStocked(w, h)
      ? allActors(w).filter(
          (a) => a !== h && !a.dead && (h.brain.dangerous[a.id] ?? 0) > w.now && !sameParty(w, h.id, a.id) && !inTown(w, a),
        )
      : [];
  const out: QuarryScore[] = [];
  for (const [id, min] of Object.entries(huntLevels(w))) {
    if (min > lvl + 4 || (h.brain.avoid[id] ?? 0) > w.now) continue;
    const spawns = w.map.spawns.filter((s) => s.monsterId === id);
    if (!spawns.length) continue;
    // sozinho, não caça o que o derruba em dois golpes
    if (!alliesNear(w, h) && protoMonsters(w, id, 1).some((m) => isLethal(h, m))) continue;
    // em grupo, a régua vale para o membro mais frágil (o mago não pode morrer para o Knight upar)
    let margin = fightMargin(w, h, protoMonsters(w, id, pull));
    for (const a of alliesAround(w, h))
      if ('brain' in a)
        margin = Math.min(margin, fightMargin(w, a as HeroEntity, protoMonsters(w, id, pull)));
    // segurança: 0 abaixo da margem de risco, sobe até 1 na margem exigida pelo temperamento
    let safety = Math.max(
      0,
      Math.min(1, (margin - RISKY_MARGIN * 0.9) / Math.max(0.2, need - RISKY_MARGIN * 0.9)),
    );
    // espécies que dividem a região (até 12 tiles de um ponto de surgimento): uma perigosa sozinha estraga a área
    for (const sp of w.map.spawns)
      if (
        sp.monsterId !== id &&
        spawns.some((q) => chebyshev(q, sp) <= 12) &&
        (fightMargin(w, h, protoMonsters(w, sp.monsterId, 1)) < RISKY_MARGIN + 0.3 ||
          protoMonsters(w, sp.monsterId, 1).some((m) => isLethal(h, m)))
      ) {
        safety *= 0.25;
        break;
      }
    const st = h.brain.areaStats[id];
    let rate = expectedRate(w, h, id);
    // poucos pontos de surgimento: a área esvazia e ele fica esperando a criatura renascer
    if (spawns.length < 3) rate *= 0.6 + spawns.length * 0.13;
    if (st && w.now - st.lastDeathAt < 15 * 60000) safety *= 0.3; // morreu lá há pouco
    // memória longa: cada morte lá pesa, e o peso some aos poucos (meia-vida de ~40 min)
    if (st?.deaths) safety /= 1 + st.deaths * 0.25 * Math.exp(-(w.now - st.lastDeathAt) / (40 * 60000));
    let score = rate * safety ** 1.5 * warSpotFactor(w, h, spawns);
    // foco em subir: criatura muito abaixo do nível dele rende pouco por tempo — só fica se não houver coisa melhor
    const gap = h.character.level - min;
    const weak = tuning(h).weakGap;
    if (gap > weak) score *= Math.max(0.2, 1 - (gap - weak) * 0.07);
    // a caça que mais rendeu de verdade (já conhecida, sem morte recente) ganha um empurrão: ele volta para ela
    if (st && st.ms > 5 * 60000 && id === favoriteHunt(h) && w.now - st.lastDeathAt > 30 * 60000)
      score *= 1.15;
    // grupo de 3+: vai para as áreas mais difíceis (presa acima do nível dele rende mais XP por abate e o grupo aguenta)
    if (alliesNear(w, h) >= 2) score *= 1 + 0.04 * Math.max(-8, Math.min(12, min - h.character.level));
    // solta o material que falta para evoluir uma peça: entre caças parecidas, prefere esta
    if (wantsMaterialFrom(w, h, id)) score *= 1.15;
    if (explore && !st) score *= 2.5; // vontade de conhecer uma área nova
    // caveira vermelha depois de morrer: longe de gente (aglomeração) e, mais ainda, de quem tem nível mais alto
    if (cautious) {
      if (spawns.some((s) => strongerPlayerNear(w, h, s, 15))) score *= 0.1;
      else if (spawns.some((s) => crowdNear(w, h, s, 15) >= 2)) score *= 0.3;
    }
    if (hunters.length)
      score *= 1 - 0.75 * (spawns.filter((s) => hunters.some((a) => chebyshev(a, s) <= 15)).length / spawns.length);
    out.push({ id, level: min, margin, rate, safety, score });
  }
  // caçador de loot (e, menos, o comerciante): pesa o ouro e os itens que caem por minuto junto com a XP
  // (falido: o ouro pesa tanto quanto a XP até conseguir comprar poção de novo)
  const lw = Math.max(tuning(h).lootWeight, isBroke(w, h) ? 0.5 : 0);
  if (lw > 0 && out.length > 1) {
    const loot = new Map(out.map((q) => [q.id, lootPerMinute(w, q.id, q.rate)]));
    const maxRate = Math.max(...out.map((q) => q.rate), 1e-6);
    const maxLoot = Math.max(...loot.values(), 1e-6);
    for (const q of out) {
      const mix = (1 - lw) * (q.rate / maxRate) + lw * (loot.get(q.id)! / maxLoot);
      q.score *= mix / Math.max(1e-6, q.rate / maxRate);
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Ouro + valor de venda dos itens que uma criatura deixa, em média, por abate. */
function lootPerKill(w: World, id: string): number {
  const def = w.data.monsters[id];
  if (!def) return 0;
  const gold = def.gold.chance * ((def.gold.min + def.gold.max) / 2);
  const items = def.loot.reduce(
    (s, e) => s + e.chance * ((e.min + e.max) / 2) * lootUnitValue(w, e.itemId),
    0,
  );
  return gold + items;
}

/** Loot por minuto esperado numa caça: abates por minuto (pela XP/min e a XP de cada abate) × loot por abate. */
function lootPerMinute(w: World, id: string, xpRate: number): number {
  const xp = Math.max(1, w.data.monsters[id]?.experience ?? 1);
  return (xpRate / xp) * lootPerKill(w, id);
}

/** A caça (já vivida por pelo menos 5 min) que mais rendeu XP por minuto. */
function favoriteHunt(h: HeroEntity): string | null {
  let best: { id: string; rate: number } | null = null;
  for (const [id, st] of Object.entries(h.brain.areaStats)) {
    if (st.ms < 5 * 60000) continue;
    const rate = st.xp / st.ms;
    if (!best || rate > best.rate) best = { id, rate };
  }
  return best?.id ?? null;
}

/** Resumo das melhores caças (ferramentas de diagnóstico). */
export function huntChoiceDebug(w: World, h: HeroEntity): string {
  return scoreQuarries(w, h)
    .slice(0, 6)
    .map((q) => `${q.id}(n${q.level} m${q.margin.toFixed(2)} xp${q.rate.toFixed(0)} s${q.safety.toFixed(2)})`)
    .join(' > ');
}

export function chooseQuarry(w: World, h: HeroEntity, explore = false): string {
  const scored = scoreQuarries(w, h, explore).filter((o) => o.score > 0);
  if (!scored.length) {
    // nada aprovado pela régua: a caça com a maior margem (a mais tranquila) que exista
    const calm = scoreQuarries(w, h, explore).sort((a, b) => b.margin - a.margin)[0];
    return calm?.id ?? 'slime';
  }
  // não perde tempo com presa fraca: só entra na disputa quem rende pelo menos ~70% da melhor (ou a que quer conhecer)
  const best = scored[0]!.score;
  const worthy = scored.filter((o) => o.score >= best * 0.7 || (explore && !h.brain.areaStats[o.id]));
  // escolha ponderada: geralmente a melhor, mas às vezes improvisa
  const total = worthy.reduce((s2, o) => s2 + o.score * o.score, 0);
  let roll = w.rng.next() * total;
  for (const o of worthy) {
    roll -= o.score * o.score;
    if (roll <= 0) return o.id;
  }
  return worthy[0]!.id;
}

/**
 * Vale mais andar até outro ponto da presa (com criaturas vivas) do que esperar o próximo renascimento aqui? Sem
 * criatura morta neste ponto (elas só se afastaram ou estão com outro caçador), espera como antes.
 */
export function betterToMove(w: World, h: HeroEntity, quarry: string, here: { x: number; y: number }): boolean {
  const sp = w.map.spawns.find((s) => s.monsterId === quarry && s.x === here.x && s.y === here.y);
  if (!sp) return false;
  let soonest = Infinity;
  for (const m of monsterList(w)) if (m.spawnId === sp.id && !m.alive) soonest = Math.min(soonest, m.respawnAt - w.now);
  if (soonest === Infinity) return false;
  const best = bestSpawn(w, h, quarry);
  if (!best || (best.x === here.x && best.y === here.y)) return false;
  return (chebyshev(best, h) / Math.max(0.5, speedOf(w, h))) * 1000 < soonest;
}

/** Ponto de surgimento da presa com mais monstros vivos (empate: o mais perto). */
export function bestSpawn(w: World, h: HeroEntity, quarry: string): { x: number; y: number } | null {
  let best: { x: number; y: number; score: number } | null = null;
  for (const sp of w.map.spawns) {
    if (sp.monsterId !== quarry) continue;
    const alive = monsterList(w).filter(
      (m) => m.alive && m.spawnId === sp.id && !m.targetId,
    ).length;
    if (!alive) continue;
    const score = alive * 10 - chebyshev(sp, h) * 0.2;
    if (!best || score > best.score) best = { x: sp.x, y: sp.y, score };
  }
  return best ? { x: best.x, y: best.y } : null;
}
