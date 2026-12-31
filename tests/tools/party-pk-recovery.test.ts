// Ferramenta: heróis soltos com o PK ligado e pouco dinheiro. Mede o que os jogadores sentem: brigas começadas sem poção,
// mortes por gente (e na cidade), saídas do grupo e idas à vila sem aviso, ouro e XP por hora de herói.
//   RPGZIM_TOOLS=1 PPR_MINUTES=60 PPR_LEVELS=20,45 PPR_SEEDS=11,23,37 npx vitest run tests/tools/party-pk-recovery.test.ts
//   PPR_FEUD=2 a cada 2 min cada um é atacado por quem estiver perto (força as brigas) · PPR_POTIONS=0 começa sem poção
//   PPR_WAR=ffa liga o modo guerra · PPR_EXTRA=6 personagens a mais · PPR_GOLD=600 no banco
import { test } from 'vitest';
import { GAME_DATA } from '../../src/data';
import { customHeroDef } from '../../src/data/heroes';
import { createCharacter } from '../../src/domain/rules/character';
import { usablePotionCount } from '../../src/domain/rules/potions';
import { createRng } from '../../src/domain/value-objects/rng';
import { refreshStats } from '../../src/game/progression/progression';
import { GameSimulation } from '../../src/game/simulation/GameSimulation';
import { asActor } from '../../src/game/simulation/World';
import { partyOf, sameParty } from '../../src/game/social/social';
import { isPz } from '../../src/game/world/GameMap';
import { heroHelpers } from '../../src/game/ai/heroBrain';
import { chebyshev } from '../../src/domain/value-objects/position';
import type { HeroEntity } from '../../src/game/entities/types';
import { advance, makeCharacter, worldMap } from '../helpers';

interface Watch {
  mode: string;
  inParty: boolean;
  gold: number;
  pots: number;
}

test('grupo, PK e recuperação', { timeout: 3_600_000 }, () => {
  if (!process.env.RPGZIM_TOOLS) return;
  const minutes = Number(process.env.PPR_MINUTES ?? 60);
  const levels = (process.env.PPR_LEVELS ?? '20,45').split(',').map(Number);
  const seeds = (process.env.PPR_SEEDS ?? '11,23,37').split(',').map(Number);
  const extraN = Number(process.env.PPR_EXTRA ?? 6);
  const bank = Number(process.env.PPR_GOLD ?? 600);
  const feud = Number(process.env.PPR_FEUD ?? 0);
  const vocs = ['knight', 'sorcerer', 'druid', 'paladin'] as const;
  const rows: string[] = [];
  const sum: Record<string, number> = {};
  for (const level of levels)
    for (const seed of seeds) {
      const n: Record<string, number> = {
        provocacoes: 0, brigas: 0, brigas0: 0, brigas2: 0, brigasCidade: 0, mortesPk: 0, mortesPk0: 0, mortesPkCidade: 0, mortesCriatura: 0,
        saidas: 0, saidasMudas: 0, vilas: 0, vilasMudas: 0, ouro: 0, xp: 0, abates: 0, grupoS: 0, horas: 0,
      };
      const sim = new GameSimulation({ data: GAME_DATA, map: worldMap(), character: makeCharacter('druid'), rng: createRng(seed) });
      const w = sim.world;
      sim.teleportPlayer(20, 40);
      const defs = [
        ...Object.values(GAME_DATA.heroes),
        ...Array.from({ length: extraN }, (_, i) => customHeroDef({ id: `bot_${i}`, name: `Bot${i}`, vocation: vocs[i % 4]! })),
      ];
      const heroes = defs.map((def, i) => {
        const c = createCharacter(GAME_DATA, { id: def.slotId, name: def.name, vocation: def.vocation, now: 0, position: w.map.playerStart });
        c.level = level + ((i * 7) % 7) - 3;
        c.bankGold = bank;
        if (process.env.PPR_POTIONS === '0') c.inventory = c.inventory.map((st) => (st?.itemId.startsWith('potion_') ? null : st));
        const h = sim.addHero(def, c) as HeroEntity;
        asActor(w, h, () => refreshStats(w));
        h.character.health = h.stats.maxHealth;
        h.character.mana = h.stats.maxMana;
        return h;
      });
      sim.setWorldPvp('pvp');
      w.social.pvp = true;
      if (process.env.PPR_WAR) sim.setWar(process.env.PPR_WAR as 'ffa' | 'guilds');
      const inCity = (h: HeroEntity) => w.map.city[h.y * w.map.width + h.x] === 1;
      const spoke = new Map<string, number>();
      const pending: { id: string; at: number; key: 'saidasMudas' | 'vilasMudas' }[] = [];
      w.events.on('speech', (e) => void spoke.set(e.entityId, w.now));
      const watch = new Map<string, Watch>();
      for (const h of heroes) {
        watch.set(h.id, { mode: '', inParty: false, gold: h.character.gold, pots: 0 });
        h.scope.events.on('playerDied', (e) => {
          if (!e.byPlayer) return void n.mortesCriatura!++;
          n.mortesPk!++;
          if (watch.get(h.id)!.pots === 0) n.mortesPk0!++;
          if (inCity(h)) n.mortesPkCidade!++;
        });
      }
      w.events.on('entityDied', (e) => void (e.kind === 'monster' && n.abates!++));
      const xp0 = heroes.reduce((s, h) => s + h.character.experience, 0);
      for (let s = 0; s < minutes * 60 * 2; s++) {
        if (feud && s % (feud * 120) === 0)
          for (const h of heroes) {
            const foe = heroes
              .filter((a) => a !== h && !a.dead && !h.dead && !sameParty(w, a.id, h.id) && chebyshev(a, h) <= 14 && !isPz(w.map, a.x, a.y))
              .sort((a, c) => chebyshev(a, h) - chebyshev(c, h))[0];
            if (foe && !isPz(w.map, h.x, h.y)) {
              n.provocacoes!++;
              asActor(w, foe, () => heroHelpers.startPk(w, foe, h.id, 'greed'));
              w.social.aggressions.set(`${foe.id}>${h.id}`, w.now);
            }
          }
        advance(sim, 500, 50);
        w.human.character.health = w.human.stats.maxHealth;
        for (const h of heroes) {
          const o = watch.get(h.id)!;
          const mode = h.dead ? 'dead' : h.brain.mode === 'retreat' && h.brain.dryRun ? 'town' : h.brain.mode;
          const inParty = !!partyOf(w, h.id);
          const pots = usablePotionCount(w.data, h.character, 'heal');
          if (mode === 'pk' && o.mode !== 'pk') {
            n.brigas!++;
            if (pots === 0) n.brigas0!++;
            if (pots <= 2) n.brigas2!++;
            if (inCity(h)) n.brigasCidade!++;
          }
          if (mode === 'town' && o.mode !== 'town' && o.mode !== 'dead' && o.inParty && !inCity(h) && !isPz(w.map, h.x, h.y)) {
            n.vilas!++;
            pending.push({ id: h.id, at: w.now, key: 'vilasMudas' });
          }
          // (só quem saiu por conta própria: o que ficou sozinho no grupo desfeito não conta)
          if (o.inParty && !inParty && h.brain.groupUntil === 0) {
            n.saidas!++;
            pending.push({ id: h.id, at: w.now, key: 'saidasMudas' });
          }
          if (inParty) n.grupoS! += 0.5;
          const gain = h.character.gold - o.gold;
          if (gain > 0 && !inCity(h) && !h.dead) n.ouro! += gain;
          watch.set(h.id, { mode, inParty, gold: h.character.gold, pots });
        }
        // aviso vale se ele falou até 3 s antes ou depois
        for (let i = pending.length - 1; i >= 0; i--) {
          const p = pending[i]!;
          if (w.now - p.at < 3000) continue;
          if ((spoke.get(p.id) ?? -Infinity) < p.at - 3500) n[p.key]!++;
          pending.splice(i, 1);
        }
      }
      n.horas = (heroes.length * minutes) / 60;
      n.xp = heroes.reduce((s, h) => s + h.character.experience, 0) - xp0;
      for (const [k, v] of Object.entries(n)) sum[`${level}:${k}`] = (sum[`${level}:${k}`] ?? 0) + v;
      rows.push(`nv${level} s${seed} ` + Object.entries(n).map(([k, v]) => `${k}=${Math.round(v)}`).join(' '));
    }
  for (const level of levels) {
    const g = (k: string) => sum[`${level}:${k}`] ?? 0;
    const per = (k: string) => (g(k) / g('horas')).toFixed(g(k) / g('horas') > 50 ? 0 : 2);
    rows.push(
      `TOTAL nv${level} (${g('horas')} h de herói): ouro/h ${per('ouro')} · XP/h ${per('xp')} · abates/h ${per('abates')} · brigas ${g('brigas')} (0 poção ${g('brigas0')}, ≤2 ${g('brigas2')}, na cidade ${g('brigasCidade')}) · ` +
        `mortes PK ${g('mortesPk')} (0 poção ${g('mortesPk0')}, na cidade ${g('mortesPkCidade')}) · mortes criatura ${g('mortesCriatura')} · saídas ${g('saidas')} (mudas ${g('saidasMudas')}) · idas à vila em grupo ${g('vilas')} (mudas ${g('vilasMudas')}) · tempo em grupo ${Math.round((g('grupoS') / 3600 / g('horas')) * 100)}%`,
    );
  }
  process.stderr.write(`\n${rows.join('\n')}\n`);
});
