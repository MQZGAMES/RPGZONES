export const ELEMENTS = ['physical', 'fire', 'ice', 'earth', 'energy', 'holy'] as const;
export type Element = (typeof ELEMENTS)[number];

export const ELEMENT_LABEL: Record<Element, string> = {
  physical: 'Físico',
  fire: 'Fogo',
  ice: 'Gelo',
  earth: 'Terra',
  energy: 'Energia',
  holy: 'Sagrado',
};

/** Cor de cada elemento (números de dano, bestiário). Vermelho fica reservado para o dano que VOCÊ leva. */
export const ELEMENT_COLOR: Record<Element, string> = {
  physical: '#f4ead6',
  fire: '#ff9a3c',
  ice: '#7fd0ff',
  earth: '#a6dc4a',
  energy: '#cf9bff',
  holy: '#ffe36e',
};
