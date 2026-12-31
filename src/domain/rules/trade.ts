// Troca de itens entre dois personagens: regra pura (sem distância, grupo ou janelas).
//
// Ou a troca inteira acontece, ou nada muda: tudo é conferido e montado em cópias das duas mochilas e só no fim é
// gravado. Cada linha aponta o espaço da mochila E o item que a tela mostrava: a mochila do outro muda enquanto a
// janela está aberta, e o que foi escolhido nunca pode virar outra coisa no meio do caminho.
import type { ItemStack } from '../entities/character';
import type { GameData } from '../entities/gameData';
import { addItem, type Inventory } from './inventory';

export interface TradeLine {
  /** Espaço da mochila de quem entrega. */
  index: number;
  itemId: string;
  count: number;
}

export type ExchangeFail = 'empty' | 'changed' | 'youFull' | 'themFull';

export const EXCHANGE_FAIL_MESSAGE: Record<ExchangeFail, string> = {
  empty: 'Escolha o que vai na troca.',
  changed: 'A mochila mudou: confira os itens e tente de novo.',
  youFull: 'Sem espaço na sua mochila para receber tudo.',
  themFull: 'A mochila dele não tem espaço para tudo isso.',
};

export type ExchangeResult = { ok: true; gave: ItemStack[]; took: ItemStack[] } | { ok: false; reason: ExchangeFail };

const copyOf = (inv: Inventory): Inventory => inv.map((st) => (st ? { ...st } : null));

/** Tira as linhas da mochila; null quando alguma não bate mais com o que está lá. */
function takeOut(inv: Inventory, lines: readonly TradeLine[]): ItemStack[] | null {
  const out: ItemStack[] = [];
  for (const l of lines) {
    const st = inv[l.index];
    if (!st || st.itemId !== l.itemId || !Number.isInteger(l.count) || l.count < 1 || l.count > st.count) return null;
    st.count -= l.count;
    if (st.count === 0) inv[l.index] = null;
    // (a trava de venda é de quem guardava: não acompanha o item)
    out.push({ itemId: l.itemId, count: l.count });
  }
  return out;
}

const putIn = (data: GameData, inv: Inventory, items: readonly ItemStack[]): boolean =>
  items.every((st) => addItem(data, inv, st.itemId, st.count) === st.count);

/** Troca `give` (da sua mochila) por `take` (da mochila do outro). Altera as duas mochilas só se tudo der certo. */
export function exchange(
  data: GameData,
  mine: Inventory,
  theirs: Inventory,
  give: readonly TradeLine[],
  take: readonly TradeLine[],
): ExchangeResult {
  if (!give.length && !take.length) return { ok: false, reason: 'empty' };
  const a = copyOf(mine);
  const b = copyOf(theirs);
  // primeiro sai tudo, depois entra: trocar com as duas mochilas cheias funciona
  const gave = takeOut(a, give);
  const took = takeOut(b, take);
  if (!gave || !took) return { ok: false, reason: 'changed' };
  if (!putIn(data, a, took)) return { ok: false, reason: 'youFull' };
  if (!putIn(data, b, gave)) return { ok: false, reason: 'themFull' };
  a.forEach((st, i) => (mine[i] = st));
  b.forEach((st, i) => (theirs[i] = st));
  return { ok: true, gave, took };
}
