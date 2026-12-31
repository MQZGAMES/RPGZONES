// Geometria dos atalhos "em arco" (segunda opção de atalhos no celular). O polegar gira em volta do canto da tela:
// o atalho 1 fica grande embaixo do dedo e os outros em dois arcos à mesma distância dele, em vez de linhas e colunas.
// Medidas em px CSS a partir do canto inferior direito da área segura.

export interface ArcSpot {
  /** Diâmetro do botão. */
  size: number;
  /** Centro do botão, medido da direita e de baixo. */
  right: number;
  bottom: number;
}

const MAIN = { size: 70, right: 42, bottom: 42 };

/** Um botão a `r` do principal, no ângulo `deg` (180 = à esquerda, 90 = para cima). */
const around = (size: number, r: number, deg: number): ArcSpot => {
  const a = (deg * Math.PI) / 180;
  return { size, right: MAIN.right - Math.cos(a) * r, bottom: MAIN.bottom + Math.sin(a) * r };
};

/** Lugar de cada atalho (1 a 9): 1 no polegar; 2 a 4 no arco de dentro; 5 a 7 e as poções (8 e 9) no de fora. */
export const ARC_SPOTS: readonly ArcSpot[] = [
  MAIN,
  around(54, 76, 180),
  around(54, 76, 135),
  around(54, 76, 90),
  around(46, 134, 184),
  around(46, 134, 162.5),
  around(46, 134, 141),
  around(52, 134, 116),
  around(52, 134, 91),
];

/** Folga em volta de cada botão que também conta como toque nele (dedo que cai na beirada). */
export const ARC_SLOP = 4;
/** Lado do bloco e raio do canto arredondado: dentro dele nenhum toque vira "andar até aqui". */
export const ARC_BOX = 204;
export const ARC_RADIUS = 164;
