// Criação dos heróis e do "contexto" deles: cada herói tem o próprio estado de janelas e um barramento
// de eventos. Do barramento dele, só o que o mundo deve ver/ouvir segue para o barramento principal
// (golpes, dano, magias, mortes, loot, falas); mensagens e avisos da interface ficam com o herói.
import { allParties, loadPk, savePk } from '../social/social';
import type { CharacterState } from '../../domain/entities/character';
import type { HeroDef } from '../../domain/entities/definitions';
import { EventBus } from '../../domain/events/EventBus';
import type { GameEventMap } from '../../domain/events/gameEvents';
import { computeStats } from '../../domain/rules/stats';
import { newShieldTraining } from '../../domain/rules/shielding';
import { SKILL_LABEL } from '../../domain/entities/definitions';
import type { HeroEntity, PlayerEntity } from '../entities/types';
import type { UiState, World } from '../simulation/World';
import { asActor } from '../simulation/World';
import { canEnter, placeOccupant } from '../movement/movement';
import { freeCellNear } from '../movement/walk';
import { heroOnEvent, newHeroBrain, type HeroBrainState } from './heroBrain';
import { restoreMainWeapon } from './hero/gear';

/** Intervalo entre os primeiros pensamentos de quem entra junto (não divide 300 ms: as fases ficam espalhadas). */
const FIRST_THOUGHT_MS = 110;
/** Vez do último que entrou. (Não serve olhar o próximo pensamento dos outros: quem está ausente pode só voltar a pensar daqui a minutos.) */
const entryQueue = new WeakMap<World, number>();

export const heroEntityId = (heroId: string) => `hero:${heroId}`;

const FORWARD = ['damage', 'heal', 'attack', 'missed', 'spellCast', 'entityDied', 'lootDropped', 'lootChanged', 'buffApplied', 'speech'] as const;

function heroBus(w: World, h: HeroEntity, main: EventBus<GameEventMap>): EventBus<GameEventMap> {
  const bus = new EventBus<GameEventMap>();
  for (const type of FORWARD) bus.on(type, (e) => main.emit(type, e as never));
  bus.on('xpGained', (e) => {
    main.emit('actorFx', { entityId: h.id, text: `+${e.amount} XP`, tone: 'xp' });
    heroOnEvent(w, h, 'xp', { amount: e.amount });
  });
  bus.on('playerDied', (e) => heroOnEvent(w, h, 'killedBy', { sourceId: e.killerId, sourceName: e.killerName, byPlayer: e.byPlayer }));
  bus.on('levelUp', (e) => {
    main.emit('actorFx', { entityId: h.id, text: `NIVEL ${e.level}!`, tone: 'level' });
    asActor(w, h, () => heroOnEvent(w, h, 'levelUp', { level: e.level }));
  });
  bus.on('skillUp', (e) => {
    main.emit('actorFx', { entityId: h.id, text: 'SKILL UP!', tone: 'skill' });
    asActor(w, h, () => heroOnEvent(w, h, 'skillUp', { skill: SKILL_LABEL[e.skill] }));
  });
  bus.on('damage', (e) => {
    if (e.targetId === h.id && e.sourceId) heroOnEvent(w, h, 'damage', { sourceId: e.sourceId, amount: e.amount + (e.manaLoss ?? 0), sourceName: w.monsters.get(e.sourceId)?.def.name ?? w.heroes.get(e.sourceId)?.character.name ?? (e.sourceId === w.human.id ? w.human.character.name : undefined) });
  });
  bus.on('entityDied', (e) => e.kind === 'monster' && heroOnEvent(w, h, 'kill', {}));
  bus.on('playerRespawned', () => main.emit('actorRespawned', { entityId: h.id }));
  bus.on('saveRequested', (e) => main.emit('heroSaveRequested', { heroId: h.hero.id, reason: e.reason }));
  return bus;
}

/** Cria o herói no mundo (posição salva se livre; senão perto do templo). */
export function addHero(w: World, hero: HeroDef, character: CharacterState, restorePosition = true): HeroEntity {
  const ui: UiState = { dialog: null, shop: null, depot: null, market: null, lootId: null, regionId: null, buildingId: null, pending: null };
  const h = {
    id: heroEntityId(hero.id),
    kind: 'player',
    x: w.map.playerStart.x,
    y: w.map.playerStart.y,
    facing: character.facing ?? 'down',
    move: null,
    moveEnd: 0,
    stuckSince: 0,
    stuckWith: null,
    stuckAt: 0,
    slowUntil: 0,
    slowFactor: 1,
    character,
    stats: computeStats(w.data, character),
    buffs: [],
    cooldowns: {},
    targetId: null,
    nextAttackAt: 0,
    heldDir: null,
    path: null,
    pathGoal: null,
    chaseRecalcAt: 0,
    chasePath: null,
    chasePaused: false,
    lastMoveCommandAt: -Infinity,
    following: false,
    nextRegenAt: 0,
    food: null,
    dead: false,
    invulnerableUntil: 0,
    lastWarningAt: {},
    lastAttackAt: -Infinity,
    shieldTraining: newShieldTraining(),
    queuedSpell: null,
    scope: { ui, events: new EventBus<GameEventMap>() },
    hero,
    brain: newHeroBrain(),
  } satisfies HeroEntity as HeroEntity;
  h.scope.events = heroBus(w, h, w.human.scope.events);
  // quem entra espera a vez: o primeiro pensamento (escolher a caça, traçar a rota) é o mais caro, e os 24 juntos
  // travavam o primeiro segundo do mundo. Um a cada FIRST_THOUGHT_MS; depois a fase de cada um se mantém sozinha
  const turn = Math.max(w.now, entryQueue.get(w) ?? 0) + FIRST_THOUGHT_MS;
  entryQueue.set(w, turn);
  h.brain.nextThinkAt = turn;
  // cada herói nasce num ponto próprio do templo (nunca na frente de quem acabou de entrar no jogo)
  const seed = [...hero.id].reduce((a, ch) => a + ch.charCodeAt(0), 0);
  const pos = character.position;
  const atStart = !!pos && pos.x === w.map.playerStart.x && pos.y === w.map.playerStart.y; // herói novo: ainda não saiu do templo
  const spot = restorePosition && pos && !atStart && canEnter(w, pos.x, pos.y, false, h.id) ? pos : freeCellNear(w, w.map.playerStart.x + (seed % 7) - 3, w.map.playerStart.y + 4 + (seed % 3), h.id, 6);
  h.x = spot.x;
  h.y = spot.y;
  if (character.health <= 0) {
    character.health = h.stats.maxHealth;
    character.mana = h.stats.maxMana;
  }
  placeOccupant(w, h);
  w.heroes.set(h.id, h);
  loadPk(w, h);
  return h;
}

/** Estado salvável do herói (posição e orientação atualizadas). */
export function heroSnapshot(w: World, h: HeroEntity): CharacterState {
  const c = h.character;
  savePk(w, h);
  c.position = { x: h.x, y: h.y };
  c.facing = h.facing;
  c.updatedAt = Date.now();
  return structuredClone(c);
}

/** O que cada personagem lembrava quando a pessoa assumiu o controle (volta quando a IA o assume de novo). */
const memories = new WeakMap<PlayerEntity, HeroBrainState>();

/** Larga tudo o que estava em andamento: janelas, caminho, alvo entre personagens, magia na fila. */
function dropActivity(w: World, a: PlayerEntity): void {
  Object.assign(a.scope.ui, {
    dialog: null,
    shop: null,
    depot: null,
    market: null,
    forge: null,
    trade: null,
    lootId: null,
    pending: null,
    selectedActor: null,
  });
  a.heldDir = null;
  a.path = null;
  a.pathGoal = null;
  a.chasePath = null;
  a.chasePaused = false;
  a.following = false;
  a.queuedSpell = null;
  // a luta com a criatura continua; briga entre personagens não passa de um para o outro sem querer
  if (a.targetId && !w.monsters.has(a.targetId)) a.targetId = null;
}

/** Cérebro de quem a pessoa largou: começa a decidir agora, com a memória que tinha se já jogou com a IA. */
function brainFor(w: World, a: PlayerEntity): HeroBrainState {
  const b = newHeroBrain();
  const old = memories.get(a);
  if (old) {
    const { affinity, avoid, areaStats, dangerous, grudge, lastSpeech, bold } = old;
    Object.assign(b, { affinity, avoid, areaStats, dangerous, grudge, lastSpeech, bold });
  }
  b.nextThinkAt = w.now;
  b.lastPos = { x: a.x, y: a.y, at: w.now };
  return b;
}

/**
 * A pessoa passa a controlar o herói `h`; quem ela controlava segue no mundo com a IA, de onde estava. Só os papéis
 * trocam: cada entidade mantém o id, então grupo, caveiras, criaturas que perseguem e loot continuam valendo.
 * Chamar fora do turno de um herói.
 */
export function swapControl(w: World, h: HeroEntity, previousDef: HeroDef): void {
  const old = w.human;
  const main = old.scope.events;
  asActor(w, h, () => restoreMainWeapon(w, h)); // estava treinando com a arma de treino: devolve a de verdade
  dropActivity(w, old);
  dropActivity(w, h);

  memories.set(h, h.brain);
  const next = h as PlayerEntity & Partial<Pick<HeroEntity, 'hero' | 'brain'>>;
  // (ter `brain` é o que diz "é da IA" para o resto do jogo)
  delete next.hero;
  delete next.brain;
  next.scope.events = main;

  const former = Object.assign(old, { hero: previousDef, brain: brainFor(w, old) }) as HeroEntity;
  former.scope.events = heroBus(w, former, main);

  w.heroes.delete(next.id);
  w.heroes.set(former.id, former);
  w.human = next;
  w.player = next;
  w.ui = next.scope.ui;
  w.events = main;

  const parties = allParties(w);
  w.social.party = parties.find((p) => p.members.includes(next.id)) ?? null;
  w.social.heroParties = parties.filter((p) => p !== w.social.party);
  // o tipo de mundo é um só e fica salvo em quem a pessoa controla
  for (const flag of ['pvp', 'pvpEnforced', 'war', 'warGuilds'])
    next.character.flags[flag] = former.character.flags[flag] === true;
}
