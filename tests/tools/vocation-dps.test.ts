// Ferramenta: dano por segundo de cada vocação por nível (golpe automático + rotação de magias de alvo único e de
// área), com o melhor equipamento Normal do nível (os atributos vêm dele). Mostra quem está fraco e como o dano cresce. Uso: RPGZIM_TOOLS=1 npx vitest run tests/tools/vocation-dps.test.ts
import { test } from 'vitest';
import { GAME_DATA } from '../../src/data';
import { averageWandHit, maxWeaponDamage, spellRange, distanceHitChance } from '../../src/domain/rules/damage';
import type { MonsterDef, SpellDef } from '../../src/domain/entities/definitions';
import type { VocationId } from '../../src/domain/value-objects/ids';
import { profile, wandPowerOf } from './helpers/profile';

const D = GAME_DATA;
const VOCS: VocationId[] = ['knight', 'paladin', 'sorcerer', 'druid'];
const LEVELS = [8, 15, 25, 35, 50, 65, 80, 100];

/** Estimativa fixa (na caça real Knight e Paladin gastam mais: quem decide o equilíbrio é o `scripts/scorecard.mjs --solo`).
 * Mana gasta por segundo: magos usam toda a regeneração mais poções; Paladin gasta pouco; Knight quase nada. */
const manaRate = (voc: VocationId, L: number) =>
  voc === 'sorcerer' || voc === 'druid' ? 4 + 0.12 * L : voc === 'paladin' ? 1.2 + 0.03 * L : 0.6 + 0.01 * L;

/** Criatura típica de caça no nível (a de nível mais próximo de 0,8 × L). */
function refMonster(L: number): MonsterDef {
  return Object.values(D.monsters)
    .filter((m) => !m.elite && m.level !== undefined)
    .sort((a, b) => Math.abs(a.level! - L * 0.8) - Math.abs(b.level! - L * 0.8))[0]!;
}

const avg = (r: [number, number]) => (r[0] + r[1]) / 2;

export function vocationDps(voc: VocationId, L: number) {
  const v = D.vocations[voc];
  const { s: stats } = profile(voc, L);
  const w = stats.weapon;
  const attack = stats.skills.sword; // (o Ataque dos equipamentos vale para todas as armas)
  const mon = refMonster(L);
  const armor = mon.armor * 0.75;
  // resistências neutras (a comparação é da vocação; a escolha do elemento é da caça). RES=1 usa as da criatura
  const res = (el: string) => (process.env.RES ? (mon.resistances?.[el as keyof typeof mon.resistances] ?? 1) : 1);
  const weaponAttack = w.attack;
  // golpe automático
  let basic = 0;
  if (w.kind === 'wand') {
    basic = (averageWandHit(w.damage ?? [4, 8], stats.magicPower, v.damage.magic) * res(w.element)) / (v.attackIntervalMs / 1000);
  } else {
    const mod = w.kind === 'distance' ? v.damage.distance : v.damage.melee;
    const max = maxWeaponDamage({ level: L, skill: attack, weaponAttack, vocationModifier: mod });
    const hit = w.kind === 'distance' ? distanceHitChance(attack) : 1;
    basic = (Math.max(1, max * 0.675 - armor) * hit) / (v.attackIntervalMs / 1000);
  }
  // magias: cada segundo (recarga global de 1 s) lança a mais forte pronta; mana ilimitada (poções)
  const spells = v.spells
    .map((id) => D.spells[id]!)
    .filter((s): s is SpellDef & { formula: NonNullable<SpellDef['formula']> } =>
      s.effect === 'damage' && !!s.formula && !s.attract && s.minLevel <= L,
    );
  const value = (s: (typeof spells)[number], targets: number) => {
    const power = s.formula.kind === 'magic' ? stats.magicPower : attack;
    const mod = s.formula.kind === 'magic' ? v.damage.magic : s.formula.kind === 'distance' ? v.damage.distance : v.damage.melee;
    const raw = avg(spellRange(s.formula, { level: L, power, weaponAttack, wandPower: wandPowerOf(stats) }, mod));
    const dmg = Math.max(0, s.element === 'physical' ? raw - armor : raw) * res(s.element);
    const hits = s.radius ? targets : 1;
    return dmg * hits;
  };
  // orçamento de mana por segundo (regeneração + poções que a vocação costuma gastar)
  const budget = manaRate(voc, L);
  const rotation = (targets: number) => {
    const ready: Record<string, number> = {};
    let total = 0;
    let mana = 0;
    let pool = 0;
    for (let t = 0; t < 120; t++) {
      pool += budget;
      const pick = spells
        .filter((s) => (ready[s.id] ?? 0) <= t && s.manaCost <= pool)
        .sort((a, b) => value(b, targets) / Math.max(1, b.manaCost) - value(a, targets) / Math.max(1, a.manaCost) || value(b, targets) - value(a, targets))[0];
      if (!pick) continue;
      pool -= pick.manaCost;
      total += value(pick, targets);
      mana += pick.manaCost;
      ready[pick.id] = t + pick.cooldownMs / 1000;
    }
    return { dps: total / 120, mana: mana / 120 };
  };
  const single = rotation(1);
  const aoe = rotation(4);
  return { attack, power: stats.magicPower, weapon: w.itemId ?? '-', mon: mon.id, basic, single, aoe };
}

test('dano por vocação', () => {
  if (!process.env.RPGZIM_TOOLS) return;
  const out: string[] = [];
  for (const L of LEVELS) {
    out.push(`\n== nível ${L} contra ${refMonster(L).id} (armadura ${refMonster(L).armor})`);
    const rows = VOCS.map((voc) => ({ voc, r: vocationDps(voc, L) }));
    const best = Math.max(...rows.map((x) => x.r.basic + x.r.single.dps));
    for (const { voc, r } of rows) {
      const tot = r.basic + r.single.dps;
      out.push(
        `${voc.padEnd(9)} ataque ${String(r.attack).padStart(3)} poder ${String(r.power).padStart(3)} ${r.weapon.padEnd(22)} golpe ${r.basic.toFixed(1).padStart(6)} magia ${r.single.dps.toFixed(1).padStart(6)} (${r.single.mana.toFixed(1)} mana/s) = ${tot.toFixed(1).padStart(6)} (${Math.round((tot / best) * 100)}%) | área x4 ${(r.basic + r.aoe.dps).toFixed(1).padStart(6)}`,
      );
    }
  }
  process.stderr.write(out.join('\n') + '\n');
});
