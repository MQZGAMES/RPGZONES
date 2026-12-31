// Tool: scorecard of the hero AI. Lets the four house heroes live on their own and measures what the owner cares about:
// how long they stay in town, how many potions they leave town with, deaths, XP/h, gold and what they spend it on.
//   node scripts/scorecard.mjs --levels 1,45 --seeds 11,23 --minutes 30 --save name     (runs in parallel, see the script)
// SC_LEVEL=1 is a brand new character; from level 8 on they start with the best normal gear of the level.
// `print` is a fingerprint of the final state: same seed + same behaviour = same value (used to prove a refactor is neutral).
import { partyOf } from '../../src/game/social/social';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { GAME_DATA } from '../../src/data';
import { createCharacter } from '../../src/domain/rules/character';
import { itemScore } from '../../src/domain/rules/itemPower';
import { usablePotionCount } from '../../src/domain/rules/potions';
import { refreshStats } from '../../src/game/progression/progression';
import { asActor } from '../../src/game/simulation/World';
import type { HeroEntity } from '../../src/game/entities/types';
import type { EquipSlot } from '../../src/domain/entities/definitions';
import type { VocationId } from '../../src/domain/value-objects/ids';
import { advance, makeSim } from '../helpers';

function normalGear(voc: VocationId, level: number): Partial<Record<EquipSlot, string>> {
  const out: Partial<Record<EquipSlot, string>> = {};
  const sold = new Set(Object.values(GAME_DATA.shops).flatMap((s) => s.sells.map((o) => o.itemId)));
  for (const d of Object.values(GAME_DATA.items)) {
    if (!d.slot || !sold.has(d.id) || (d.minLevel ?? 1) > level || d.weapon?.training) continue;
    if (d.vocations && !d.vocations.includes(voc)) continue;
    if (d.slot === 'mainHand') {
      const kind = voc === 'knight' ? 'melee' : voc === 'paladin' ? 'distance' : 'wand';
      if (d.weapon?.kind !== kind || (voc === 'paladin') !== !!d.twoHanded) continue;
    }
    if (d.slot === 'offHand' && voc === 'paladin') continue;
    const cur = out[d.slot];
    if (!cur || itemScore(d) > itemScore(GAME_DATA.items[cur]!)) out[d.slot] = d.id;
  }
  return out;
}

{
  const minutes = Number(process.env.SC_MINUTES ?? 60);
  const level = Number(process.env.SC_LEVEL ?? 45);
  const seed = Number(process.env.SC_SEED ?? 11);
  const sim = makeSim('druid', { seed });
  const w = sim.world;
  sim.teleportPlayer(20, 40);
  const limit = Number(process.env.SC_HEROES || 24);
  // SC_SOLO=n: n heroes per vocation, never in a group and all with the same temperament (compares vocations, not people)
  const solo = Number(process.env.SC_SOLO || 0);
  const taken: Record<string, number> = {};
  // SC_ONLY=knight,paladin: the other vocations stay out of the world (they compete for the same creatures)
  const only = (process.env.SC_ONLY || '').split(',').filter(Boolean);
  const defs = solo
    ? Object.values(GAME_DATA.heroes)
        .filter((d) => !only.length || only.includes(d.vocation))
        .filter((d) => (taken[d.vocation] = (taken[d.vocation] ?? 0) + 1) <= solo)
        .map((d) => ({ ...d, temperament: { bravery: 0.6, greed: 0.5, discipline: 0.6, sociability: 0, caution: 0.5 } }))
    : Object.values(GAME_DATA.heroes).slice(0, limit);
  const heroes = defs.map((def) => {
    const c = createCharacter(GAME_DATA, { id: def.slotId, name: def.name, vocation: def.vocation, now: 0, position: w.map.playerStart });
    if (level > 1) {
      c.level = level;
      c.bankGold = Number(process.env.SC_GOLD || 40) * level;
      for (const [slot, id] of Object.entries(normalGear(def.vocation, level)) as [EquipSlot, string][])
        c.equipment[slot] = { itemId: id, count: 1 };
    }
    const h = sim.addHero(def, c) as HeroEntity;
    asActor(w, h, () => refreshStats(w));
    h.character.health = h.stats.maxHealth;
    h.character.mana = h.stats.maxMana;
    return h;
  });
  const price = (id: string) =>
    Math.min(...Object.values(w.data.shops).flatMap((s) => s.sells.filter((o) => o.itemId === id).map((o) => o.price)), Infinity);
  const st = heroes.map((h) => {
    const s = {
      name: h.character.name, vocation: h.character.vocation, start: h.character.level, townMs: 0, modeMs: {} as Record<string, number>,
      why: {} as Record<string, number>, trips: 0, leftPots: [] as number[], leftMana: [] as number[], lives: [] as number[], manas: [] as number[], stayMs: [] as number[], inSince: 0,
      potionGold: 0, xp0: h.character.experience, gold0: h.character.gold + h.character.bankGold, inTown: true, mode: '',
      dryMs: 0, gear: 0, kills: 0, healPots: 0, manaPots: 0, dealt: 0, casts: {} as Record<string, number>, manaPct: 0, ticks: 0, goldIn: 0, goldOut: 0, last: h.character.gold + h.character.bankGold, trace: [] as object[], party: [0, 0, 0, 0], quarry: {} as Record<string, number>,
    };
    h.scope.events.on('itemUsed', (e) => {
      const p = price(e.itemId);
      if (Number.isFinite(p)) s.potionGold += p;
      const use = w.data.items[e.itemId]?.use;
      if (use?.heal) s.healPots++;
      if (use?.mana) s.manaPots++;
    });
    h.scope.events.on('xpGained', () => void s.kills++);
    h.scope.events.on('damage', (e) => void (e.sourceId === h.id && (s.dealt += e.amount)));
    h.scope.events.on('spellCast', (e) => void (e.casterId === h.id && (s.casts[e.spellId] = (s.casts[e.spellId] ?? 0) + 1)));
    return s;
  });
  const gearOf = (h: HeroEntity) => Object.values(h.character.equipment).reduce((a, it) => a + (it ? itemScore(w.data.items[it.itemId]!) : 0), 0);
  heroes.forEach((h, i) => (st[i]!.gear = gearOf(h)));
  // warm-up: the first trip to town of everybody (they all start there) does not count
  const warm = Number(process.env.SC_WARM || 0);
  if (warm) {
    for (let k = 0; k < warm * 120; k++) advance(sim, 500, 50);
    heroes.forEach((h, i) => {
      const s = st[i]!;
      s.xp0 = h.character.experience;
      s.gold0 = h.character.gold + h.character.bankGold;
      s.gear = gearOf(h);
      s.potionGold = 0;
      s.inTown = w.map.city[h.y * w.map.width + h.x] === 1;
      s.inSince = w.now;
      s.mode = h.brain.mode;
    });
  }
  const log = process.env.SC_LOG ? heroes.map(() => [] as string[]) : null;
  const t0 = performance.now();
  let kills = 0;
  sim.events.on('entityDied', (e) => void (e.kind === 'monster' && kills++));
  for (let k = 0; k < minutes * 120; k++) {
    advance(sim, 500, 50);
    w.human.character.health = w.human.stats.maxHealth;
    heroes.forEach((h, i) => {
      const s = st[i]!;
      if (solo) h.brain.nextGroupAt = w.now + 1e9;
      const mode = h.dead ? 'dead' : h.brain.mode;
      s.modeMs[mode] = (s.modeMs[mode] ?? 0) + 500;
      s.party[Math.min(4, partyOf(w, h.id)?.members.length ?? 1) - 1]! += 500;
      if (mode === 'hunt' && h.brain.quarry) s.quarry[h.brain.quarry] = (s.quarry[h.brain.quarry] ?? 0) + 500;
      // money: every rise counts as income and every fall as spending (deposits do not change the sum)
      const purse = h.character.gold + h.character.bankGold;
      if (purse > s.last) s.goldIn += purse - s.last;
      else s.goldOut += s.last - purse;
      s.last = purse;
      if ((k + 1) % (120 * Number(process.env.SC_TRACE || 30)) === 0) {
        const worn = Object.values(h.character.equipment).flatMap((it) => (it ? [w.data.items[it.itemId]!] : []));
        s.trace.push({
          min: (k + 1) / 120, level: h.character.level, purse, goldIn: Math.round(s.goldIn), goldOut: Math.round(s.goldOut), potions: Math.round(s.potionGold),
          gear: Math.round(worn.reduce((a, d) => a + (d.itemLevel ?? d.minLevel ?? 1), 0) / Math.max(1, worn.length)), slots: worn.length,
          rare: worn.filter((d) => d.quality === 'rare').length, epic: worn.filter((d) => d.quality === 'epic').length,
        });
      }
      if (mode === 'hunt') {
        s.ticks++;
        s.manaPct += h.character.mana / Math.max(1, h.stats.maxMana);
      }
      const city = w.map.city[h.y * w.map.width + h.x] === 1;
      if (city) s.townMs += 500;
      const pots = usablePotionCount(w.data, h.character, 'heal');
      if (!city && pots === 0) s.dryMs += 500;
      if (mode === 'town' && s.mode !== 'town') {
        const why = h.brain.townWhy ?? '?';
        s.why[why] = (s.why[why] ?? 0) + 1;
      }
      if (city && !s.inTown) {
        s.trips++;
        s.inSince = w.now;
      } else if (!city && s.inTown && !h.dead) {
        s.leftPots.push(pots);
        s.leftMana.push(usablePotionCount(w.data, h.character, 'mana'));
        s.stayMs.push(w.now - s.inSince);
        const pool = (k: 'heal' | 'mana') => h.character.inventory.reduce((a, it) => a + (it ? (w.data.items[it.itemId]?.use?.[k] ?? 0) * it.count : 0), 0);
        s.lives.push(pool('heal') / h.stats.maxHealth);
        s.manas.push(pool('mana') / Math.max(1, h.stats.maxMana));
      }
      if (log && (mode !== s.mode || city !== s.inTown)) log[i]!.push(`${Math.round((w.now - warm * 60000) / 1000)}s ${mode}${city ? '@city' : ''}${mode === 'town' && s.mode !== 'town' ? ` [${h.brain.townWhy}]` : mode === 'retreat' && s.mode !== 'retreat' ? ` [${h.brain.retreatWhy}, ${Math.round((h.character.health / h.stats.maxHealth) * 100)}% hp, ${pots} pots]` : ''}`);
      s.inTown = city;
      s.mode = mode;
    });
  }
  const cpu = performance.now() - t0;
  const avg = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 10) / 10 : 0);
  const hours = minutes / 60;
  const rows = heroes.map((h, i) => {
    const s = st[i]!;
    const c = h.character;
    return {
      level, seed, name: s.name, vocation: s.vocation, end: c.level,
      xph: Math.round((c.experience - s.xp0) / hours),
      deaths: c.stats.deaths,
      townPct: Math.round((s.townMs / (minutes * 60000)) * 1000) / 10,
      trips: s.trips, stay: avg(s.stayMs.map((x) => x / 1000)), leftPots: avg(s.leftPots), leftMana: avg(s.leftMana), lives: avg(s.lives), manas: avg(s.manas),
      dryPct: Math.round((s.dryMs / (minutes * 60000)) * 1000) / 10,
      potionGoldH: Math.round(s.potionGold / hours),
      goldH: Math.round((c.gold + c.bankGold - s.gold0) / hours),
      killsH: Math.round(s.kills / hours), healPotsH: Math.round(s.healPots / hours), manaPotsH: Math.round(s.manaPots / hours),
      dealtMin: Math.round(s.dealt / minutes), manaPct: Math.round((s.manaPct / Math.max(1, s.ticks)) * 100), casts: s.casts, trace: s.trace,
      gearPct: Math.round((gearOf(h) / Math.max(1, s.gear) - 1) * 100),
      modes: Object.fromEntries(Object.entries(s.modeMs).map(([k, v]) => [k, Math.round((v / (minutes * 60000)) * 100)])),
      party: s.party.map((v) => Math.round((v / (minutes * 60000)) * 100)),
      why: s.why, quarry: Object.entries(s.quarry).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k),
    };
  });
  const print = createHash('sha256')
    .update(JSON.stringify(heroes.map((h) => [h.x, h.y, h.character.experience, h.character.gold, h.character.bankGold, h.character.inventory, h.character.equipment, h.character.stats])))
    .update(String(w.rng.next()))
    .digest('hex')
    .slice(0, 16);
  const out = { level, seed, minutes, print, kills, cpuMs: Math.round(cpu), cpuPerSimMin: Math.round(cpu / minutes), rows };
  if (log) heroes.forEach((h, i) => console.log(`${st[i]!.name} ${st[i]!.vocation} group:${partyOf(w, h.id)?.leaderId ?? '-'}\n  ${log[i]!.join(' | ')}`));
  if (process.env.SC_OUT) writeFileSync(process.env.SC_OUT, JSON.stringify(out));
  if (!process.env.SC_OUT) process.stdout.write(JSON.stringify(out, null, 1));
}
