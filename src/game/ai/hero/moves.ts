// Getting around: shops, routes, stepping aside, getting unstuck.
import { spellManaCost } from '../../../domain/rules/spells';
import { chebyshev } from '../../../domain/value-objects/position';
import { hasLineOfSight, setTarget } from '../../combat/combat';
import { monstersWithin } from '../../entities/monsterQuery';
import type { HeroEntity, NpcEntity } from '../../entities/types';
import { actorSpeed as speedOf } from '../../movement/follow';
import { canEnter, isMoving, tryStep } from '../../movement/movement';
import { planWalk } from '../../movement/walk';
import { allActors, type World } from '../../simulation/World';
import { attackedRecently, atWar, canAttackActor, sameParty } from '../../social/social';
import { isPz, isSolid } from '../../world/GameMap';
import { leaderOnly } from './follow';
import { loyalToHuman } from './group';
import { onTruce, startPk } from './pvp';
import { fleeFromPlayer } from './retreat';
import { setMode, type TownStep } from './state';
import { hpPct, potionsOf } from './supplies';

/** Personagem de fora do grupo, de nível bem mais alto, a até `r` tiles. */
export function strongerPlayerNear(w: World, h: HeroEntity, at: { x: number; y: number }, r: number): boolean {
  return allActors(w).some(
    (a) => a !== h && !a.dead && !sameParty(w, h.id, a.id) && chebyshev(a, at) <= r && a.character.level > h.character.level + 3,
  );
}

/** Gente de fora do grupo a até `r` tiles (aglomeração). */
export function crowdNear(w: World, h: HeroEntity, at: { x: number; y: number }, r: number): number {
  return allActors(w).filter((a) => a !== h && !a.dead && !sameParty(w, h.id, a.id) && chebyshev(a, at) <= r).length;
}

export function npcByShop(w: World, shopId: string): NpcEntity | undefined {
  return [...w.npcs.values()].find((n) => n.def.shopId === shopId);
}

export function npcByAction(w: World, action: string, near?: { x: number; y: number }): NpcEntity | undefined {
  const all = [...w.npcs.values()].filter((n) => n.def.dialog[0]?.options.some((o) => o.action === action));
  return near ? all.sort((a, b) => chebyshev(a, near) - chebyshev(b, near))[0] : all[0];
}

/** Loja (NPC) mais próxima de um ponto: a vila "de casa" naquele momento. */
export function nearestShopNpc(w: World, near: { x: number; y: number }): NpcEntity | undefined {
  return [...w.npcs.values()]
    .filter((n) => n.def.shopId)
    .sort((a, b) => chebyshev(a, near) - chebyshev(b, near))[0];
}

/** A loja vende alguma poção? */
export const sellsPotions = (w: World, shop: { sells: readonly { itemId: string }[] }): boolean =>
  shop.sells.some((o) => w.data.items[o.itemId]?.type === 'potion');

export function goTo(w: World, h: HeroEntity, x: number, y: number, maxNodes = 20000, stopWithin?: number): void {
  const b = h.brain;
  if (b.walkReq && b.walkReq.x === x && b.walkReq.y === y && h.path?.length) return;
  b.walkReq = { x, y };
  const far = chebyshev(h, { x, y }) > 30; // viagem longa: desvia das criaturas e aceita rotas grandes
  if (
    !planWalk(w, x, y, {
      quiet: true,
      maxNodes: far ? Math.max(maxNodes, 150000) : maxNodes,
      stopWithin,
      avoidMonsters: far,
    })
  )
    b.lastPos.at = w.now - 3000;
}

/** Consegue atacar agora? Arma corpo a corpo/distância sempre; varinha só com mana para o disparo ou para uma magia. */
export function canHitNow(w: World, h: HeroEntity): boolean {
  const weapon = h.stats.weapon;
  if (weapon.kind !== 'wand' || !h.character.equipment.mainHand) return true;
  const mana = h.character.mana;
  if (mana >= (weapon.manaCost ?? 0)) return true;
  return w.data.vocations[h.character.vocation].spells.some((id) => {
    const s = w.data.spells[id];
    return !!s && s.effect === 'damage' && spellManaCost(s, h.character.level) <= mana;
  });
}

/**
 * Vigia contra o "parado apanhando": se ele toma dano há ~2,5 s sem atacar nem sair do lugar (alvo inalcançável do
 * outro lado de um obstáculo, atirador fora do alcance, caminho travado, PK que não revida), ele troca para quem dá
 * para acertar daqui ou, sem ninguém ao alcance, foge — em vez de beber poção até morrer.
 */
export function unstick(w: World, h: HeroEntity): void {
  const b = h.brain;
  const hurt = w.now - (b.lastHurtAt ?? -Infinity) < 1500;
  const acting = w.now - h.lastAttackAt < 2500 || isMoving(h, w.now) || w.now - b.lastPos.at < 1500;
  if (!hurt || acting || isPz(w.map, h.x, h.y) || leaderOnly(w, h)) {
    b.passiveSince = 0;
    return;
  }
  if (!b.passiveSince) {
    b.passiveSince = w.now;
    return;
  }
  if (w.now - b.passiveSince < 2500) return;
  b.passiveSince = 0;
  const range = Math.max(1, h.stats.weapon.range);
  const reachable = monstersWithin(w, h, range)
    .filter(
      (m) =>
        m.alive && m.targetId === h.id && chebyshev(m, h) <= range && (range <= 1 || hasLineOfSight(w, h, m)),
    )
    .sort((a, c) => a.hp - c.hp)[0];
  // já mirava quem está ao alcance e mesmo assim não atacou (sem mana para a varinha, arma inútil): não adianta
  // trocar de alvo — sai dali
  if (reachable && h.targetId !== reachable.id) {
    setTarget(w, reachable.id);
    return;
  }
  // personagem batendo nele (PK): revida se der
  const foe = allActors(w).find(
    (a) => a !== h && !a.dead && attackedRecently(w, a.id, h.id, 4000) && !canAttackActor(w, h, a),
  );
  if (foe && !atWar(w) && potionsOf(w, h) === 0 && !loyalToHuman(w, h)) {
    fleeFromPlayer(w, h, foe);
    return;
  }
  if (foe && hpPct(h) > 0.4 && (atWar(w) || !onTruce(w, h, foe.id))) {
    startPk(w, h, foe.id, 'revenge');
    return;
  }
  // ninguém ao alcance: sai dali (e, se o caminho estiver travado, dá um passo para o lado)
  setTarget(w, null);
  h.path = null;
  sidestep(w, h);
  b.retreatWhy = 'travado apanhando sem alcançar ninguém';
  if (b.mode !== 'retreat' && !loyalToHuman(w, h)) setMode(w, h, 'retreat');
}

/** Casas vizinhas onde ele pode pisar agora (sem cortar quina de parede): as saídas de quem está apertado. */
export function exitsOf(w: World, h: HeroEntity): number {
  let n = 0;
  for (let dx = -1; dx <= 1; dx++)
    for (let dy = -1; dy <= 1; dy++) {
      if ((!dx && !dy) || !canEnter(w, h.x + dx, h.y + dy, false, h.id)) continue;
      if (dx && dy && (isSolid(w.map, h.x + dx, h.y) || isSolid(w.map, h.x, h.y + dy))) continue;
      n++;
    }
  return n;
}

/** O ator está na cidade (área protegida ou rua da vila)? */
export function inTown(w: World, a: { x: number; y: number }): boolean {
  return isPz(w.map, a.x, a.y) || !!w.map.city[a.y * w.map.width + a.x];
}

export function distOf(
  w: World,
  step: TownStep,
  from: { x: number; y: number },
  anchor?: { x: number; y: number } | null,
): number {
  const n =
    step.kind === 'shop'
      ? w.npcs.get(step.npcId)
      : step.kind === 'bank'
        ? npcByAction(w, 'openDepot', step.local ? from : (anchor ?? from))
        : step.kind === 'market'
          ? npcByAction(w, 'openMarket', anchor ?? from)
          : npcByAction(w, 'heal', anchor ?? from);
  return n ? chebyshev(n, from) : 0;
}

/** Praça da vila: o chafariz (ou, sem ele, logo abaixo do templo). */
const plazaCache = new WeakMap<object, { x: number; y: number }>();

export function plazaOf(w: World): { x: number; y: number } {
  let p = plazaCache.get(w.map);
  if (!p) {
    const f = w.map.props.find((pr) => pr.propId === 'fountain');
    p = f ? { x: f.x + 1, y: f.y - 1 } : { x: w.map.playerStart.x + 1, y: w.map.playerStart.y + 16 };
    plazaCache.set(w.map, p);
  }
  return p;
}

/** Um passo para um tile livre ao lado (sai da frente de quem está bloqueando). */
export function sidestep(w: World, h: HeroEntity): void {
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ] as const;
  const start = w.rng.int(0, dirs.length - 1);
  for (let i = 0; i < dirs.length; i++) {
    const [dx, dy] = dirs[(start + i) % dirs.length]!;
    if (tryStep(w, h, dx, dy, speedOf(w, h), false)) return;
  }
}

/** Lugar seguro mais perto para deslogar ou ficar AFK: o templo (onde todo mundo nasce). */
export function safeSpot(w: World): { x: number; y: number } {
  return w.map.playerStart;
}
