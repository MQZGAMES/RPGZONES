// Forja do ferreiro: evolui a peça pelas regras de domínio e publica feedback.
import { EVOLVE_FAIL_MESSAGE, evolve, type GearRef, type SacrificeRef } from '../../domain/rules/evolve';
import { refreshStats } from '../progression/progression';
import type { World } from '../simulation/World';
import { message, warnThrottled } from '../simulation/World';

export function evolveGear(w: World, target: GearRef, sacrifice?: SacrificeRef): boolean {
  if (!w.ui.forge || w.player.dead) return false;
  const c = w.player.character;
  const res = evolve(w.data, c, target, sacrifice);
  if (!res.ok) {
    warnThrottled(w, `forge:${res.reason}`, EVOLVE_FAIL_MESSAGE[res.reason], 500);
    return false;
  }
  if (target.from === 'slot') refreshStats(w);
  const bank = res.fromBank ? ` (${res.fromBank} saiu do banco)` : '';
  message(w, `Evoluiu para ${w.data.items[res.recipe.to]?.name} por ${res.recipe.gold} de ouro${bank}.`, 'loot');
  w.events.emit('goldChanged', { amount: c.gold, delta: -(res.recipe.gold - res.fromBank) });
  w.events.emit('itemsChanged', {});
  w.events.emit('saveRequested', { reason: 'forge' });
  return true;
}
