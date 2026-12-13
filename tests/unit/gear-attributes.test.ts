import { describe, expect, it } from 'vitest';
import { GAME_DATA as D } from '../../src/data';
import { attributeBudget } from '../../src/data/quality';
import { createCharacter } from '../../src/domain/rules/character';
import { computeStats, ATTRIBUTE_FLOOR, MAX_CRIT } from '../../src/domain/rules/stats';
import { applyCrit, CRIT_MULTIPLIER } from '../../src/domain/rules/damage';
import { QUALITY_DROP, rollLootQuality } from '../../src/domain/rules/loot';
import { itemScore } from '../../src/domain/rules/itemPower';
import { fixedRng } from '../../src/domain/value-objects/rng';
import type { VocationId } from '../../src/domain/value-objects/ids';

const char = (v: VocationId) => createCharacter(D, { id: 'x', name: 'Teste', vocation: v, now: 0, position: { x: 0, y: 0 } });
const equipment = Object.values(D.items).filter((i) => i.slot && !i.stackable && !i.weapon?.training);

describe('RPGZONES: qualidades dos equipamentos', () => {
  it('toda peça Normal tem as versões Rara e Épica, mais fortes e mais caras', () => {
    const normals = equipment.filter((i) => i.quality === 'normal');
    expect(normals.length).toBeGreaterThan(250);
    for (const n of normals) {
      const r = D.items[`${n.id}_rare`]!;
      const e = D.items[`${n.id}_epic`]!;
      expect(r.baseId).toBe(n.id);
      expect(e.quality).toBe('epic');
      expect(r.icon).toBe(n.icon);
      expect(r.value).toBeGreaterThan(n.value);
      expect(e.value).toBeGreaterThan(r.value);
      expect(itemScore(r), n.id).toBeGreaterThan(itemScore(n));
      expect(itemScore(e), n.id).toBeGreaterThan(itemScore(r));
      expect(r.name).toContain('(Raro)');
      expect(e.name).toContain('(Épico)');
    }
  });

  it('os atributos crescem com o nível do item', () => {
    expect(attributeBudget(100)).toBeGreaterThan(attributeBudget(25));
    const a = (id: string) => D.items[id]!.bonuses?.attack ?? 0;
    expect(a('sword_primordial')).toBeGreaterThan(a('sword_obsidian'));
    expect(a('sword_obsidian')).toBeGreaterThan(a('sword_steel'));
    expect(D.items.wand_primordial!.bonuses?.power).toBeGreaterThan(D.items.wand_obsidian!.bonuses?.power ?? 0);
  });

  it('nenhum item dá Magic Level ou skills', () => {
    for (const i of Object.values(D.items)) {
      const b = (i.bonuses ?? {}) as Record<string, unknown>;
      expect(b.magicLevel, i.id).toBeUndefined();
      expect(b.skills, i.id).toBeUndefined();
    }
  });

  it('as lojas vendem só Normal e compram as versões Rara e Épica pelo valor da qualidade', () => {
    for (const s of Object.values(D.shops)) {
      for (const o of s.sells) {
        expect(D.items[o.itemId]?.baseId, o.itemId).toBeUndefined();
        expect(o.itemId.startsWith('training_')).toBe(false);
      }
    }
    const buys = D.shops.equipment!.buys;
    const n = buys.find((o) => o.itemId === 'sword_steel')!;
    const e = buys.find((o) => o.itemId === 'sword_steel_epic')!;
    expect(e.price).toBeGreaterThan(n.price);
  });

  it('nenhuma magia exige Magic Level', () => {
    for (const s of Object.values(D.spells)) expect(s.minMagicLevel, s.id).toBe(0);
  });
});

describe('RPGZONES: atributos derivados dos equipamentos', () => {
  it('Ataque e Bloqueio viram as "skills" usadas no combate; ML treinado não conta', () => {
    const c = char('knight');
    c.skills.sword.level = 80;
    c.skills.magic.level = 50;
    c.equipment.mainHand = { itemId: 'sword_steel_epic', count: 1 };
    c.equipment.offHand = { itemId: 'shield_steel', count: 1 };
    const s = computeStats(D, c);
    expect(s.skills.sword).toBe(ATTRIBUTE_FLOOR + s.attack);
    expect(s.skills.shielding).toBe(ATTRIBUTE_FLOOR + s.block);
    expect(s.attack).toBeGreaterThanOrEqual(D.items.sword_steel_epic!.bonuses!.attack!);
    expect(s.skills.sword).toBeLessThan(80);
    expect(s.magicPower).toBe(D.vocations.knight.magicPower!.base + s.power);
  });

  it('uma peça Épica dá mais atributo que a Normal', () => {
    const c = char('knight');
    c.equipment.mainHand = { itemId: 'sword_steel', count: 1 };
    const n = computeStats(D, c);
    c.equipment.mainHand = { itemId: 'sword_steel_epic', count: 1 };
    const e = computeStats(D, c);
    expect(e.attack).toBeGreaterThan(n.attack);
    expect(e.weapon.attack).toBeGreaterThan(n.weapon.attack);
  });

  it('crítico tem teto e multiplica o dano', () => {
    const c = char('sorcerer');
    const s = computeStats(D, c);
    expect(s.critChance).toBe(0);
    expect(MAX_CRIT).toBeLessThanOrEqual(0.3);
    expect(applyCrit(100, 0.2, fixedRng(0.1))).toBe(100 * CRIT_MULTIPLIER);
    expect(applyCrit(100, 0.2, fixedRng(0.5))).toBe(100);
    expect(applyCrit(100, 0, fixedRng(0))).toBe(100);
  });
});

describe('RPGZONES: qualidade no loot', () => {
  it('troca a peça pela versão Rara/Épica conforme a sorte, sem mexer em materiais', () => {
    const items = [
      { itemId: 'sword_steel', count: 1 },
      { itemId: 'wolf_pelt', count: 2 },
    ];
    expect(rollLootQuality(items, D.items, false, fixedRng(0.01))[0]!.itemId).toBe('sword_steel_epic');
    expect(rollLootQuality(items, D.items, false, fixedRng(0.05))[0]!.itemId).toBe('sword_steel_rare');
    expect(rollLootQuality(items, D.items, false, fixedRng(0.9))[0]!.itemId).toBe('sword_steel');
    expect(rollLootQuality(items, D.items, false, fixedRng(0.01))[1]).toEqual(items[1]);
    expect(QUALITY_DROP.elite.epic).toBeGreaterThan(QUALITY_DROP.normal.epic);
  });
});

describe('RPGZONES: criaturas novas por zona', () => {
  it('cada criatura nova existe, tem sprite e solta equipamento da própria faixa', async () => {
    const { ZONE_SPECIES_IDS, gearForLevel } = await import('../../src/data/monsters.zones');
    const manifest = (await import('../../src/assets/generated/manifest.json')).default as { sheets: Record<string, unknown> };
    expect(ZONE_SPECIES_IDS.length).toBeGreaterThanOrEqual(20);
    for (const id of ZONE_SPECIES_IDS) {
      const m = D.monsters[id]!;
      expect(m, id).toBeDefined();
      expect(manifest.sheets[m.sprite], m.sprite).toBeDefined();
      const gear = m.loot.filter((l) => D.items[l.itemId]?.slot && !D.items[l.itemId]?.stackable);
      expect(gear.length, id).toBeGreaterThan(0);
      for (const g of gear) expect(D.items[g.itemId]!.minLevel ?? 0, `${id} → ${g.itemId}`).toBeLessThanOrEqual(m.level ?? 0);
    }
    expect(gearForLevel(1).length).toBeGreaterThan(0);
    expect(gearForLevel(60).every((i) => (i.minLevel ?? 0) > 52)).toBe(true);
  });
  it('há um chefe de elite por braço do mapa, que solta equipamento com frequência', () => {
    const elites = ['frost_wyrm', 'scorpion_king', 'bog_hydra', 'blood_bear'].map((id) => D.monsters[id]!);
    for (const e of elites) {
      expect(e.elite).toBe(true);
      const total = e.loot.filter((l) => D.items[l.itemId]?.slot && !D.items[l.itemId]?.stackable).reduce((s, l) => s + l.chance, 0);
      expect(total).toBeGreaterThan(0.5);
    }
  });
});
