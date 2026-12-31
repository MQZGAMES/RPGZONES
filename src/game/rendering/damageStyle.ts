// Como cada número de dano aparece: cor do elemento, tamanho pela importância e a marca de forte/fraco.
// Regras puras (sem Phaser), para dar para testar.
import { ELEMENT_COLOR, type Element } from '../../domain/value-objects/element';

export interface DamageLook {
  text: string;
  color: string;
  /** Tamanho em px CSS no celular. */
  size: number;
  alpha: number;
}

/** Dano que VOCÊ leva: sempre vermelho, com sinal de menos. */
export const HURT_COLOR = '#ff5040';
export const MANA_COLOR = '#69a0e0';

/** A partir daqui o elemento é mostrado como ponto fraco (▲) ou resistência (▼). */
const WEAK = 1.15;
const RESIST = 0.75;

export function damageLook(d: {
  amount: number;
  element: Element;
  crit?: boolean;
  /** Você levou o dano. */
  onYou: boolean;
  /** Você causou o dano (o dos outros sai menor e mais apagado, para não esconder o seu). */
  byYou: boolean;
  /** Quanto do elemento entra no alvo (1 = normal). */
  factor?: number;
}): DamageLook {
  if (d.onYou) return { text: `-${d.amount}`, color: HURT_COLOR, size: d.crit ? 20 : 16, alpha: 1 };
  const f = d.factor ?? 1;
  const mark = f >= WEAK ? '▲' : f <= RESIST ? '▼' : '';
  const color = ELEMENT_COLOR[d.element];
  if (!d.byYou) return { text: `${d.amount}`, color, size: 11, alpha: 0.7 };
  return {
    text: `${d.amount}${d.crit ? '!' : ''}${mark}`,
    color,
    size: d.crit ? 22 : f >= WEAK ? 18 : f <= RESIST ? 14 : 16,
    alpha: 1,
  };
}

/** Golpes seguidos no mesmo alvo abrem em leque (0, +1, −1, +2, −2): os números não se cobrem. */
export function fanSlot(n: number): number {
  const k = n % 5;
  return k === 0 ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2);
}
