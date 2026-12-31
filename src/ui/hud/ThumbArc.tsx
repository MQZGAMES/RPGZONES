// Atalhos em arco: botões redondos e maiores em volta do polegar. Mostra só o que decide o toque (recarga, falta de mana,
// quantas poções restam) e acende a poção certa quando a vida ou a mana estão acabando.
import { useSession, useSnap } from '../../integration/game-ui-bridge/hooks';
import type { HotbarSlotView } from '../../integration/game-ui-bridge/snapshot';
import { ItemIcon } from '../common/primitives';
import { HOLD_MS, useHoldRepeat } from '../common/useHoldRepeat';
import { ARC_BOX, ARC_RADIUS, ARC_SLOP, ARC_SPOTS, type ArcSpot } from './arcGeometry';

/** Abaixo destas frações o botão da poção acende. */
const LOW_HEALTH = 0.4;
const LOW_MANA = 0.25;

function ringOf(slot: HotbarSlotView): string {
  if (slot.kind === 'spell') return slot.spell?.color ?? '#8a7aa8';
  if (slot.itemId === 'health') return '#e0564a';
  if (slot.itemId === 'mana') return '#4d8fe0';
  return '#b58a4a';
}

function ArcSlot({ slot, spot, urgent }: { slot: HotbarSlotView; spot: ArcSpot; urgent: boolean }) {
  const session = useSession();
  const spell = slot.kind === 'spell' ? slot.spell : null;
  const cooldownRemaining = spell ? spell.cooldownRemaining : slot.cooldownRemaining;
  const cooldownMs = spell ? spell.cooldownMs : slot.cooldownMs;
  const empty = slot.kind === 'empty';
  const { handlers } = useHoldRepeat({
    onFire: () => session.useSlot(slot.index),
    cooldownRemaining,
    cooldownMs,
    canRepeat: spell ? spell.unlocked : slot.count > 0,
    onRelease: (heldMs) => heldMs >= HOLD_MS && session.cancelQueuedSpell(),
  });
  const style = {
    width: spot.size,
    height: spot.size,
    right: spot.right - spot.size / 2,
    bottom: spot.bottom - spot.size / 2,
    ['--ring' as string]: empty ? '#6b5a86' : ringOf(slot),
    ['--slop' as string]: `${ARC_SLOP}px`,
  };
  const icon = spell?.icon ?? slot.icon;
  if (empty || !icon) {
    return (
      <button type="button" aria-label={`Atalho ${slot.index + 1} vazio: configurar`} onClick={() => session.setPanel('hotbar')} className="btn-arc !border-dashed text-[18px] text-muted" style={style} data-testid={`slot-${slot.index}`}>
        +
      </button>
    );
  }
  const locked = !!spell && !spell.unlocked;
  const noMana = spell?.reason === 'Mana insuficiente.';
  const out = !spell && slot.count === 0;
  const cdPct = cooldownRemaining > 0 ? Math.min(1, cooldownRemaining / Math.max(cooldownMs, spell ? 1000 : 500)) : 0;
  return (
    <button
      type="button"
      {...handlers}
      aria-label={spell ? `${spell.name} (${spell.manaCost} de mana)` : `${slot.name} (${slot.count})`}
      className={`btn-arc ${urgent && !out ? 'btn-arc-urgent' : ''}`}
      style={style}
      data-testid={spell ? `spell-${spell.id}` : slot.kind === 'potion' ? `potion-${slot.itemId}` : `slot-${slot.index}`}
    >
      <ItemIcon icon={icon} size={spot.size >= 70 ? 44 : 30} className={locked || noMana || out ? 'opacity-40 grayscale' : ''} />
      {cdPct > 0 && <span className="pointer-events-none absolute inset-0 rounded-full" style={{ background: `conic-gradient(rgba(10,6,16,0.78) ${cdPct * 360}deg, transparent 0)` }} />}
      {cdPct > 0 && cooldownRemaining >= 1000 && <span className="text-outline absolute inset-0 flex items-center justify-center text-[15px]">{Math.ceil(cooldownRemaining / 1000)}</span>}
      {locked && <span className="text-outline absolute inset-0 flex items-center justify-center text-[10px] text-gold-light">Nv {spell.minLevel}</span>}
      {/* o custo só aparece quando é ele que impede a magia */}
      {noMana && !locked && <span className="text-outline absolute -bottom-[3px] left-0 right-0 text-center text-[11px] leading-none text-mana-light">{spell.manaCost}</span>}
      {!spell && <span className={`text-outline absolute -bottom-[3px] left-0 right-0 text-center text-[13px] leading-none ${slot.count <= 5 ? 'text-hp-light' : ''}`}>{slot.count}</span>}
    </button>
  );
}

export function ThumbArc() {
  const hotbar = useSnap((s) => s.hotbar);
  const lowHealth = useSnap((s) => s.player.hp < s.player.maxHp * LOW_HEALTH);
  const lowMana = useSnap((s) => s.player.mana < s.player.maxMana * LOW_MANA);
  return (
    <div className="pointer-events-none relative" style={{ width: ARC_BOX, height: ARC_BOX }} data-testid="touch-arc">
      {/* um quarto de disco que segura o toque: o dedo que cai entre dois botões não manda o personagem andar */}
      <div className="pointer-events-auto absolute inset-0" style={{ borderTopLeftRadius: ARC_RADIUS }} data-testid="touch-arc-guard" />
      {hotbar.map((slot) => (
        <ArcSlot key={slot.index} slot={slot} spot={ARC_SPOTS[slot.index]!} urgent={slot.kind === 'potion' && (slot.itemId === 'health' ? lowHealth : lowMana)} />
      ))}
    </div>
  );
}
