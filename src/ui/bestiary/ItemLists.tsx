// Listas do bestiário: equipamentos e poções (por categoria) e materiais de criaturas.
import { useDeferredValue, useMemo, useState } from 'react';
import { GAME_DATA } from '../../data';
import { dropSources } from '../../domain/rules/bestiary';
import { evolveRecipe, materialSources } from '../../domain/rules/evolve';
import { buildCatalog, MARKET_CATEGORIES, type MarketCategoryId } from '../../domain/rules/marketCatalog';
import { useSession, useSnap } from '../../integration/game-ui-bridge/hooks';
import { ItemIcon, TapButton } from '../common/primitives';
import { Chip, fold, type OpenPage } from './bestiaryUi';

const CATALOG = buildCatalog(GAME_DATA);
/** Uma linha por peça: as versões Rara e Épica ficam dentro da página dela. */
const GEAR = CATALOG.filter((i) => i.category !== 'material' && (GAME_DATA.items[i.itemId]!.quality ?? 'normal') === 'normal').sort(
  (a, b) => a.minLevel - b.minLevel || a.name.localeCompare(b.name),
);
const GEAR_CATEGORIES = MARKET_CATEGORIES.filter((c) => c.id !== 'material');
const TOP_GEAR = Math.max(...GEAR.map((i) => i.minLevel));

const firstLevel = new Map(materialSources(GAME_DATA).map((m) => [m.itemId, m.level]));
const MATERIALS = CATALOG.filter((i) => i.category === 'material')
  .map((i) => {
    const from = dropSources(GAME_DATA, i.itemId);
    return { ...i, from, level: firstLevel.get(i.itemId) ?? from[0]?.level ?? 1 };
  })
  .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));

const inputClass =
  'frame-slot min-w-0 flex-1 !border-[5px] bg-transparent px-2 py-1 text-[16px] text-parchment outline-none placeholder:text-muted';
const listClass = 'flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain pr-1';
const rowClass = (on: boolean) =>
  `frame-slot flex min-h-[46px] shrink-0 items-center gap-2 !border-[6px] px-1 text-left ${on ? 'outline-2 outline-gold-light' : ''}`;

export function GearList({ selected, open }: { selected: string | null; open: OpenPage }) {
  const level = useSnap((s) => s.player.level);
  const vocation = useSnap((s) => s.player.vocation);
  const [mine, setMine] = useState(true);
  const [category, setCategory] = useState<MarketCategoryId | null>(null);
  const [query, setQuery] = useState('');
  const q = useDeferredValue(fold(query.trim()));
  const list = useMemo(() => {
    const near = Math.min(level, TOP_GEAR);
    return GEAR.filter((i) => {
      if (q) return fold(i.name).includes(q);
      if (category && i.category !== category) return false;
      if (!mine) return true;
      if (i.vocations && !i.vocations.includes(vocation)) return false;
      return i.minLevel <= near + 10 && i.minLevel >= near - 15;
    });
  }, [q, category, mine, level, vocation]);
  return (
    <>
      <div className="flex shrink-0 gap-1">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Buscar item"
          aria-label="Buscar item"
          autoComplete="off"
          className={inputClass}
          data-testid="guide-search"
        />
        <Chip on={mine && !q} onTap={() => setMine(!mine)} testId="guide-mine">
          Para mim
        </Chip>
      </div>
      {!q && (
        <div className="flex shrink-0 gap-1 overflow-x-auto pb-1">
          <Chip on={!category} onTap={() => setCategory(null)} testId="guide-cat-all">
            Tudo
          </Chip>
          {GEAR_CATEGORIES.map((c) => (
            <Chip key={c.id} on={category === c.id} onTap={() => setCategory(c.id)} testId={`guide-cat-${c.id}`}>
              <ItemIcon icon={c.icon} size={20} /> {c.name}
            </Chip>
          ))}
        </div>
      )}
      <div className={listClass} data-testid="guide-list">
        {list.map((i) => (
          <TapButton
            key={i.itemId}
            onTap={() => open({ kind: 'item', id: i.itemId })}
            aria-pressed={selected === i.itemId}
            className={rowClass(selected === i.itemId)}
            data-testid={`guide-${i.itemId}`}
          >
            <ItemIcon icon={i.icon} size={32} />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-[13px]">{i.name}</span>
              <span className="block truncate text-[11px] text-muted">
                <span className={i.minLevel > level ? 'text-gold' : ''}>nv {i.minLevel}</span> · {i.stats}
              </span>
            </span>
          </TapButton>
        ))}
        {!list.length && (
          <p className="frame-tooltip text-[12px] text-muted">
            {mine && !q ? 'Nada desta categoria para a sua vocação perto do seu nível. Toque em "Para mim" para ver todos.' : 'Nada encontrado.'}
          </p>
        )}
      </div>
    </>
  );
}

type MaterialFilter = 'level' | 'all' | 'need';

export function MaterialList({ selected, open }: { selected: string | null; open: OpenPage }) {
  const session = useSession();
  const level = useSnap((s) => s.player.level);
  const equipment = useSnap((s) => s.equipment);
  useSnap((s) => s.inventory);
  const [filter, setFilter] = useState<MaterialFilter>('level');
  const [query, setQuery] = useState('');
  const q = fold(query.trim());
  // materiais da próxima evolução do que ele veste
  const need = useMemo(() => {
    const map = new Map<string, number>();
    for (const worn of Object.values(equipment))
      for (const m of (worn && evolveRecipe(GAME_DATA, worn.itemId)?.materials) || [])
        map.set(m.itemId, (map.get(m.itemId) ?? 0) + m.count);
    return map;
  }, [equipment]);
  const near = Math.min(level, Math.max(...MATERIALS.map((m) => m.level)));
  const list = MATERIALS.filter((m) =>
    q
      ? fold(m.name).includes(q) || m.from.some((c) => fold(c.name).includes(q))
      : filter === 'all' || (filter === 'need' ? need.has(m.itemId) : m.from.some((c) => Math.abs((c.level ?? 1) - near) <= Math.max(5, near * 0.2))),
  );
  return (
    <>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Material ou criatura"
        aria-label="Buscar material ou criatura"
        autoComplete="off"
        className={`${inputClass} shrink-0 grow-0`}
        data-testid="guide-search"
      />
      {!q && (
        <div className="flex shrink-0 gap-1 overflow-x-auto">
          <Chip on={filter === 'level'} onTap={() => setFilter('level')} testId="guide-mat-level">
            Meu nível
          </Chip>
          <Chip on={filter === 'need'} onTap={() => setFilter('need')} testId="guide-mat-need">
            Para evoluir o que uso
          </Chip>
          <Chip on={filter === 'all'} onTap={() => setFilter('all')} testId="guide-mat-all">
            Todos
          </Chip>
        </div>
      )}
      <div className={listClass} data-testid="guide-list">
        {list.map((m) => {
          const have = session.itemInfo(m.itemId).owned;
          const want = need.get(m.itemId);
          return (
            <TapButton
              key={m.itemId}
              onTap={() => open({ kind: 'item', id: m.itemId })}
              aria-pressed={selected === m.itemId}
              className={rowClass(selected === m.itemId)}
              data-testid={`guide-${m.itemId}`}
            >
              <ItemIcon icon={m.icon} size={32} />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-[13px]">{m.name}</span>
                <span className="block truncate text-[11px] text-muted">
                  {m.from.length ? m.from.map((c) => `${c.name} (nv ${c.level ?? 1})`).join(', ') : 'nenhuma criatura larga'}
                </span>
              </span>
              {want ? (
                <b className={`text-[12px] ${have >= want ? 'text-heal' : 'text-hp-light'}`}>
                  {have}/{want}
                </b>
              ) : have ? (
                <span className="text-[11px] text-muted">×{have}</span>
              ) : null}
            </TapButton>
          );
        })}
        {!list.length && (
          <p className="frame-tooltip text-[12px] text-muted">
            {filter === 'need' && !q ? 'Nada do que você usa pode evoluir agora.' : 'Nada encontrado.'}
          </p>
        )}
      </div>
    </>
  );
}
