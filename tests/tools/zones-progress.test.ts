// Ferramenta (RPGZIM_TOOLS=1): progressão solo por faixa de nível. Cada herói padrão sozinho num mundo novo, com ouro
// no banco para comprar equipamento; mede XP/h, abates, poções, mortes e nível final. Saída JSON em ZP_OUT.
import { test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { GAME_DATA } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import { refreshStats } from '../../src/game/progression/progression';
import { asActor } from '../../src/game/simulation/World';
import { makeSim, advance } from '../helpers';
import type { HeroEntity } from '../../src/game/entities/types';

const potions = (c: { inventory: ({ itemId: string; count: number } | null)[] }) =>
  c.inventory.reduce((s, it) => s + (it && it.itemId.startsWith('potion_') ? it.count : 0), 0);

test('progressão por faixa', { timeout: 7_200_000 }, () => {
  if (!process.env.RPGZIM_TOOLS) return;
  const minutes = Number(process.env.ZP_MINUTES ?? 15);
  const levels = (process.env.ZP_LEVELS ?? '8,25,50,80').split(',').map(Number);
  const seeds = (process.env.ZP_SEEDS ?? '11').split(',').map(Number);
  const rows: unknown[] = [];
  for (const seed of seeds)
    for (const level of levels)
      for (const def of Object.values(GAME_DATA.heroes).filter((d) => !process.env.ZP_HEROES || process.env.ZP_HEROES.split(",").includes(d.slotId))) {
        const sim = makeSim('druid', { seed });
        const w = sim.world;
        const c = createCharacter(GAME_DATA, { id: def.slotId, name: def.name, vocation: def.vocation, now: 0, position: w.map.playerStart });
        c.level = level;
        c.bankGold = 250 * level * level;
        for (const k of ['sword', 'club', 'axe', 'distance', 'shielding'] as const)
          if (c.skills[k]) c.skills[k].level = Math.round(10 + level * 1.1);
        c.skills.magic.level =
          def.vocation === 'sorcerer' || def.vocation === 'druid' ? Math.round(level * 1.1) : Math.round(level / 4);
        const h = sim.addHero(def, c) as HeroEntity;
        asActor(w, h, () => refreshStats(w));
        h.character.health = h.stats.maxHealth;
        const xp0 = h.character.experience;
        let kills = 0;
        let used = 0;
        let last = potions(h.character);
        sim.events.on('entityDied', (e) => {
          if (e.kind === 'monster') kills++;
        });
        let huntMs = 0;
        for (let s = 0; s < minutes * 60; s++) {
          advance(sim, 1000, 50);
          w.human.character.health = w.human.stats.maxHealth;
          const p = potions(h.character);
          if (p < last) used += last - p;
          last = p;
          if (h.brain.mode === 'hunt') huntMs += 1000;
        }
        const st = h.stats as unknown as Record<string, unknown>;
        rows.push({
          seed, level, hero: def.name, voc: def.vocation,
          xpH: Math.round(((h.character.experience - xp0) / minutes) * 60),
          kills, potions: used, deaths: h.character.stats.deaths, final: h.character.level,
          huntPct: Math.round((huntMs / (minutes * 60000)) * 100),
          atk: h.stats.weapon.attack, armor: h.stats.armor, mp: st.magicPower ?? null,
          gold: h.character.gold + h.character.bankGold,
          skill: h.stats.skills[h.stats.weapon.skill as "sword"] ?? null, shield: h.stats.skills.shielding, equip: Object.values(h.character.equipment ?? {}).map((e) => (e as { itemId?: string } | null)?.itemId).filter(Boolean).join(" "),
        });
      }
  writeFileSync(process.env.ZP_OUT ?? 'zp.json', JSON.stringify(rows, null, 1));
});
