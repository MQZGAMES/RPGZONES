// What a hero says and how others read them (activity line, status, profile, affinity).
import type { HeroLineKey } from '../../../domain/entities/definitions';
import type { HeroEntity } from '../../entities/types';
import type { World } from '../../simulation/World';
import { atWar, isPzLocked, partyOf } from '../../social/social';
import { humanProfile, type HumanProfile, styleLine } from '../heroHuman';
import { potionsOf } from './supplies';

/** Texto curto do que o herói está fazendo (menu do personagem e fala de status). */
export function heroActivity(w: World, h: HeroEntity): string {
  const b = h.brain;
  if (h.dead) return 'morto (renascendo)';
  if (b.human.afkUntil > w.now) return 'ausente (AFK)';
  if (b.human.leaving) return 'saindo do jogo';
  switch (b.mode) {
    case 'hunt':
      return `caçando ${w.data.monsters[b.quarry ?? '']?.name ?? 'monstros'}`;
    case 'town':
      return 'resolvendo coisas na vila';
    case 'train':
      return 'treinando skills';
    case 'social':
      return 'passeando pela vila';
    case 'retreat':
      return 'recuando para se curar';
    case 'recover':
      return 'buscando seus itens perdidos';
    case 'follow':
      return 'acompanhando o grupo';
    case 'pk':
      return b.pkTargetId === w.human.id ? 'caçando VOCÊ' : 'em combate com um jogador';
    case 'raid':
      return b.raidTargetId === w.human.id ? 'caçando VOCÊ' : 'indo atrás de inimigos da guerra';
    case 'decide':
      return isPzLocked(w, h.id) && atWar(w) ? 'esperando o PZ lock passar' : 'pensando no que fazer';
    default:
      return 'pensando no que fazer';
  }
}

export const affinityOf = (h: HeroEntity, id: string) => h.brain.affinity[id] ?? 0.15;

export function changeAffinity(h: HeroEntity, id: string, delta: number): void {
  h.brain.affinity[id] = Math.max(-1, Math.min(1, affinityOf(h, id) + delta));
}

/** Nível a partir do qual cada monstro vale a caça (dos dados; chefes ficam de fora). */
export const huntLevels = (w: World): Record<string, number> =>
  Object.fromEntries(
    Object.values(w.data.monsters)
      .filter((m) => !m.elite && m.level !== undefined)
      .map((m) => [m.id, m.level!]),
  );

export function heroSay(
  w: World,
  h: HeroEntity,
  key: HeroLineKey,
  vars: Record<string, string | number> = {},
  cooldownMs = 15000,
): boolean {
  const last = h.brain.lastSpeech[key] ?? -Infinity;
  if (w.now - last < cooldownMs || w.now - h.brain.lastSpokeAt < 2500) return false;
  const lines = h.hero.lines[key];
  if (!lines?.length) return false;
  let text = lines[w.rng.int(0, lines.length - 1)]!;
  for (const [k, v] of Object.entries(vars)) text = text.split(`{${k}}`).join(String(v));
  // cada um escreve do seu jeito (gírias, sem acento, exclamações...), e nunca do mesmo jeito duas vezes
  text = styleLine(text, profileOf(h).style, () => w.rng.next(), LIGHT_LINES.has(key));
  h.brain.lastSpeech[key] = w.now;
  h.brain.lastSpokeAt = w.now;
  w.events.emit('speech', { entityId: h.id, name: h.character.name, text, position: { x: h.x, y: h.y }, key });
  return true;
}

/** Falas de brincadeira (ganham um "kkk"/"haha" de quem escreve assim). */
const LIGHT_LINES = new Set<HeroLineKey>(['kill', 'death', 'rareLoot', 'pkWin', 'levelUp', 'replyHero']);

/** Perfil humano do herói (fixo; calculado uma vez). */
const profiles = new WeakMap<HeroEntity['hero'], HumanProfile>();

export function profileOf(h: HeroEntity): HumanProfile {
  let p = profiles.get(h.hero);
  if (!p) profiles.set(h.hero, (p = humanProfile(h.hero)));
  return p;
}

/** Resposta quando o jogador toca no herói. */
export function heroStatusLine(w: World, h: HeroEntity): void {
  const c = h.character;
  heroSay(
    w,
    h,
    'status',
    { level: c.level, area: heroActivity(w, h), gold: c.gold, potions: potionsOf(w, h) },
    0,
  );
}

export function partyMembers(w: World, h: HeroEntity): string[] {
  return partyOf(w, h.id)?.members ?? [];
}
