import { describe, expect, it } from 'vitest';
import { ARC_BOX, ARC_RADIUS, ARC_SPOTS } from '../../src/ui/hud/arcGeometry';
import { HOTBAR_SIZE } from '../../src/domain/rules/hotbar';

describe('atalhos em arco', () => {
  it('um lugar por atalho, todos com pelo menos 44 px (mínimo confortável para o dedo)', () => {
    expect(ARC_SPOTS.length).toBe(HOTBAR_SIZE);
    for (const s of ARC_SPOTS) expect(s.size).toBeGreaterThanOrEqual(44);
  });
  it('nenhum botão encosta no outro', () => {
    ARC_SPOTS.forEach((a, i) =>
      ARC_SPOTS.slice(i + 1).forEach((b, k) => {
        const gap = Math.hypot(a.right - b.right, a.bottom - b.bottom) - (a.size + b.size) / 2;
        expect(gap, `${i + 1} e ${i + k + 2}`).toBeGreaterThanOrEqual(3);
      }),
    );
  });
  it('cabe no bloco e o disco que segura o toque cobre o centro de todos', () => {
    for (const s of ARC_SPOTS) {
      expect(s.right - s.size / 2).toBeGreaterThanOrEqual(0);
      expect(s.bottom - s.size / 2).toBeGreaterThanOrEqual(0);
      expect(Math.max(s.right, s.bottom) + s.size / 2).toBeLessThanOrEqual(ARC_BOX);
      const c = ARC_BOX - ARC_RADIUS;
      expect(Math.hypot(Math.max(0, s.right - c), Math.max(0, s.bottom - c))).toBeLessThan(ARC_RADIUS);
    }
  });
});
