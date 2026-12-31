// Troca de itens com outro personagem: a mochila dele em cima e a sua embaixo (lado a lado no celular deitado e no
// desktop). Um toque escolhe a pilha inteira; em pilhas, os botões − e + acertam a quantidade. De quem não está no
// grupo dá para ver tudo e enviar; escolher itens dele, só em grupo.
import { useState } from 'react';
import { useSession, useSnap } from '../../integration/game-ui-bridge/hooks';
import type { ItemView, TradeView } from '../../integration/game-ui-bridge/snapshot';
import { ItemIcon, Panel, PixelButton } from '../common/primitives';
import { StatCompare } from '../inventory/compare';
import { ItemCell, ItemStats, qualityStyle } from '../inventory/ItemCell';

type Side = 'mine' | 'theirs';
interface Pick {
  itemId: string;
  count: number;
}
type Picks = Record<number, Pick>;
const NONE: Record<Side, Picks> = { mine: {}, theirs: {} };

/** O que foi escolhido e ainda existe: a mochila do outro muda enquanto a janela está aberta. */
function still(picks: Picks, bag: (ItemView | null)[]): { index: number; itemId: string; count: number; item: ItemView }[] {
  return Object.entries(picks).flatMap(([k, p]) => {
    const item = bag[Number(k)];
    return item && item.itemId === p.itemId ? [{ index: Number(k), itemId: p.itemId, count: Math.min(p.count, item.count), item }] : [];
  });
}

function Bag({
  title,
  side,
  bag,
  chosen,
  focus,
  onTap,
  action,
}: {
  title: string;
  side: Side;
  bag: (ItemView | null)[];
  chosen: ReturnType<typeof still>;
  focus: number | null;
  onTap: (index: number) => void;
  action?: React.ReactNode;
}) {
  const filled = bag.flatMap((item, index) => (item ? [{ item, index }] : []));
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid={`trade-${side}`}>
      <div className="mb-1 flex shrink-0 items-center gap-2 text-[12px]">
        <b className={`truncate ${side === 'mine' ? 'text-gold-light' : 'text-[#8ff0b0]'}`}>{title}</b>
        <span className="mr-auto shrink-0 text-muted">
          {filled.length}/{bag.length}
        </span>
        {action}
      </div>
      <div className="frame-slot min-h-0 flex-1 overflow-y-auto overscroll-contain !border-[5px] p-1">
        <div className="grid grid-cols-7 gap-1 max-lg:landscape:grid-cols-6">
          {filled.map(({ item, index }) => {
            const pick = chosen.find((c) => c.index === index);
            return (
              <div key={index} className="relative">
                <ItemCell
                  item={item}
                  active={!!pick || focus === index}
                  onTap={() => onTap(index)}
                  testId={`trade-${side}-${index}`}
                />
                {pick && (
                  <span
                    className="text-outline pointer-events-none absolute -right-1 -top-1 z-10 min-w-[16px] rounded-sm bg-gold px-[3px] text-center text-[11px] leading-[16px] text-white"
                    data-testid={`trade-picked-${side}-${index}`}
                  >
                    {pick.item.count > 1 ? pick.count : '✓'}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        {!filled.length && <p className="p-1 text-[12px] text-muted">Mochila vazia.</p>}
      </div>
    </section>
  );
}

function Details({ item, side, name, count, onCount }: { item: ItemView; side: Side; name: string; count: number | null; onCount: (n: number) => void }) {
  const equipped = useSnap((s) => (item.slot ? s.equipment[item.slot] : null));
  const step = (label: string, n: number, off: boolean, testId: string) => (
    <PixelButton
      className="flex h-11 min-w-11 items-center justify-center !border-[5px] px-1 text-[14px]"
      disabled={off}
      onClick={() => onCount(n)}
      data-testid={testId}
    >
      {label}
    </PixelButton>
  );
  return (
    <div className="frame-tooltip shrink-0 text-[12px]" data-testid="trade-details">
      <div className="flex items-center gap-2">
        <ItemIcon icon={item.icon} size={28} />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13px] text-gold-light" style={qualityStyle(item)}>
            {item.name}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
            <ItemStats item={item} size="md" />
            {item.minLevel > 1 && <span>nv {item.minLevel}</span>}
            {item.npcSell && <span>loja paga {item.npcSell.price}</span>}
          </div>
          {item.better && <div className="text-[11px] text-heal">{side === 'mine' ? `Melhor que o que ${name} usa` : 'Melhor que o seu'}</div>}
        </div>
        {count !== null && item.count > 1 && (
          <b className="shrink-0 text-[14px]" data-testid="trade-count">
            {count}/{item.count}
          </b>
        )}
      </div>
      {count !== null && item.count > 1 && (
        <div className="mt-1 flex items-center gap-2">
          {step('−', count - 1, count <= 1, 'trade-less')}
          <input
            type="range"
            min={1}
            max={item.count}
            value={count}
            onChange={(e) => onCount(Number(e.target.value))}
            aria-label="Quantidade"
            className="h-11 min-w-0 flex-1 accent-gold"
            data-testid="trade-range"
          />
          {step('+', count + 1, count >= item.count, 'trade-more')}
        </div>
      )}
      {side === 'theirs' && item.slot && <StatCompare itemId={item.itemId} against={equipped} title="Comparado ao que você usa:" />}
    </div>
  );
}

const summary = (list: ReturnType<typeof still>) =>
  list.map((l) => `${l.count > 1 ? `${l.count}x ` : ''}${l.item.name}`).join(', ');

function Trade({ t }: { t: TradeView }) {
  const session = useSession();
  const guildWar = useSnap((s) => s.war.mode === 'guilds'); // guerra de guildas: grupos fixos
  const [picks, setPicks] = useState(NONE);
  const [focus, setFocus] = useState<{ side: Side; index: number } | null>(null);
  const give = still(picks.mine, t.mine);
  const take = t.inParty ? still(picks.theirs, t.theirs) : [];
  const focused = focus ? t[focus.side][focus.index] : null;
  const current = focus ? (focus.side === 'mine' ? give : take).find((c) => c.index === focus.index) : undefined;

  const setCount = (side: Side, index: number, itemId: string, count: number) =>
    setPicks((p) => ({ ...p, [side]: { ...p[side], [index]: { itemId, count } } }));
  const tap = (side: Side, index: number) => {
    const item = t[side][index];
    if (!item) return;
    // de quem não é do grupo, o toque só mostra o item
    if (side === 'theirs' && !t.inParty) return setFocus({ side, index });
    if ((side === 'mine' ? give : take).some((c) => c.index === index)) {
      setPicks((p) => ({ ...p, [side]: Object.fromEntries(Object.entries(p[side]).filter(([k]) => Number(k) !== index)) }));
      return setFocus(null);
    }
    setCount(side, index, item.itemId, item.count);
    setFocus({ side, index });
  };
  const confirm = () => {
    const line = ({ index, itemId, count }: { index: number; itemId: string; count: number }) => ({ index, itemId, count });
    if (session.trade(give.map(line), take.map(line))) {
      setPicks(NONE);
      setFocus(null);
    }
  };
  const label = take.length ? (give.length ? 'Trocar' : 'Pegar') : 'Enviar';
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="trade-panel">
      <div className="flex min-h-0 flex-1 flex-col gap-2 max-lg:landscape:flex-row lg:flex-row">
        <Bag
          title={`Mochila de ${t.name}`}
          side="theirs"
          bag={t.theirs}
          chosen={take}
          focus={focus?.side === 'theirs' ? focus.index : null}
          onTap={(i) => tap('theirs', i)}
          action={
            !t.inParty &&
            !guildWar && (
              <PixelButton
                className="min-h-[36px] shrink-0 whitespace-nowrap !border-[5px] px-1 text-[12px]"
                onClick={() => session.partyInvite(t.id)}
                data-testid="trade-invite"
              >
                Chamar ao grupo
              </PixelButton>
            )
          }
        />
        <Bag title="Sua mochila" side="mine" bag={t.mine} chosen={give} focus={null} onTap={(i) => tap('mine', i)} />
      </div>
      {focus && focused && (
        <Details
          item={focused}
          side={focus.side}
          name={t.name}
          count={current?.count ?? null}
          onCount={(n) => setCount(focus.side, focus.index, focused.itemId, n)}
        />
      )}
      <div className="flex shrink-0 items-center gap-2">
        <div className="min-w-0 flex-1 text-[12px] leading-snug" data-testid="trade-summary">
          {give.length > 0 && (
            <div className="line-clamp-2">
              <b className="text-hp-light">Você envia:</b> {summary(give)}
            </div>
          )}
          {take.length > 0 && (
            <div className="line-clamp-2">
              <b className="text-heal">Você recebe:</b> {summary(take)}
            </div>
          )}
          {!give.length && !take.length && (
            <span className="text-muted">
              {t.inParty
                ? 'Toque nos itens que vão na troca, dos dois lados.'
                : `Toque nos seus itens para enviar. Os de ${t.name} só dá para pegar em grupo.`}
            </span>
          )}
        </div>
        {t.near ? (
          <PixelButton
            className="min-h-[46px] min-w-[104px] shrink-0 px-2 text-[14px]"
            disabled={!give.length && !take.length}
            onClick={confirm}
            data-testid="trade-confirm"
          >
            {label}
          </PixelButton>
        ) : (
          <PixelButton
            className="min-h-[46px] shrink-0 px-2 text-[13px]"
            onClick={() => (session.closeTrade(), session.goToActor(t.id))}
            data-testid="trade-go"
          >
            Longe: ir até lá
          </PixelButton>
        )}
      </div>
    </div>
  );
}

export function TradePanel() {
  const session = useSession();
  const t = useSnap((s) => s.trade);
  if (!t) return null;
  return (
    <Panel title={`Troca com ${t.name}`} onClose={() => session.closeTrade()} icon="ui_hand" wide fill scroll={false}>
      <Trade key={t.id} t={t} />
    </Panel>
  );
}
