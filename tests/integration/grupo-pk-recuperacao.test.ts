// Dez/2026: ninguém larga o grupo calado (avisa o motivo e avisa na volta; o líder herói leva todos juntos), quem está sem
// poção não briga com gente (foge, caça para se recuperar e cobra a rixa depois) e o ouro acompanha a vida das criaturas.
import { describe, expect, it } from 'vitest';
import { GAME_DATA } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import type { HeroEntity, MonsterEntity } from '../../src/game/entities/types';
import { heroHelpers, orderHero, updateHeroBrain } from '../../src/game/ai/heroBrain';
import { canEnter, placeOccupant, removeOccupant } from '../../src/game/movement/movement';
import { acceptInvite, configureParty, invite, partyOf } from '../../src/game/social/social';
import type { GameSimulation } from '../../src/game/simulation/GameSimulation';
import { asActor, type World } from '../../src/game/simulation/World';
import { isPz } from '../../src/game/world/GameMap';
import { advance, makeSim } from '../helpers';

const D = GAME_DATA;

function addHero(sim: GameSimulation, id: string, opts: { gold?: number; potions?: number; level?: number } = {}): HeroEntity {
  const def = D.heroes[id]!;
  const c = createCharacter(D, { id: def.slotId, name: def.name, vocation: def.vocation, now: 0, position: sim.world.map.playerStart });
  c.level = opts.level ?? 20;
  c.gold = opts.gold ?? 3000;
  c.bankGold = 0;
  c.inventory = c.inventory.map(() => null);
  const n = opts.potions ?? 40;
  if (n) c.inventory[0] = { itemId: 'potion_health', count: n };
  const h = sim.addHero(def, c) as HeroEntity;
  h.character.health = h.stats.maxHealth;
  h.character.mana = h.stats.maxMana;
  return h;
}

/** Campo aberto longe da vila, sem criaturas. */
function field(w: World): { x: number; y: number } {
  for (const m of w.monsters.values()) {
    m.alive = false;
    m.respawnAt = Infinity;
  }
  const s = w.map.playerStart;
  const free = (x: number, y: number) => canEnter(w, x, y, false, 'x') && !isPz(w.map, x, y) && !w.map.city[y * w.map.width + x];
  for (let r = 30; r < 100; r++)
    for (let dy = -r; dy <= r; dy += 3) {
      const x = s.x + r;
      const y = s.y + dy;
      let ok = true;
      for (let k = -4; k <= 8 && ok; k++) for (let j = -3; j <= 3 && ok; j++) ok = free(x + k, y + j);
      if (ok) return { x, y };
    }
  throw new Error('sem campo');
}

/** Rua da cidade fora da zona de proteção. */
function street(w: World): { x: number; y: number } {
  const { width, height, city } = w.map;
  const ok = (x: number, y: number) => city[y * width + x] === 1 && !isPz(w.map, x, y) && canEnter(w, x, y, false, 'x');
  for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 4; x++) if (ok(x, y) && ok(x + 1, y) && ok(x + 2, y)) return { x, y };
  throw new Error('sem rua');
}

function put(w: World, a: { id: string; x: number; y: number }, x: number, y: number) {
  removeOccupant(w, a as never);
  a.x = x;
  a.y = y;
  placeOccupant(w, a as never);
}

function monsterAt(w: World, x: number, y: number, id: string, target: HeroEntity): MonsterEntity {
  const m = [...w.monsters.values()].find((mm) => mm.def.id === id && !mm.alive && mm.respawnAt === Infinity)!;
  m.alive = true;
  m.hp = m.def.health;
  m.state = 'chasing';
  m.targetId = target.id;
  put(w, m, x, y);
  m.homeX = x;
  m.homeY = y;
  return m;
}

const think = (w: World, h: HeroEntity) =>
  asActor(w, h, () => {
    h.brain.nextThinkAt = 0;
    updateHeroBrain(w, h);
  });

function listen(w: World) {
  const said: { id: string; key?: string }[] = [];
  const system: string[] = [];
  w.events.on('speech', (e) => void said.push({ id: e.entityId, key: e.key }));
  w.human.scope.events.on('message', (e) => void (e.kind === 'system' && system.push(e.text)));
  return { said, system };
}

/** Você de líder com um herói seguindo, os dois no campo. */
function withHuman(id: string, opts: Parameters<typeof addHero>[2]) {
  const sim = makeSim('knight', { seed: 5 });
  const w = sim.world;
  const at = field(w);
  const h = addHero(sim, id, opts);
  invite(w, w.human.id, h.id);
  acceptInvite(w, h.id, w.human.id);
  configureParty(w, w.human.id, { formation: 'follow', supply: 'restock' });
  sim.teleportPlayer(at.x, at.y);
  put(w, h, at.x + 2, at.y);
  h.brain.mode = 'follow';
  return { sim, w, at, h, ...listen(w) };
}

/** Um herói lidera, os outros seguem. */
function heroParty(opts: Parameters<typeof addHero>[2][], formation: 'follow' | 'free' = 'follow') {
  const sim = makeSim('druid', { seed: 6 });
  const w = sim.world;
  const at = field(w);
  sim.teleportPlayer(w.map.playerStart.x, w.map.playerStart.y);
  const heroes = ['boladex', 'maguim', 'distanciado'].slice(0, opts.length).map((id, i) => addHero(sim, id, opts[i]));
  const [leader, ...rest] = heroes as [HeroEntity, ...HeroEntity[]];
  heroes.forEach((h, i) => {
    put(w, h, at.x + i, at.y);
    h.brain.groupUntil = w.now + 3_600_000;
    // hoje todos querem companhia (senão o tamanho do grupo já seria motivo para sair)
    h.brain.session = { style: 'social', startedAt: w.now, company: 4, until: Infinity };
  });
  for (const h of rest) {
    invite(w, leader.id, h.id);
    acceptInvite(w, h.id, leader.id);
    h.brain.mode = 'follow';
  }
  configureParty(w, leader.id, { formation });
  leader.brain.mode = 'hunt';
  return { sim, w, at, leader, rest, ...listen(w) };
}

function duel(foeOpts: Parameters<typeof addHero>[2], heroOpts: Parameters<typeof addHero>[2]) {
  const sim = makeSim('druid', { seed: 8 });
  const w = sim.world;
  const at = field(w);
  sim.setPvp(true);
  sim.teleportPlayer(w.map.playerStart.x, w.map.playerStart.y);
  const h = addHero(sim, 'boladex', heroOpts);
  const foe = addHero(sim, 'distanciado', foeOpts);
  put(w, h, at.x, at.y);
  put(w, foe, at.x + 2, at.y);
  h.brain.mode = 'hunt';
  return { sim, w, at, h, foe, ...listen(w) };
}

describe('grupo: ninguém some calado', () => {
  it('sem poção, avisa o grupo (fala e chat) antes de ir à cidade, e uma vez só', () => {
    const { w, h, said, system } = withHuman('distanciado', { potions: 0 });
    for (let i = 0; i < 4; i++) think(w, h);
    expect(h.brain.mode).toBe('town');
    expect(said.filter((s) => s.id === h.id && s.key === 'restockGo')).toHaveLength(1);
    const notes = system.filter((t) => t.includes('foi à cidade'));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain(h.character.name);
  });

  it('ao voltar para perto do líder, conta que voltou', () => {
    const { w, h, at, said, system } = withHuman('boladex', { potions: 100 });
    h.character.inventory[1] = { itemId: 'potion_mana', count: 100 };
    h.brain.partyTrip = { at: w.now, why: 'repor' };
    put(w, h, at.x + 3, at.y);
    think(w, h);
    expect(said.some((s) => s.id === h.id && s.key === 'partyBack')).toBe(true);
    expect(system.some((t) => t.includes('voltou ao grupo com 100 poções'))).toBe(true);
    expect(h.brain.partyTrip).toBeNull();
  });

  it('com líder herói, mochila com loot não é motivo para largar o grupo', () => {
    const { w, rest } = heroParty([{}, {}]);
    const h = rest[0]!;
    h.character.inventory[1] = { itemId: 'potion_mana', count: 40 };
    for (let i = 0; i < 4; i++) think(w, h);
    expect(h.brain.mode).not.toBe('town');
    expect(partyOf(w, h.id)).not.toBeNull();
  });

  it('metade do grupo sem poção: o líder herói chama e vão todos juntos', () => {
    const { w, leader, said } = heroParty([{}, { potions: 1 }, { potions: 1 }]);
    think(w, leader);
    expect(leader.brain.mode).toBe('town');
    expect(said.some((s) => s.id === leader.id && s.key === 'partyTownLead')).toBe(true);
  });

  it('se despede com o motivo ao sair do grupo', () => {
    const { w, rest, said } = heroParty([{}, {}, {}]);
    const h = rest[0]!;
    h.brain.groupUntil = w.now - 1;
    h.brain.groupThinkAt = 0;
    think(w, h);
    expect(partyOf(w, h.id)).toBeNull();
    expect(said.some((s) => s.id === h.id && s.key === 'partyGoodbye')).toBe(true);
  });
});

describe('sem poção não se briga com gente', () => {
  it('atacado sem poção: foge, guarda a rixa e não revida', () => {
    const { w, h, foe, said } = duel({}, { potions: 0, gold: 0 });
    w.social.aggressions.set(`${foe.id}>${h.id}`, w.now);
    think(w, h);
    expect(h.brain.mode).toBe('retreat');
    expect(h.brain.fleeFrom?.id).toBe(foe.id);
    expect(h.brain.grudge?.id).toBe(foe.id);
    expect(h.brain.revengePending).toBe(true);
    expect(said.some((s) => s.key === 'fleeBroke')).toBe(true);
  });

  it('a fuga afasta de verdade do inimigo', () => {
    const { sim, w, h, foe } = duel({}, { potions: 0, gold: 0 });
    foe.brain.nextThinkAt = Infinity; // (parado)
    w.social.aggressions.set(`${foe.id}>${h.id}`, w.now);
    const d0 = Math.max(Math.abs(h.x - foe.x), Math.abs(h.y - foe.y));
    advance(sim, 5000, 50);
    expect(Math.max(Math.abs(h.x - foe.x), Math.abs(h.y - foe.y))).toBeGreaterThan(d0 + 3);
  });

  it('com poção, revida como antes', () => {
    const { w, h, foe } = duel({ level: 15 }, { potions: 40 });
    w.social.aggressions.set(`${foe.id}>${h.id}`, w.now);
    think(w, h);
    expect(h.brain.mode).toBe('pk');
  });

  /** Briga que já dura um minuto, os dois inteiros e com poção de sobra. */
  function stalemate() {
    const d = duel({ potions: 60 }, { potions: 60 });
    const { w, h, foe } = d;
    w.social.aggressions.set(`${foe.id}>${h.id}`, w.now);
    expect(asActor(w, h, () => heroHelpers.startPk(w, h, foe.id, 'revenge'))).toBe(true);
    h.brain.feud = { since: w.now - 60000, last: w.now };
    h.brain.lastSpokeAt = -Infinity; // (a ameaça de abertura foi há um minuto)
    return d;
  }

  it('briga empatada: trégua entre os dois grupos inteiros', () => {
    const { sim, w, at, h, foe, said } = stalemate();
    const mate = addHero(sim, 'maguim', {});
    put(w, mate, at.x + 3, at.y + 1);
    invite(w, foe.id, mate.id);
    acceptInvite(w, mate.id, foe.id);
    think(w, h);
    expect(h.brain.mode).not.toBe('pk');
    expect(said.some((s) => s.id === h.id && s.key === 'pkTruce')).toBe(true);
    for (const other of [foe, mate]) {
      expect(h.brain.warTruce?.[other.id]).toBeGreaterThan(w.now);
      expect(other.brain.warTruce?.[h.id]).toBeGreaterThan(w.now);
    }
    // uma magia de área perdida não recomeça a briga
    w.social.aggressions.set(`${foe.id}>${h.id}`, w.now);
    think(w, h);
    expect(h.brain.mode).not.toBe('pk');
  });

  it('quem fura a trégua leva o troco', () => {
    const { w, h, foe } = stalemate();
    think(w, h);
    w.now += 10000;
    w.social.aggressions.set(`${foe.id}>${h.id}`, w.now);
    foe.targetId = h.id;
    think(w, h);
    expect(h.brain.mode).toBe('pk');
  });

  it('contra você não há trégua: ele segue se defendendo', () => {
    const { sim, w, at, h, foe } = duel({}, { potions: 60 });
    put(w, foe, at.x + 8, at.y + 3);
    sim.teleportPlayer(at.x + 1, at.y);
    w.human.character.level = 20;
    w.human.character.health = w.human.stats.maxHealth;
    w.social.aggressions.set(`${w.human.id}>${h.id}`, w.now);
    expect(asActor(w, h, () => heroHelpers.startPk(w, h, w.human.id, 'revenge'))).toBe(true);
    h.brain.feud = { since: w.now - 60000, last: w.now };
    think(w, h);
    expect(h.brain.mode).toBe('pk');
    expect(h.brain.warTruce?.[w.human.id]).toBeUndefined();
  });

  it('acabou a poção no meio da briga: larga sem apagar a rixa', () => {
    const { w, h, foe } = duel({}, { potions: 40 });
    h.brain.grudge = { id: foe.id, until: w.now + 60000 };
    expect(asActor(w, h, () => heroHelpers.startPk(w, h, foe.id, 'revenge'))).toBe(true);
    h.character.inventory = h.character.inventory.map(() => null);
    h.character.health = Math.round(h.stats.maxHealth * 0.5);
    think(w, h);
    expect(h.brain.mode).not.toBe('pk');
    expect(h.brain.grudge?.id).toBe(foe.id);
    expect(h.brain.revengePending).toBe(true);
  });

  it('ordem de ataque do jogador continua valendo mesmo sem poção', () => {
    const { sim, w, h, at } = withHuman('boladex', { potions: 0 });
    configureParty(w, w.human.id, { formation: 'free' }); // (formação livre: ele não está "colado" em você)
    sim.setPvp(true);
    const foe = addHero(sim, 'distanciado');
    put(w, foe, at.x + 4, at.y);
    expect(orderHero(w, h, 'attack', foe.id)).toBe(true);
    h.character.health = Math.round(h.stats.maxHealth * 0.7);
    think(w, h);
    expect(h.brain.mode).toBe('pk');
  });

  it('a vítima que chega à cidade e não revida é deixada em paz', () => {
    const { w, h, foe } = duel({}, { potions: 40 });
    expect(asActor(w, h, () => heroHelpers.startPk(w, h, foe.id, 'greed'))).toBe(true);
    const s = street(w);
    put(w, h, s.x, s.y);
    put(w, foe, s.x + 2, s.y);
    w.social.aggressions.clear();
    think(w, h);
    expect(h.brain.mode).not.toBe('pk');
  });

  it('só se considera pronto para a vingança com poções de sobra', () => {
    const { w, h } = duel({}, { potions: 2 });
    expect(heroHelpers.pvpStocked(w, h)).toBe(false);
    h.character.inventory[0] = { itemId: 'potion_health', count: 40 };
    expect(heroHelpers.pvpStocked(w, h)).toBe(true);
  });
});

describe('falido caça para se recuperar', () => {
  function touched(gold: number, health = 1) {
    const sim = makeSim('knight', { seed: 11 });
    const w = sim.world;
    const at = field(w);
    const h = addHero(sim, 'distanciado', { potions: 0, gold });
    put(w, h, at.x, at.y);
    monsterAt(w, at.x + 1, at.y, 'slime', h);
    h.character.health = Math.round(h.stats.maxHealth * health);
    h.brain.mode = 'hunt';
    asActor(w, h, () => heroHelpers.survive(w, h));
    return h.brain;
  }

  it('sem dinheiro, uma criatura fácil não o faz correr para a cidade', () => {
    expect(touched(0).mode).toBe('hunt');
  });

  it('mas com a vida baixa ele corre, e com dinheiro vai repor', () => {
    expect(touched(0, 0.3).mode).toBe('retreat');
    expect(touched(3000).mode).toBe('retreat');
  });
});

describe('ouro das criaturas', () => {
  it('o ouro acompanha a vida dobrada, sem mexer no preço dos troféus', () => {
    const c = D.balance.creatures;
    expect(c.goldRate).toBe(c.hpRate);
    expect(c.baseGold).toBe(4.5);
  });

  it('poção cai com mais frequência; os outros itens não mudam', () => {
    const slime = D.monsters.slime!;
    expect(slime.loot.find((l) => l.itemId === 'potion_health')!.chance).toBeCloseTo(0.08);
    expect(slime.loot.find((l) => l.itemId === 'slime_gel')!.chance).toBe(0.6);
    for (const m of Object.values(D.monsters))
      for (const l of m.loot) if (l.itemId.startsWith('potion_')) expect(l.chance).toBeLessThanOrEqual(0.5);
  });
});

describe('guerra: a rua da cidade não é arena', () => {
  function warDuel(place: (w: World) => { x: number; y: number }) {
    const sim = makeSim('druid', { seed: 8 });
    const w = sim.world;
    const out = field(w);
    const at = place(w);
    sim.teleportPlayer(out.x + 40, out.y);
    const h = addHero(sim, 'boladex', { level: 24, potions: 80 });
    const foe = addHero(sim, 'distanciado', { level: 20, potions: 80 });
    for (const a of [h, foe]) a.character.inventory[1] = { itemId: 'potion_mana', count: 80 };
    h.brain.nextUpgradeTripAt = Infinity; // (o ouro do teste não vira ida à loja)
    sim.setWar('ffa');
    h.brain.nextGroupAt = Infinity; // (nem chama o inimigo para o grupo antes)
    put(w, h, at.x, at.y);
    put(w, foe, at.x + 1, at.y);
    h.brain.mode = 'hunt';
    foe.brain.nextThinkAt = Infinity;
    return { w, h, foe };
  }
  const thinkFor = (w: World, h: HeroEntity, times: number) => {
    for (let i = 0; i < times && h.brain.mode !== 'pk'; i++) {
      h.brain.nextWarThinkAt = 0;
      think(w, h);
    }
  };

  it('no campo ataca o inimigo mais fraco; na rua, deixa passar', () => {
    const open = warDuel(field);
    thinkFor(open.w, open.h, 3);
    expect(open.h.brain.mode).toBe('pk');
    const city = warDuel(street);
    thinkFor(city.w, city.h, 3);
    expect(city.h.brain.mode).not.toBe('pk');
  });

  it('atacado na rua, revida', () => {
    const { w, h, foe } = warDuel(street);
    w.social.aggressions.set(`${foe.id}>${h.id}`, w.now);
    thinkFor(w, h, 1);
    expect(h.brain.mode).toBe('pk');
  });
});
