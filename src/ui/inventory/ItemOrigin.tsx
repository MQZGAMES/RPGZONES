// De onde vem e para que serve: o material diz quem o larga (toque abre a criatura no bestiário); a peça diz o que
// falta para evoluir na forja. O botão abre a página completa do item no bestiário.
import { useMemo } from 'react';
import { GAME_DATA } from '../../data';
import { dropSources } from '../../domain/rules/bestiary';
import { evolveRecipe } from '../../domain/rules/evolve';
import { QUALITY_LABEL } from '../../domain/entities/definitions';
import { useSession } from '../../integration/game-ui-bridge/hooks';
import type { ItemView } from '../../integration/game-ui-bridge/snapshot';
import { TapButton } from '../common/primitives';

export function ItemOrigin({ item }: { item: Pick<ItemView, 'itemId' | 'type' | 'slot'> }) {
  const session = useSession();
  const recipe = useMemo(() => (item.slot ? evolveRecipe(GAME_DATA, item.itemId) : null), [item.itemId, item.slot]);
  const guide = item.slot || item.type === 'potion' || item.type === 'loot';
  return (
    <>
      {item.type === 'loot' && <DroppedBy itemId={item.itemId} />}
      {recipe && (
        <div className="mt-1 text-[11px] leading-snug text-muted" data-testid="item-evolves">
          Vira {QUALITY_LABEL[GAME_DATA.items[recipe.to]!.quality!]} no ferreiro:{' '}
          {recipe.materials.map((m) => `${m.count} ${GAME_DATA.items[m.itemId]!.name}`).join(', ')}
          {recipe.sacrificeLevel !== null ? `, 1 peça Rara (nv ${recipe.sacrificeLevel}+)` : ''} e {recipe.gold} de ouro.
        </div>
      )}
      {guide && (
        <TapButton
          onTap={() => session.openItemGuide(item.itemId)}
          className="mt-1 min-h-[34px] text-[12px] text-mana-light underline"
          data-testid="item-guide"
        >
          {item.type === 'loot' ? 'Quem larga e para que serve' : item.slot ? 'Onde conseguir e como melhorar' : 'Onde conseguir'}
        </TapButton>
      )}
    </>
  );
}

/** Criaturas que largam o item, das mais fracas às mais fortes. */
export function DroppedBy({ itemId, max = 4 }: { itemId: string; max?: number }) {
  const session = useSession();
  const from = dropSources(GAME_DATA, itemId);
  if (!from.length) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px]" data-testid="dropped-by">
      <span className="text-muted">Cai de:</span>
      {from.slice(0, max).map((m) => (
        <TapButton
          key={m.id}
          onTap={() => session.openBestiary(m.id)}
          className="min-h-[30px] rounded-sm border border-[#4a3a5e] bg-[#241a30] px-2 text-mana-light"
          data-testid={`from-${m.id}`}
        >
          {m.name} <span className="text-muted">nv {m.level ?? 1}</span>
        </TapButton>
      ))}
      {from.length > max && <span className="text-muted">e mais {from.length - max}</span>}
    </div>
  );
}
