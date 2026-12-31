// Com quantos cada herói quer caçar: sozinho é o normal, dupla às vezes, trio menos, quarteto raramente.
import { describe, expect, it } from 'vitest';
import { companyWeights, rollCompany, rollSession, type Company } from '../../src/game/ai/heroSession';
import { GAME_DATA } from '../../src/data';

const temperaments = Object.values(GAME_DATA.heroes).map((h) => h.temperament);

describe('companhia preferida do herói', () => {
  it('no conjunto dos heróis: a maioria sozinha, depois dupla, trio e, por último, quarteto', () => {
    const seen: Record<Company, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
    let total = 0;
    for (const t of temperaments)
      for (let i = 0; i < 40; i++)
        for (let j = 0; j < 40; j++) {
          seen[rollSession(t, (i + 0.5) / 40, 0, (j + 0.5) / 40).company]++;
          total++;
        }
    expect(seen[1] / total).toBeGreaterThan(0.55);
    expect(seen[1]).toBeGreaterThan(seen[2]);
    expect(seen[2]).toBeGreaterThan(seen[3]);
    expect(seen[3]).toBeGreaterThan(seen[4]);
    expect(seen[4]).toBeGreaterThan(0); // raro, mas existe
    expect(seen[4] / total).toBeLessThan(0.12);
  });

  it('quem entrou procurando grupo nunca quer ficar só; os pesos cobrem o sorteio inteiro', () => {
    const t = temperaments[0]!;
    for (const roll of [0, 0.3, 0.7, 0.999]) expect(rollCompany(t, 'social', roll)).toBeGreaterThan(1);
    const w = companyWeights(t, 'balanced');
    expect(rollCompany(t, 'balanced', 0)).toBe(1);
    expect(rollCompany(t, 'balanced', 0.9999)).toBe(4);
    expect(w[1]).toBeGreaterThan(w[2] + w[3] + w[4]);
  });

  it('a vontade vale de 30 a 90 minutos', () => {
    const t = temperaments[0]!;
    expect(rollSession(t, 0.5, 1000, 0, 0).until).toBe(1000 + 30 * 60000);
    expect(rollSession(t, 0.5, 1000, 0, 0.9999).until).toBeLessThanOrEqual(1000 + 90 * 60000);
  });
});
