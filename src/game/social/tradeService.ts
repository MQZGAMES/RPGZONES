// Troca de itens com outro personagem: quem pode, de que distância e o que o herói acha disso.
//  - qualquer personagem: dá para ver a mochila dele e enviar itens;
//  - do seu grupo: dá também para escolher itens dele.
import type { ItemStack } from '../../domain/entities/character';
import type { GameData } from '../../domain/entities/gameData';
import { EXCHANGE_FAIL_MESSAGE, exchange, type TradeLine } from '../../domain/rules/trade';
import { chebyshev } from '../../domain/value-objects/position';
import { equipBagUpgrades } from '../ai/hero/gear';
import { engagedByMonsters } from '../ai/hero/loot';
import { setTarget } from '../combat/combat';
import { changeAffinity, heroSay } from '../ai/hero/voice';
import type { HeroEntity } from '../entities/types';
import { asActor, message, warnThrottled, type World } from '../simulation/World';
import { sameParty } from './social';

/** Até quantos tiles dá para trocar (a mesma tela). */
export const TRADE_RANGE = 8;
/** Mais longe que isso a janela fecha sozinha. */
const TRADE_CLOSE_RANGE = 14;
/** O herói espera parado no máximo este tempo com a janela aberta. */
const WAIT_MS = 60_000;

export function openTrade(w: World, id: string): boolean {
  const h = w.heroes.get(id);
  if (!h || h.dead || w.player.dead) return false;
  if (chebyshev(h, w.player) > TRADE_CLOSE_RANGE) {
    warnThrottled(w, 'trade:far', `${h.character.name} está longe demais para trocar.`, 600);
    return false;
  }
  w.ui.trade = { withId: id, openedAt: w.now };
  return true;
}

/** Fecha a troca quando alguém morre, sai do jogo ou se afasta demais. */
export function updateTradeDistance(w: World): void {
  const t = w.ui.trade;
  if (!t) return;
  const h = w.heroes.get(t.withId);
  if (!h || h.dead || w.player.dead || chebyshev(h, w.player) > TRADE_CLOSE_RANGE) w.ui.trade = null;
}

/** Com a janela de troca aberta com ele, o herói para e espera (a não ser que esteja apanhando). */
export function waitsForTrade(w: World, h: HeroEntity): boolean {
  const t = w.human.scope.ui.trade;
  return (
    t?.withId === h.id &&
    w.now - t.openedAt < WAIT_MS &&
    h.brain.mode !== 'pk' &&
    h.brain.mode !== 'retreat' &&
    !engagedByMonsters(w, h)
  );
}

export function standForTrade(w: World, h: HeroEntity): boolean {
  if (h.targetId) setTarget(w, null);
  h.path = null;
  h.pathGoal = null;
  return true;
}

const worth = (data: GameData, items: readonly ItemStack[]): number =>
  items.reduce((sum, st) => sum + (data.items[st.itemId]?.value ?? 0) * st.count, 0);

const listOf = (data: GameData, items: readonly ItemStack[]): string =>
  items.map((st) => `${st.count > 1 ? `${st.count}x ` : ''}${data.items[st.itemId]?.name ?? st.itemId}`).join(', ');

export function trade(w: World, give: readonly TradeLine[], take: readonly TradeLine[]): boolean {
  const h = w.heroes.get(w.ui.trade?.withId ?? '');
  if (!h || h.dead || w.player.dead) return false;
  const name = h.character.name;
  const no = (key: string, text: string): false => (warnThrottled(w, `trade:${key}`, text, 600), false);
  if (chebyshev(h, w.player) > TRADE_RANGE) return no('far', `Chegue mais perto de ${name} para trocar.`);
  if (take.length && !sameParty(w, w.player.id, h.id)) return no('party', 'Só dá para pegar itens de quem está no seu grupo.');
  const res = exchange(w.data, w.player.character.inventory, h.character.inventory, give, take);
  if (!res.ok) return no(res.reason, EXCHANGE_FAIL_MESSAGE[res.reason]);

  if (res.gave.length) message(w, `Você entregou para ${name}: ${listOf(w.data, res.gave)}.`, 'loot');
  if (res.took.length) message(w, `Você recebeu de ${name}: ${listOf(w.data, res.took)}.`, 'loot');
  for (const events of [w.events, h.scope.events]) {
    events.emit('itemsChanged', {});
    events.emit('saveRequested', { reason: 'exchange' });
  }
  react(w, h, worth(w.data, res.gave) - worth(w.data, res.took), res.gave.length > 0);
  return true;
}

/** O herói agradece (ou estranha), lembra de quem foi generoso e veste na hora o que ganhou de melhor. */
function react(w: World, h: HeroEntity, net: number, gotSomething: boolean): void {
  // o peso do presente depende do nível: 500 de ouro é muito para um iniciante e pouco para um veterano
  const scale = 100 + h.character.level * 40;
  changeAffinity(h, w.player.id, Math.max(-0.15, Math.min(0.25, (net / scale) * 0.1)));
  heroSay(w, h, net > 0 ? 'tradeThanks' : gotSomething ? 'tradeFair' : 'tradeGave', { player: w.player.character.name }, 0);
  if (gotSomething && !engagedByMonsters(w, h)) asActor(w, h, () => equipBagUpgrades(w, h));
}
