// Medidas da grade de atalhos no toque (3×3), nos três tamanhos que o jogador pode escolher.
import type { GridSize } from '../../integration/game-ui-bridge/prefs';

export interface GridSpec {
  /** Lado de cada atalho, em px. */
  slot: number;
  gap: number;
  /** Largura do botão dos favoritos, na linha de cima (o resto da linha é a seleção de jogador). */
  set: number;
  /** Altura da linha de cima. */
  header: number;
}

export const GRID_SPECS: Record<GridSize, GridSpec> = {
  large: { slot: 46, gap: 5, set: 34, header: 30 },
  medium: { slot: 40, gap: 4, set: 32, header: 28 },
  small: { slot: 34, gap: 4, set: 28, header: 26 },
};

/** Folga em volta da grade: também segura o toque (o dedo na beirada não manda andar). */
export const GRID_PAD = 4;

/** Largura da grade inteira (o registro de mensagens e a linha de cima se medem por ela). */
export function gridWidth(size: GridSize): number {
  const { slot, gap } = GRID_SPECS[size];
  return slot * 3 + gap * 2 + GRID_PAD * 2;
}

/** Moldura e desenho de um atalho acompanham o tamanho do botão. */
export function slotLook(size: number): { border: string; icon: number } {
  if (size < 38) return { border: '!border-[4px]', icon: size - 10 };
  if (size < 44) return { border: '!border-[5px]', icon: size - 13 };
  return { border: '!border-[6px]', icon: size - 16 };
}
