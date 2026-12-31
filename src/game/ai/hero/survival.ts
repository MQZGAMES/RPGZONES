// Staying alive: potions, healing, fighting back when cornered, breaking out of a ring of creatures.
import { spellManaCost } from '../../../domain/rules/spells';
import { chebyshev } from '../../../domain/value-objects/position';
import { castCheck, castSpell } from '../../abilities/spells';
import { currentTarget, hasLineOfSight, setTarget } from '../../combat/combat';
import { monstersOn, monstersWithin } from '../../entities/monsterQuery';
import type { HeroEntity, MonsterEntity, PlayerEntity } from '../../entities/types';
import { actorSpeed, actorSpeed as speedOf } from '../../movement/follow';
import { canEnter, isMoving, tryStep } from '../../movement/movement';
import { allActors, type World } from '../../simulation/World';
import { actorById, attackedRecently, atWar, isPzLocked, partyOf } from '../../social/social';
import { isPz, isSolid } from '../../world/GameMap';
import { isRanged, ROLES } from '../heroRoles';
import { personaOf, spellAverage } from '../heroTactics';
import { alliesNear, assess, heroDpsVs, monsterDps, monsterMaxHit } from '../heroThreat';
import { leaderOnly } from './follow';
import { loyalToHuman } from './group';
import { kiteWorks } from './kiting';
import { canHitNow, exitsOf } from './moves';
import { announceTrip } from './partyTrips';
import { reacted } from './social';
import { castsNow, fightSpells, manaEffort } from './spells';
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
import { keepHaste } from './training';
import { heroSay, partyMembers } from './voice';

/**
 * Reage a quem está batendo nele em QUALQUER atividade: sem alvo (seguindo, na vila, preso fugindo) ele escolhe o
 * atacante mais fraco/perto e luta com as magias, em vez de ficar parado bebendo todas as poções até morrer.
 */
export function fightBack(w: World, h: HeroEntity): void {
  const b = h.brain;
  if (b.mode === 'pk' || b.mode === 'dead' || isPz(w.map, h.x, h.y)) return;
  // correndo sem poção: ignora quem bate (só abre caminho se estiver totalmente cercado, ver breakOut)
  if (b.dryRun && exitsOf(w, h) > 0) return;
  // dinâmica "só o alvo do líder": não revida em mais ninguém
  if (leaderOnly(w, h)) return;
  // sem como bater (varinha sem mana e sem mana para magia): ficar "lutando" é ficar parado apanhando — melhor fugir
  if (!canHitNow(w, h)) return;
  const attackers = monstersOn(w, h.id).filter((m) => chebyshev(m, h) <= Math.max(2, Math.min(5, m.def.attack.range)));
  if (!attackers.length) return;
  const adjacent = attackers.filter((m) => chebyshev(m, h) <= 1).length;
  const stuckMs = w.now - b.lastPos.at;
  const moving = isMoving(h, w.now) || !!h.path?.length;
  // fugindo/andando: continua; só luta se a rota de fuga falhou de verdade (sem caminho nenhum) ou se está cercado.
  // (antes "parado" bastava — e era justamente o revidar que o deixava parado: travava para sempre na fuga)
  const routeFailed = w.now - (b.routeFailedAt ?? -Infinity) < 3000;
  // cercado (3+ encostadas) ele luta em vez de fugir — mas só se a luta leva a algum lugar: se nem a mais fraca do
  // cerco cai em ~25 s (sem arma, sem mana), lutar é ficar curando para sempre no mesmo lugar; aí tenta sair
  const hopeless =
    adjacent >= 3 &&
    Math.min(...attackers.filter((m) => chebyshev(m, h) <= 1).map((m) => m.hp / heroDpsVs(w, h, m))) > 25;
  // (antes "3+ encostadas" bastava para ele parar e lutar a luta que já tinha decidido largar — morria parado com
  // casas livres em volta. Agora só luta na fuga quem não tem por onde sair: com uma brecha, ele anda)
  if (
    (b.mode === 'retreat' || b.mode === 'town') &&
    !(routeFailed && stuckMs > 1200) &&
    (exitsOf(w, h) > 0 || hopeless)
  )
    return;
  if (b.mode === 'retreat' || b.mode === 'town') b.fightBackUntil = w.now + 2500;
  if (
    moving &&
    stuckMs < 1200 &&
    adjacent < 2 &&
    b.mode !== 'follow' &&
    b.mode !== 'hunt' &&
    b.mode !== 'train'
  )
    return;
  let target = currentTarget(w);
  if (!target || !target.alive || target.targetId !== h.id) {
    // primeiro quem dá para acertar daqui (à vista e ao alcance da arma), depois o mais ferido e mais perto
    const range = Math.max(1, h.stats.weapon.range);
    const hittable = (m: MonsterEntity) =>
      chebyshev(m, h) <= range && (range <= 1 || hasLineOfSight(w, h, m)) ? 0 : 1;
    target = attackers.sort(
      (a, c) =>
        hittable(a) - hittable(c) ||
        a.hp / a.def.health - c.hp / c.def.health ||
        chebyshev(a, h) - chebyshev(c, h),
    )[0]!;
    setTarget(w, target.id);
  }
  // em hunt/follow o próprio modo já lança as magias; nos demais a luta é aqui
  if (b.mode !== 'hunt' && b.mode !== 'follow' && b.mode !== 'train' && castsNow(w, h, adjacent))
    fightSpells(w, h, target, adjacent);
}

/** A criatura tira metade da vida cheia dele num golpe só (dois golpes seguidos matam antes da poção)? */
export function isLethal(h: HeroEntity, m: MonsterEntity): boolean {
  return monsterMaxHit(h, m) >= h.stats.maxHealth * 0.5;
}

/** As criaturas encostadas, se ele está preso: nenhuma casa em volta livre para pisar e 2+ criaturas encostadas. */
export function trappedBy(w: World, h: HeroEntity): MonsterEntity[] | null {
  const ring = monstersWithin(w, h, 1);
  if (ring.length < 2) return null;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) if ((dx || dy) && canEnter(w, h.x + dx, h.y + dy, false, h.id)) return null;
  return ring;
}

/**
 * Cercado, ele quer sair? Quem não é Knight, sempre: preso no meio do bolo só apanha. O Knight gosta do cerco (a magia
 * de área acerta todos de uma vez) e só abre caminho quando está morrendo, com poucas poções ou perdendo a luta.
 */
function wantsBreakout(w: World, h: HeroEntity): boolean {
  if (h.character.vocation !== 'knight' || h.brain.mode === 'retreat') return true;
  const pct = hpPct(h);
  const ring = monstersOn(w, h.id).filter((m) => chebyshev(m, h) <= 1).length;
  return pct < 0.55 || potionsOf(w, h) <= 5 || (ring >= 3 && pct < 0.75 && assess(w, h).margin < 1.2);
}

/**
 * Cercado e querendo sair: mata primeiro a criatura do cerco que cai mais rápido (a mais fraca; empate, a que mais
 * machuca) com a melhor magia de alvo único, para abrir uma brecha. Aberta a brecha, dá um passo para a casa com menos
 * criaturas encostadas (o Knight só se precisava sair) e devolve o turno à lógica normal (caça, fuga, distância).
 * Retorna true se tomou conta do turno.
 */
export function breakOut(w: World, h: HeroEntity): boolean {
  const b = h.brain;
  if (b.mode === 'pk' || b.mode === 'dead' || isPz(w.map, h.x, h.y)) return false;
  const ring = trappedBy(w, h);
  if (ring && wantsBreakout(w, h)) {
    b.breakoutUntil = w.now + 6000;
    b.breakoutAt = w.now;
    const ttk = (m: MonsterEntity) => m.hp / Math.max(0.5, heroDpsVs(w, h, m));
    const weakest = ring.sort((a, c) => ttk(a) - ttk(c) || monsterDps(w, h, c) - monsterDps(w, h, a))[0]!;
    if (currentTarget(w)?.id !== weakest.id) setTarget(w, weakest.id);
    // magia de área que pega o cerco todo (Chama Sagrada, Nova de Fogo, Giro de Aço) também abre caminho; senão a de
    // alvo único na mais fraca
    // (a sequência de magias da vocação: a de área que pega o cerco todo — Chama Sagrada, Nova de Fogo, Giro de Aço —
    // ou a de alvo único na mais fraca, com o golpe de misericórdia esperto)
    fightSpells(w, h, weakest, ring.length);
    return true;
  }
  // quase cercado (uma saída só e 2+ encostadas): sai pela brecha ANTES de o cerco fechar (morria quem esperava)
  if (!ring && !isMoving(h, w.now) && w.now - (b.nearTrapAt ?? -Infinity) > 1500 && exitsOf(w, h) === 1) {
    const touching = monstersOn(w, h.id).filter((m) => chebyshev(m, h) <= 1);
    const hold = h.character.vocation === 'knight' && !wantsBreakout(w, h);
    if (touching.length >= 2 && !hold) {
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++) {
          if ((!dx && !dy) || !canEnter(w, h.x + dx, h.y + dy, false, h.id)) continue;
          if (dx && dy && (isSolid(w.map, h.x + dx, h.y) || isSolid(w.map, h.x, h.y + dy))) continue;
          b.nearTrapAt = w.now;
          h.path = null;
          if (tryStep(w, h, dx, dy, speedOf(w, h), false)) return true;
        }
    }
  }
  if (!ring && b.breakoutUntil > w.now) {
    // brecha aberta: sai do meio (uma casa com menos criaturas em volta); dali em diante a lógica de sempre
    b.breakoutUntil = 0;
    if (isMoving(h, w.now) || h.path?.length) return false;
    const foes = monstersOn(w, h.id).filter((m) => chebyshev(m, h) <= 2);
    const touching = (x: number, y: number) => foes.filter((m) => Math.max(Math.abs(m.x - x), Math.abs(m.y - y)) <= 1).length;
    let best: { dx: number; dy: number; n: number } | null = null;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        if ((!dx && !dy) || !canEnter(w, h.x + dx, h.y + dy, false, h.id)) continue;
        const n = touching(h.x + dx, h.y + dy);
        if (!best || n < best.n) best = { dx, dy, n };
      }
    if (best && best.n < touching(h.x, h.y)) tryStep(w, h, best.dx, best.dy, speedOf(w, h), false);
  }
  return false;
}

/** Magias de alvo único de dano de cada vocação (os graus II/III entram sozinhos). */
export const SINGLE_SPELLS: Record<string, string[]> = {
  knight: ['brutal_strike'],
  sorcerer: ['thunder_strike', 'flame_lance', 'arcane_bolt'],
  druid: ['earth_thorn', 'ice_shard'],
  paladin: ['divine_shot', 'holy_arrow'],
};

/**
 * Golpe de misericórdia esperto, antes da sequência de magias de cada vocação:
 * - `skip`: o golpe básico já derruba o alvo (e ele não está fugindo) — não gasta mana;
 * - `cast`: uma magia (entre `ids` e seus graus) mata o alvo — sai a mais barata que mata (nada de grau III num resto
 *   de vida), sem deixar a mana abaixo da reserva;
 * - `none`: nenhuma mata; segue a prioridade de sempre da vocação (medida nas simulações).
 */
export function smartStrike(
  w: World,
  h: HeroEntity,
  target: MonsterEntity,
  ids: readonly string[] | undefined,
  minManaPct: number,
  fleeing: boolean,
): 'cast' | 'skip' | 'none' {
  if (!ids?.length) return 'none';
  const voc = h.character.vocation;
  const basicHit = (heroDpsVs(w, h, target) * (h.stats.attackIntervalMs / 1000)) / (1.12 * ROLES[voc].dpsMul);
  if (!fleeing && target.hp <= basicHit * 0.9) return 'skip';
  const lv = h.character.level;
  const reserve = minManaPct * h.stats.maxMana;
  let best: { id: string; cost: number } | null = null;
  for (const base of ids)
    for (const id of [base]) {
      const s = w.data.spells[id];
      if (!s || !s.vocations.includes(voc) || lv < s.minLevel || !castCheck(w, s).ok) continue;
      const cost = Math.max(1, spellManaCost(s, lv));
      if (h.character.mana - cost < reserve) continue;
      const res = s.element ? (target.def.resistances?.[s.element] ?? 1) : 1;
      if (spellAverage(w, h, id) * res * 0.85 < target.hp) continue;
      if (!best || cost < best.cost) best = { id, cost };
    }
  if (best && castSpell(w, best.id)) return 'cast';
  return 'none';
}

export function survive(w: World, h: HeroEntity): void {
  const t = h.hero.temperament;
  const pct = hpPct(h);
  // quem está batendo nele: corpo a corpo encostado e atiradores dentro do alcance DELES (antes o corte era 3 tiles:
  // quem atirava de 4 ou mais não contava, e ele só bebia a poção com 25% de vida, sem nunca "ver" o perigo)
  const attackers = monstersOn(w, h.id).filter((m) => chebyshev(m, h) <= Math.max(2, m.def.attack.range));
  // apanhando de personagens (PK): conta para a poção e para a cura como as criaturas
  const pvpHit =
    w.social.pvp &&
    allActors(w).some(
      (a) => a !== h && !a.dead && chebyshev(a, h) <= 7 && attackedRecently(w, a.id, h.id, 4000),
    );
  // régua de ameaça: quem está na briga, quanto dano chega por segundo e quanto tempo de vida resta
  const a = assess(w, h);
  const hp = h.character.health;
  const shielded = h.buffs.some((b) => b.kind === 'manaShield');
  if (a.mons.length && a.margin < 2.4) h.brain.heavyUntil = w.now + 10 * 60000; // luta apertada: estoca mais poção da próxima vez
  // perigo de morrer antes da próxima poção: um golpe forte tira metade da vida, ou restam poucos segundos
  const danger = !!a && attackers.length > 0 && (hp < a.maxHit * 2.2 || a.secondsLeft < 3.5);
  // poção de vida: com alguém batendo, abaixo do limiar da prudência; em emergência (<25%) bebe sempre
  // em grupo age mais cedo (os colegas seguram a briga enquanto ele se cura): não espera chegar perto do fim
  const grouped = alliesNear(w, h) > 0;
  const persona = personaOf(t);
  // como gente: ele percebe a vida baixa e reage um instante depois (no aperto — vida no fim ou golpe que mata —, na hora)
  const urgent = pct < 0.3 || danger;
  const wantsPotion =
    (pct < 0.45 + t.caution * 0.15 + (grouped ? 0.1 : 0) + persona.drink && (attackers.length || pvpHit)) || pct < 0.25 || danger;
  if (wantsPotion && (urgent || reacted(w, h, 'potion'))) {
    const idx = pickPotion(w, h, danger || pct < 0.25);
    if (idx >= 0) drinkHealth(w, h, idx);
    delete h.brain.human.noticed.potion;
  } else if (!wantsPotion) delete h.brain.human.noticed.potion;
  if (pct < (grouped ? 0.75 : 0.65) && h.character.vocation === 'druid' && tryCast(w, h, 'sap_blessing')) {
    // Bênção da Seiva: cura forte + regeneração (e cura o grupo)
  } else if (
    pct < (grouped ? 0.7 : 0.6) &&
    // (a Luz Restauradora só com mana sobrando: sem mana o Paladin fica sem Corrida para fugir)
    ((h.character.mana > h.stats.maxMana * 0.5 && tryCast(w, h, 'holy_light')) ||
      tryCast(w, h, 'second_wind'))
  ) {
    // Paladin: Luz Restauradora; Knight: Segundo Fôlego (curam mais que o Respiro Vital para eles)
  } else if (pct < (grouped ? 0.7 : 0.6)) tryCast(w, h, 'light_heal');
  if (attackers.length >= 2 && pct < 0.7) tryCast(w, h, 'stone_skin');
  // em grupo, ferido e com criatura em cima: recua para trás dos colegas (eles pegam a criatura) em vez de apanhar até o fim
  if (grouped && attackers.length && pct < 0.55 && h.character.vocation !== 'knight')
    kiteToAlly(w, h, attackers);
  if (
    pct < 0.5 &&
    attackers.length >= 2 &&
    isRanged(h.character.vocation) &&
    h.character.mana > h.stats.maxMana * 0.6 &&
    !h.buffs.some((b) => b.kind === 'manaShield')
  )
    tryCast(w, h, 'mana_shield');
  if (attackers.length >= 2 && pct < 0.75) tryCast(w, h, 'iron_roar');
  // mana baixa no meio da luta: bebe poção de mana para não ficar inútil (magias são o principal dano)
  const manaPct = h.character.mana / Math.max(1, h.stats.maxMana);
  // disciplina de mana: luta fácil não pede poção (a varinha/arco não gasta mana); quanto mais pesada, mais cedo bebe
  const effort = manaEffort(w, h, currentTarget(w));
  const drinkBelow = shielded
    ? 0.6
    : effort === 'heavy'
      ? isRanged(h.character.vocation) ? 0.4 : 0.35
      : effort === 'normal'
        ? 0.25
        : 0.1;
  if (manaPct < drinkBelow) {
    // mana no fim (ou com o Escudo de Mana segurando a vida) é emergência; fora disso, o tempo de reação dele
    if (manaPct < Math.min(0.15, drinkBelow) || shielded || reacted(w, h, 'mana')) {
      const idx = pickManaPotion(w, h);
      if (idx >= 0) drinkMana(w, h, idx);
      delete h.brain.human.noticed.mana;
    }
  } else delete h.brain.human.noticed.mana;
  // foge ainda com vida: luta perdida (a régua diz que não dá), cercado de criaturas ou sem poção e metade da vida
  const noPotions = potionsOf(w, h) === 0;
  // com o Escudo de Mana a vida só cai quando a mana acaba: o perigo aparece na mana, não na vida
  const shieldLow = shielded && h.character.mana < h.stats.maxMana * 0.75;
  // só foge quando a régua diz que perde MESMO com as poções e a vida já caiu; a coragem aprendida adia a decisão
  const fleeMargin = 0.75 + (0.5 - t.bravery) * 0.3 - h.brain.bold * 0.25 + persona.flee;
  const outmatched = !!a && a.mons.length > 0 && a.margin < fleeMargin && (pct < 0.65 || shieldLow);
  // cercado só pesa quando a luta não é folgada (com a régua em dia e poções, é só bater e beber)
  // (o Knight gosta do cerco: só conta para ele quando quer mesmo sair — morrendo, sem poções ou perdendo)
  // Paladin solo lurando: o trem e o bolo são o plano (ele circula longe delas); só foge pelos outros motivos
  const kiting = kiteWorks(w, h);
  const swarmed =
    !kiting &&
    attackers.length >= 4 && pct < 0.7 && a.margin < 1.5 && (h.character.vocation !== 'knight' || wantsBreakout(w, h));
  // "trem" de criaturas atrás dele e a luta não é segura: sai antes de a vida (ou o escudo) começar a cair
  // (já cercado — 2+ encostadas — e com vida e poções, correr só entrega as costas: as criaturas contornam e alcançam)
  const pinned =
    attackers.filter((m) => chebyshev(m, h) <= 1).length >= 2 && pct > 0.6 && potionsOf(w, h) >= 4;
  // (com a vida alta, só o bolo sem chance o faz sair; e quem acabou de virar para lutar não desiste no passo seguinte)
  const steady = pct > 0.75 && potionsOf(w, h) >= 6 && (w.now < h.brain.standUntil || a.margin > 0.6);
  const train =
    !!a &&
    !kiting &&
    !pinned &&
    !steady &&
    a.mons.filter((m) => m.targetId === h.id).length >= 3 &&
    a.margin < fleeMargin + 0.35 - h.brain.bold * 0.1;
  // poções no fim: foge cedo, enquanto ainda dá tempo (sem dinheiro para repor ele só caça o que é folgado, ver needMargin)
  const dry =
    attackers.length > 0 &&
    ((noPotions && pct < 0.6 && a.margin < 3) ||
      (potionsOf(w, h) <= LOW_POTIONS && pct < 0.45 && a.margin < 3) ||
      (noPotions && pct < 0.35));
  // pouca vida e poucas (ou nenhuma) poções: vai se recuperar — MESMO em grupo (a régua conta os colegas e, com eles
  // por perto, nunca mandava fugir; o herói ficava até morrer). Só fica quem ainda se cura sozinho com magia.
  const selfHeal =
    (h.character.vocation === 'druid' && h.character.mana >= 160) ||
    (h.character.vocation === 'sorcerer' && h.character.mana >= 120);
  const recover = pct < 0.4 && potionsOf(w, h) <= LOW_POTIONS && !selfHeal;
  // "não está dando": a vida segue baixa há alguns segundos mesmo bebendo e a luta não acaba já — gente sai dali em
  // vez de ficar bebendo no mesmo lugar até um golpe mais forte matar (a régua conta o estoque todo de poções, mas a
  // exaustão delas não acompanha o dano que chega)
  const hb = h.brain;
  if (attackers.length && pct < 0.38) hb.lowSince ||= w.now;
  else if (pct >= 0.5 || !attackers.length) hb.lowSince = 0;
  const endsIn = attackers.reduce((s, m) => s + m.hp / Math.max(0.5, heroDpsVs(w, h, m, true)), 0);
  const bleeding = !!hb.lowSince && w.now - hb.lowSince > 2500 && endsIn > 4;
  // a vida despencou (40% da vida cheia em ~3 s, já contando o que bebeu) com 2+ batendo: o dano que chega é muito
  // maior do que ele consegue curar — sai enquanto ainda tem vida para correr
  const trail = (hb.hpTrail ??= []);
  trail.push({ at: w.now, hp });
  while (trail.length && w.now - trail[0]!.at > 3200) trail.shift();
  const plunge =
    attackers.length >= 2 && endsIn > 3 && Math.max(...trail.map((s) => s.hp)) - hp >= h.stats.maxHealth * 0.4;
  // criatura que tira metade da vida CHEIA num golpe: dois golpes seguidos matam antes da poção — não se luta com isso
  // (a régua trabalha com a média e achava a luta folgada; era assim que o Chefe Goblin matava os magos novatos)
  const lethal = attackers.find((m) => isLethal(h, m));
  if (lethal) hb.avoid[lethal.def.id] = Math.max(hb.avoid[lethal.def.id] ?? 0, w.now + 25 * 60000);
  // mago sem mana e sem poção de mana, com criatura em cima: a varinha não bate — ficar é só apanhar
  const manaDry =
    (h.character.vocation === 'sorcerer' || h.character.vocation === 'druid') &&
    attackers.length >= 2 &&
    !canHitNow(w, h) &&
    pickManaPotion(w, h) < 0;
  const wouldFlee =
    manaDry ||
    outmatched ||
      swarmed ||
      train ||
      dry ||
      recover ||
      bleeding ||
      plunge ||
      lethal ||
      (pct < 0.32 - t.bravery * 0.12 && noPotions);
  // sem nenhuma poção de vida e com criatura em cima (ou a vida já caindo): corre para a vila ignorando todos — só
  // fica quem está num grupo seu com a ordem "suicida" (ou se cura sozinho com magia)
  const loyal = loyalToHuman(w, h);
  const suicide = loyal && partyOf(w, h.id)?.supply === 'suicide';
  // sem dinheiro para repor, a vila não resolve (antes ele voltava correndo a cada criatura que encostava e nunca
  // juntava ouro): segue lutando com calma o que é folgado e só corre quando a vida cai ou a luta está perdida
  const broke = noPotions && !canResupply(w, h);
  // (acabou de passar na vila e continua sem poção, ou está com PZ lock e a loja não abre: ir agora também não resolve)
  const townWontHelp = broke || (noPotions && (w.now < h.brain.nextTownAt || (!atWar(w) && isPzLocked(w, h.id))));
  if (broke && partyOf(w, h.id) && !isPz(w.map, h.x, h.y)) heroSay(w, h, 'brokePotions', {}, 4 * 60000);
  const holdsOn = townWontHelp && pct >= (loyal ? 0.35 : 0.45) && !outmatched && !lethal;
  // fugindo de gente com PZ lock: a porta da vila não abre — quem decide o caminho é a fuga (ver retreat)
  const runningAway = !!h.brain.fleeFrom && !atWar(w) && h.brain.mode === 'retreat';
  if (
    noPotions &&
    !selfHeal &&
    !suicide &&
    !holdsOn &&
    !runningAway &&
    !isPz(w.map, h.x, h.y) &&
    (attackers.length > 0 || pct < 0.6) &&
    (h.brain.mode !== 'retreat' || !h.brain.dryRun)
  ) {
    if (partyOf(w, h.id)) announceTrip(w, h, 'estou sem poção e apanhando', 'trappedRun');
    else heroSay(w, h, 'trappedRun', {}, 30000);
    h.brain.retreatWhy = `recuperar: sem poção, correndo para a vila (vida=${Math.round(pct * 100)}%)`;
    if (h.brain.mode !== 'retreat') setMode(w, h, 'retreat');
    h.brain.dryRun = true;
    return;
  }
  // grupo com você de líder (ou chamado por você): não foge nem larga o time — recua para perto dos colegas e segue
  // bebendo; o Knight fica na frente segurando as criaturas
  if (wouldFlee && loyalToHuman(w, h)) {
    if (attackers.length && h.character.vocation !== 'knight') kiteToAlly(w, h, attackers);
    if (h.character.vocation === 'knight' && attackers.length) tryCast(w, h, 'iron_roar');
  } else if (wouldFlee && h.brain.mode !== 'retreat' && !isPz(w.map, h.x, h.y)) {
    heroSay(w, h, 'retreat', {}, 20000);
    h.brain.bold = Math.max(-1, h.brain.bold - 0.12); // fugiu: da próxima vez pensa duas vezes
    h.brain.retreatWhy = `${recover ? 'recuperar ' : ''}${bleeding ? 'sangrando ' : ''}${plunge ? 'despencando ' : ''}${lethal ? 'letal ' : ''}${outmatched ? 'régua ' : ''}${swarmed ? 'cercado ' : ''}${train ? 'trem ' : ''}${dry ? 'seco ' : ''}margem=${a.margin.toFixed(2)} vida=${Math.round(pct * 100)}% pots=${potionsOf(w, h)} alvos=${a.mons.map((m) => m.def.id).join('+')}`;
    // aprendeu: foge de novo da mesma área? não — evita a caça atual e o que o cercou por alguns minutos
    if (outmatched || swarmed || train || bleeding || plunge) {
      for (const m of a.mons)
        if (m.targetId === h.id)
          h.brain.avoid[m.def.id] = Math.max(h.brain.avoid[m.def.id] ?? 0, w.now + 6 * 60000);
      if (h.brain.quarry)
        h.brain.avoid[h.brain.quarry] = Math.max(h.brain.avoid[h.brain.quarry] ?? 0, w.now + 6 * 60000);
    }
    h.brain.fieldRetreats = h.brain.fieldRetreats.filter((at) => w.now - at < 45000);
    h.brain.fieldRetreats.push(w.now);
    setMode(w, h, 'retreat');
  }
}

/** Um passo para o lado dos colegas, longe de quem bate nele (a criatura vem atrás e encontra o tanque). */
function kiteToAlly(w: World, h: HeroEntity, attackers: MonsterEntity[]): void {
  if (isMoving(h, w.now) || h.path?.length) return;
  const foe = [...attackers].sort((a, c) => chebyshev(a, h) - chebyshev(c, h))[0]!;
  const allies = partyMembers(w, h)
    .map((id) => actorById(w, id))
    .filter((a): a is PlayerEntity => !!a && a.id !== h.id && !a.dead && chebyshev(a, h) <= 10)
    .sort(
      (a, c) =>
        (c.character.vocation === 'knight' ? 1 : 0) - (a.character.vocation === 'knight' ? 1 : 0) ||
        chebyshev(a, h) - chebyshev(c, h),
    );
  const ally = allies[0];
  if (!ally || chebyshev(ally, h) <= 1) return;
  keepHaste(w, h);
  let best: { dx: number; dy: number; score: number } | null = null;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue;
      const n = { x: h.x + dx, y: h.y + dy };
      if (!canEnter(w, n.x, n.y, false, h.id) || isPz(w.map, n.x, n.y)) continue;
      const score = chebyshev(n, foe) * 2 - chebyshev(n, ally);
      if (!best || score > best.score) best = { dx, dy, score };
    }
  if (best) tryStep(w, h, best.dx, best.dy, actorSpeed(w, h), false);
}

export function tryCast(w: World, h: HeroEntity, spellId: string): boolean {
  const spell = w.data.spells[spellId];
  if (!spell || !spell.vocations.includes(h.character.vocation)) return false;
  if (!castCheck(w, spell).ok) return false;
  return castSpell(w, spellId);
}
