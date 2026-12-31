// Forja do ferreiro: evolui um equipamento de Normal para Raro e de Raro para Épico com os materiais das criaturas.
// Feita para o polegar: escolher a peça em cima, ver o que ganha e o que falta no meio, um botão só embaixo.
// Cada material diz quem o larga; tocar abre a criatura no bestiário (fechar volta para a forja).
import { useRef, useState } from 'react';
import { useSession, useSnap } from '../../integration/game-ui-bridge/hooks';
import type { ForgePieceView } from '../../integration/game-ui-bridge/snapshot';
import { QUALITY_COLOR } from '../../data/quality';
import { ItemIcon, Panel, PixelButton, TapButton } from '../common/primitives';
import { StatCompare } from '../inventory/compare';
import { qualityStyle } from '../inventory/ItemCell';

const refKey = (r: ForgePieceView['ref']) => (r.from === 'slot' ? `slot-${r.slot}` : `bag-${r.index}`);
const sacKey = (r: { from: string; index: number }) => `${r.from}-${r.index}`;

const MISSING_TEXT = {
  materials: 'Faltam materiais',
  sacrifice: 'Falta uma peça Rara para fundir',
  gold: 'Ouro insuficiente',
} as const;

function PieceButton({ piece, active, onTap }: { piece: ForgePieceView; active: boolean; onTap: () => void }) {
  const q = piece.item.quality;
  return (
    <TapButton
      onTap={onTap}
      aria-pressed={active}
      aria-label={`${piece.item.name}${piece.missing ? '' : ' (pronto para evoluir)'}`}
      className={`frame-slot relative flex h-[50px] w-[50px] shrink-0 items-center justify-center !border-[5px] ${active ? 'outline-2 outline-gold-light' : ''} ${piece.missing ? '' : 'shadow-[inset_0_0_0_2px_rgba(79,208,138,0.7)]'}`}
      data-testid={`forge-piece-${refKey(piece.ref)}`}
    >
      {q && q !== 'normal' && (
        <span className="pointer-events-none absolute inset-0" style={{ boxShadow: `inset 0 0 7px 2px ${QUALITY_COLOR[q]}` }} />
      )}
      <ItemIcon icon={piece.item.icon} size={32} />
      {!piece.missing && (
        <span className="text-outline pointer-events-none absolute -right-[4px] -top-[6px] text-[13px] leading-none text-heal">✓</span>
      )}
    </TapButton>
  );
}

function Materials({ piece }: { piece: ForgePieceView }) {
  const session = useSession();
  return (
    <div className="flex flex-col gap-1" data-testid="forge-materials">
      {piece.materials.map((m) => {
        const ok = m.have >= m.need;
        return (
          <div key={m.itemId} className="frame-slot flex items-center gap-2 !border-[5px] px-1">
            <ItemIcon icon={m.icon} size={28} />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2 text-[13px]">
                <span className="min-w-0 truncate">{m.name}</span>
                <b className={ok ? 'text-heal' : 'text-hp-light'} data-testid={`forge-have-${m.itemId}`}>
                  {m.have}/{m.need}
                </b>
              </div>
              <div className="h-[4px] w-full overflow-hidden rounded-full bg-[#1a1220]">
                <div
                  className={ok ? 'h-full bg-heal' : 'h-full bg-gold'}
                  style={{ width: `${Math.min(100, (m.have / m.need) * 100)}%` }}
                />
              </div>
              {!ok && (
                <div className="mt-1 flex gap-1 overflow-x-auto">
                  {m.from.slice(0, 3).map((f) => (
                    <TapButton
                      key={f.id}
                      onTap={() => session.openBestiary(f.id)}
                      className="min-h-[30px] shrink-0 rounded-sm border border-[#4a3a5e] bg-[#241a30] px-2 text-[11px] text-mana-light"
                      data-testid={`forge-from-${f.id}`}
                    >
                      Caçar {f.name} <span className="text-muted">nv {f.level}</span>
                    </TapButton>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Sacrifice({
  piece,
  picked,
  onPick,
}: {
  piece: ForgePieceView;
  picked: string | null;
  onPick: (key: string) => void;
}) {
  const s = piece.sacrifice;
  if (!s) return null;
  return (
    <div className="frame-slot !border-[5px] p-1" data-testid="forge-sacrifice">
      <div className="text-[12px]">
        Peça Rara para fundir <span className="text-muted">(nível {s.minLevel} ou mais; ela é consumida)</span>
      </div>
      {s.options.length ? (
        <div className="mt-1 flex gap-1 overflow-x-auto pb-1">
          {s.options.map((o) => {
            const key = sacKey(o.ref);
            return (
              <TapButton
                key={key}
                onTap={() => onPick(key)}
                aria-pressed={picked === key}
                className={`frame-slot flex min-h-[44px] shrink-0 items-center gap-1 !border-[5px] px-1 text-[11px] ${picked === key ? 'outline-2 outline-gold-light' : ''}`}
                data-testid={`forge-sac-${key}`}
              >
                <ItemIcon icon={o.item.icon} size={26} />
                <span className="text-left">
                  <span className="block max-w-[120px] truncate" style={qualityStyle(o.item)}>
                    {o.item.name}
                  </span>
                  <span className="text-muted">
                    nv {o.item.minLevel}
                    {o.ref.from === 'depot' ? ' · banco' : ''}
                  </span>
                </span>
              </TapButton>
            );
          })}
        </div>
      ) : (
        <p className="text-[11px] text-hp-light">
          Você não tem nenhuma livre. Evolua uma peça Normal do nível, ou ache no loot e no mercado. Equipadas e travadas
          não entram.
        </p>
      )}
    </div>
  );
}

export function ForgePanel() {
  const session = useSession();
  const forge = useSnap((s) => s.forge);
  const [selKey, setSelKey] = useState<string | null>(null);
  // a seleção passa para outra peça depois da Épica: o segundo toque de um toque duplo não pode evoluir a errada
  const evolvedAt = useRef(0);
  const [sacPick, setSacPick] = useState<string | null>(null);
  if (!forge) return null;
  const worn = forge.pieces.filter((p) => p.ref.from === 'slot');
  const bag = forge.pieces.filter((p) => p.ref.from === 'bag');
  const sel =
    forge.pieces.find((p) => refKey(p.ref) === selKey) ?? forge.pieces.find((p) => !p.missing) ?? forge.pieces[0] ?? null;
  const pick = (p: ForgePieceView) => {
    setSelKey(refKey(p.ref));
    setSacPick(null);
  };
  const options = sel?.sacrifice?.options ?? [];
  const sac = options.find((o) => sacKey(o.ref) === sacPick) ?? options[0] ?? null;
  const row = (label: string, list: ForgePieceView[]) =>
    list.length > 0 && (
      <div className="flex items-center gap-2 max-lg:landscape:flex-col max-lg:landscape:items-stretch max-lg:landscape:gap-0">
        <span className="w-[52px] shrink-0 text-[11px] text-muted">{label}</span>
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto px-[3px] pb-1 pt-[7px] max-lg:landscape:flex-wrap max-lg:landscape:overflow-visible">
          {list.map((p) => (
            <PieceButton key={refKey(p.ref)} piece={p} active={sel === p} onTap={() => pick(p)} />
          ))}
        </div>
      </div>
    );
  return (
    <Panel title={`Forja · ${forge.npcName}`} onClose={() => session.closeForge()} icon="ui_shield" wide scroll={false} fill>
      <div className="flex min-h-0 flex-1 flex-col gap-2 max-lg:landscape:flex-row" data-testid="forge-panel">
        {/* celular deitado: as peças ficam ao lado, para a receita ter a altura toda */}
        <div className="shrink-0 max-lg:landscape:w-[186px] max-lg:landscape:overflow-y-auto max-lg:landscape:overscroll-contain">
          {row('Em uso', worn)}
          {row('Mochila', bag)}
        </div>
        {!sel ? (
          <p className="frame-tooltip text-[12px] text-muted">
            Nenhuma peça para evoluir: você não tem equipamento Normal nem Raro. Peças Épicas já estão no máximo.
          </p>
        ) : (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain pr-1">
              <div className="frame-tooltip shrink-0">
                <div className="flex items-center gap-2">
                  <ItemIcon icon={sel.item.icon} size={36} />
                  <span className="text-[18px] text-gold-light">➜</span>
                  <span className="relative">
                    <span
                      className="pointer-events-none absolute -inset-[3px] rounded-sm"
                      style={{ boxShadow: `0 0 10px 2px ${QUALITY_COLOR[sel.next.quality ?? 'normal']}` }}
                    />
                    <ItemIcon icon={sel.next.icon} size={36} />
                  </span>
                  <div className="ml-1 min-w-0 flex-1 text-[13px] leading-tight">
                    <div className="truncate" style={qualityStyle(sel.item)}>
                      {sel.item.name}
                    </div>
                    <div className="truncate" style={qualityStyle(sel.next)} data-testid="forge-next">
                      {sel.next.name}
                    </div>
                  </div>
                </div>
                <StatCompare itemId={sel.next.itemId} against={sel.item} title="Depois de evoluir:" />
              </div>
              <Materials piece={sel} />
              <Sacrifice piece={sel} picked={sac ? sacKey(sac.ref) : null} onPick={setSacPick} />
              <p className="text-[11px] text-muted">
                Nunca falha. Os materiais saem da mochila e do banco; a peça continua onde está.
              </p>
            </div>
            <div className="frame-slot flex shrink-0 items-center gap-2 !border-[6px] p-1">
              <div className="text-[11px] leading-tight">
                <span className={`flex items-center gap-1 text-[14px] ${forge.money < sel.gold ? 'text-hp-light' : 'text-gold-light'}`}>
                  <ItemIcon icon="ui_coin" size={14} /> {sel.gold.toLocaleString('pt-BR')}
                </span>
                <span className="text-muted">você tem {forge.money.toLocaleString('pt-BR')}</span>
              </div>
              <PixelButton
                variant="gold"
                className="min-h-[46px] flex-1 text-[14px]"
                disabled={!!sel.missing}
                onClick={() => {
                  if (performance.now() - evolvedAt.current < 700) return;
                  if (!session.evolveGear(sel.ref, sac?.ref)) return;
                  evolvedAt.current = performance.now();
                  setSacPick(null);
                }}
                data-testid="forge-evolve"
              >
                {sel.missing ? MISSING_TEXT[sel.missing] : `Evoluir para ${sel.next.quality === 'epic' ? 'Épico' : 'Raro'}`}
              </PixelButton>
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}
