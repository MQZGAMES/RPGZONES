// Ferramenta: magos e a criação de poções. Mede quanta mana vira poção, quanta poção de mana é bebida para desfazer esse
// gasto e quanto tempo a mana fica cheia fora da PZ (regeneração perdida).
// MAGE_SCENE = hunt (sozinho, caçando) | street (no grupo do humano, parado na rua) | temple (no grupo, parado na PZ)
import { appendFileSync } from 'node:fs';
import { test } from 'vitest';
import { GAME_DATA } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import type { VocationId } from '../../src/domain/value-objects/ids';
import type { HeroEntity } from '../../src/game/entities/types';
import { refreshStats } from '../../src/game/progression/progression';
import { acceptInvite, configureParty, invite } from '../../src/game/social/social';
import { asActor } from '../../src/game/simulation/World';
import { isPz } from '../../src/game/world/GameMap';
import { advance, makeSim } from '../helpers';
import { profile } from './helpers/profile';

/** Mana bebida até este tempo depois de criar conta como "desfazer" a criação (até o total gasto nela). */
const UNDO_MS = 90_000;

test('magos criando poções', { timeout: 600_000 }, () => {
  const scene = process.env.MAGE_SCENE ?? 'hunt';
  const minutes = Number(process.env.MAGE_MINUTES ?? 60);
  const level = Number(process.env.MAGE_LEVEL ?? 30);
  const seeds = (process.env.MAGE_SEEDS ?? '11').split(',').map(Number);
  // compara custos de criação sem mexer nos dados do jogo: 2 = o dobro do custo publicado
  const costFactor = Number(process.env.MAGE_COST ?? 1);
  for (const s of Object.values(GAME_DATA.spells)) if (s.conjure) s.manaCost = Math.round(s.manaCost * costFactor);
  const vocs = (process.env.MAGE_VOC ?? 'sorcerer,druid').split(',') as VocationId[];
  for (const voc of vocs)
    for (const seed of seeds) {
      const sim = makeSim('knight', { seed });
      const w = sim.world;
      const def = Object.values(GAME_DATA.heroes).find((x) => x.vocation === voc)!;
      const c = createCharacter(GAME_DATA, { id: def.slotId, name: def.name, vocation: voc, now: 0, position: w.map.playerStart });
      c.level = level;
      c.equipment = profile(voc, level).c.equipment;
      c.skills.magic.level = Math.round(level / 2);
      c.bankGold = 5000;
      c.inventory[0] = { itemId: 'potion_health_great', count: 25 };
      c.inventory[1] = { itemId: 'potion_mana_great', count: 25 };
      const h = sim.addHero(def, c) as HeroEntity;
      asActor(w, h, () => refreshStats(w));
      h.character.health = h.stats.maxHealth;
      h.character.mana = h.stats.maxMana;
      if (scene !== 'hunt') {
        invite(w, w.human.id, h.id);
        acceptInvite(w, h.id, w.human.id);
        configureParty(w, w.human.id, { formation: 'follow' });
        if (scene === 'street') {
          // um ponto da rua (cidade, fora da PZ) com espaço em volta
          const p = w.map.playerStart;
          let best: { x: number; y: number; d: number } | null = null;
          for (let y = p.y - 30; y <= p.y + 30; y++)
            for (let x = p.x - 30; x <= p.x + 30; x++) {
              let free = true;
              for (let dy = -2; dy <= 2 && free; dy++)
                for (let dx = -2; dx <= 2 && free; dx++)
                  free = !!w.map.city[(y + dy) * w.map.width + x + dx] && !isPz(w.map, x + dx, y + dy) && !w.map.solid[(y + dy) * w.map.width + x + dx];
              const d = Math.abs(x - p.x) + Math.abs(y - p.y);
              if (free && (!best || d < best.d)) best = { x, y, d };
            }
          sim.teleportPlayer(best!.x, best!.y);
        }
      }
      let conjured = 0;
      let made = 0;
      let drunk = 0;
      let undone = 0;
      let drinks = 0;
      let count = 0;
      let kills = 0;
      let full = 0;
      let outside = 0;
      let debt: { at: number; mana: number }[] = [];
      let seen = -Infinity;
      const xp0 = c.experience;
      const gold0 = c.gold + c.bankGold;
      sim.events.on('spellCast', (e) => {
        const sp = GAME_DATA.spells[e.spellId];
        if (e.casterId !== h.id || !sp?.conjure) return;
        const use = GAME_DATA.items[sp.conjure.itemId]!.use!;
        conjured += sp.manaCost;
        made += use.heal ?? use.mana ?? 0;
        count++;
        debt.push({ at: w.now, mana: sp.manaCost });
      });
      sim.events.on('entityDied', (e) => e.kind === 'monster' && kills++);
      for (let s = 0; s < minutes * 60; s++) {
        advance(sim, 1000, 50);
        w.human.character.health = w.human.stats.maxHealth;
        for (const e of h.brain.manaLog) {
          if (e.at <= seen) continue;
          drinks++;
          drunk += e.mana;
          let left = e.mana;
          debt = debt.filter((d) => e.at - d.at <= UNDO_MS);
          for (const d of debt) {
            const x = Math.min(left, d.mana);
            d.mana -= x;
            left -= x;
            undone += x;
          }
        }
        seen = h.brain.manaLog[h.brain.manaLog.length - 1]?.at ?? seen;
        if (!isPz(w.map, h.x, h.y)) {
          outside++;
          if (h.character.mana >= h.stats.maxMana * 0.95) full++;
        }
      }
      const ch = h.character;
      const row = {
        scene, voc, seed, minutes, level: ch.level, maxMana: h.stats.maxMana, conj: count, conjMana: conjured, made,
        drinks, drunk, undone, fullPct: Math.round((full / Math.max(1, outside)) * 100), pzPct: Math.round((1 - outside / (minutes * 60)) * 100),
        xp: ch.experience - xp0, kills, deaths: ch.stats.deaths, gold: ch.gold + ch.bankGold - gold0,
        bag: ch.inventory.filter((x) => x?.itemId.startsWith('potion')).map((x) => `${x!.itemId.slice(7)}:${x!.count}`).join(' '),
      };
      if (process.env.MAGE_OUT) appendFileSync(process.env.MAGE_OUT, JSON.stringify(row) + '\n');
      else process.stderr.write(JSON.stringify(row) + '\n');
    }
});
