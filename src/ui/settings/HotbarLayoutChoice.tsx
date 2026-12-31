// Escolha do formato dos atalhos no celular, com um desenho de cada um.
import { setPrefs, type GridSize, type HotbarLayout } from '../../integration/game-ui-bridge/prefs';
import { usePrefs } from '../../integration/game-ui-bridge/hooks';
import { GRID_SPECS } from '../hud/gridGeometry';
import { ARC_BOX, ARC_SPOTS } from '../hud/arcGeometry';

const OPTIONS: { id: HotbarLayout; name: string; text: string }[] = [
  { id: 'grid', name: 'Grade', text: 'Nove botões iguais, numerados' },
  { id: 'arc', name: 'Arco do polegar', text: 'Botões maiores em volta do dedo' },
];

const SIZES: { id: GridSize; name: string }[] = [
  { id: 'large', name: 'Grande' },
  { id: 'medium', name: 'Médio' },
  { id: 'small', name: 'Pequeno' },
];

const VIEW = 56;
function Preview({ id, size }: { id: HotbarLayout; size: GridSize }) {
  const { slot, gap } = GRID_SPECS[size];
  const at = (n: number) => ARC_BOX - 7 - slot / 2 - (2 - n) * (slot + gap);
  const dots =
    id === 'arc'
      ? ARC_SPOTS.map((s) => ({ x: ARC_BOX - s.right, y: ARC_BOX - s.bottom, r: s.size / 2 }))
      : Array.from({ length: 9 }, (_, i) => ({ x: at(i % 3), y: at(Math.floor(i / 3)), r: slot / 2 }));
  return (
    <svg viewBox={`0 0 ${ARC_BOX} ${ARC_BOX}`} width={VIEW} height={VIEW} aria-hidden className="shrink-0">
      {dots.map((d, i) => {
        const fill = i === 7 ? '#e0564a' : i === 8 ? '#4d8fe0' : i === 0 ? '#e0b03a' : '#7b6a9a';
        return id === 'arc' ? <circle key={i} cx={d.x} cy={d.y} r={d.r} fill={fill} /> : <rect key={i} x={d.x - d.r} y={d.y - d.r} width={d.r * 2} height={d.r * 2} fill={fill} />;
      })}
    </svg>
  );
}

export function HotbarLayoutChoice() {
  const { hotbarLayout, gridSize } = usePrefs();
  return (
    <>
      <div className="grid grid-cols-2 gap-2 py-1" role="radiogroup" aria-label="Formato dos atalhos" data-testid="hotbar-layouts">
        {OPTIONS.map((o) => {
          const on = hotbarLayout === o.id;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setPrefs({ hotbarLayout: o.id })}
              className={`flex min-h-[72px] items-center gap-2 rounded-sm border-2 p-1 text-left ${on ? 'border-gold bg-gold/15' : 'border-[#4a3d5e] bg-black/20'}`}
              data-testid={`hotbar-layout-${o.id}`}
            >
              <Preview id={o.id} size={gridSize} />
              <span className="min-w-0 flex-1 leading-tight">
                <span className={`block text-[13px] ${on ? 'text-gold-light' : 'text-parchment'}`}>{o.name}</span>
                <span className="block text-[11px] font-normal text-muted">{o.text}</span>
              </span>
            </button>
          );
        })}
      </div>
      {hotbarLayout === 'grid' && (
        <div className="flex items-center gap-1 pb-2" role="radiogroup" aria-label="Tamanho da grade" data-testid="grid-sizes">
          <span className="mr-1 text-[12px] text-muted">Tamanho</span>
          {SIZES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={gridSize === s.id}
              className={`${gridSize === s.id ? 'btn-gold' : 'btn-pixel'} min-h-[40px] flex-1 !border-[6px] px-1 text-[12px]`}
              onClick={() => setPrefs({ gridSize: s.id })}
              data-testid={`grid-size-${s.id}`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
