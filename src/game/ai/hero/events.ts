// What a hero feels and remembers when something happens.
import type { HeroEntity } from '../../entities/types';
import type { World } from '../../simulation/World';
import { actorById, attackedRecently, atWar, isSparring, partyOf, PK_ARM_MS, sameParty } from '../../social/social';
import { rememberKill } from '../heroSession';
import { markDanger } from './danger';
import { reactNearby } from './social';
import { changeAffinity, heroSay } from './voice';

export function heroOnEvent(
  w: World,
  h: HeroEntity,
  type: 'levelUp' | 'skillUp' | 'damage' | 'kill' | 'xp' | 'killedBy',
  payload: {
    level?: number;
    skill?: string;
    sourceName?: string;
    sourceId?: string;
    amount?: number;
    byPlayer?: boolean;
  },
): void {
  const b = h.brain;
  if (type === 'xp') {
    b.huntXp += payload.amount ?? 0;
    return;
  }
  if (type === 'killedBy') {
    reactNearby(w, h, 'rip', { player: h.character.name });
    if (payload.byPlayer && payload.sourceId) {
      // morto por um jogador: vira rival e quer revanche (planejada: só vai quando estiver mais forte ou em grupo)
      changeAffinity(h, payload.sourceId, -0.6);
      b.grudge = { id: payload.sourceId, until: w.now + 30 * 60000 };
      // a conta fica guardada mesmo depois de sair do jogo: na próxima sessão ele ainda lembra quem o matou
      rememberKill(w, h.id, payload.sourceId, w.now);
      markDanger(w, h, payload.sourceId, 30 * 60000);
      // o líder (herói) do grupo também guarda a rixa: a revanche do grupo é decisão dele
      const lead = partyOf(w, h.id)?.leaderId;
      const leadHero = lead && lead !== h.id ? w.heroes.get(lead) : undefined;
      if (leadHero && !sameParty(w, leadHero.id, payload.sourceId))
        leadHero.brain.grudge = { id: payload.sourceId, until: w.now + 30 * 60000 };
      b.lastHitBy = payload.sourceName ?? b.lastHitBy;
      b.pkLostTo = payload.sourceName ?? null;
    }
    return;
  }
  if (type === 'damage' && payload.sourceId && actorById(w, payload.sourceId)) {
    // apanhou de um jogador: a relação piora (e ele reage em thinkPvp) e ele passa a desconfiar dele
    changeAffinity(h, payload.sourceId, -0.08);
    if (!isSparring(w, h.id, payload.sourceId) && !sameParty(w, h.id, payload.sourceId)) {
      markDanger(w, h, payload.sourceId, 15 * 60000);
      // tentou matá-lo (atacou primeiro, fora da guerra): vira a rixa da vez — a vingança é uma só
      const struckFirst = !attackedRecently(w, h.id, payload.sourceId, PK_ARM_MS);
      if (struckFirst && !atWar(w) && (!b.grudge || b.grudge.until < w.now))
        b.grudge = { id: payload.sourceId, until: w.now + 30 * 60000 };
    }
  }
  if (type === 'levelUp') {
    b.mood = Math.min(1, b.mood + 0.5);
    // comemora os níveis redondos sempre; os outros, às vezes (no começo eles vêm rápido)
    const lv = payload.level ?? h.character.level;
    if (lv % 5 === 0 || w.rng.chance(0.35)) heroSay(w, h, 'levelUp', { level: lv }, 0);
    if (lv % 5 === 0 || lv >= 15) reactNearby(w, h, 'congrats', { player: h.character.name, level: lv });
  } else if (type === 'skillUp' && w.rng.chance(0.4)) heroSay(w, h, 'skillUp', { skill: payload.skill ?? '' }, 6 * 60000);
  else if (type === 'damage' && payload.sourceName) {
    b.lastHitBy = payload.sourceName;
    if ((payload.amount ?? 0) > 0) b.lastHurtAt = w.now;
  } else if (type === 'kill') {
    b.mood = Math.min(1, b.mood + 0.03);
    b.bold = Math.min(1, b.bold + 0.015); // venceu: ganha confiança
    if (w.rng.chance(0.08)) heroSay(w, h, 'kill', {}, 4 * 60000);
  }
}
