// Bestiário: quem são as criaturas, do que têm medo, o que largam e onde vivem.
// No celular é uma tela por vez (lista → criatura); no desktop e no celular deitado, lista e criatura lado a lado.
import { useEffect, useMemo, useRef, useState } from 'react';
import { GAME_DATA } from '../../data';
import { SHEETS } from '../../assets';
import type { MonsterDef } from '../../domain/entities/definitions';
import { bestiary, elementTable } from '../../domain/rules/bestiary';
import { QUALITY_DROP } from '../../domain/rules/loot';
import { ELEMENT_COLOR, ELEMENT_LABEL } from '../../domain/value-objects/element';
import { useLocal, useSession, useSnap } from '../../integration/game-ui-bridge/hooks';
import { ItemIcon, Panel, PixelButton, SpriteFrame, TapButton } from '../common/primitives';

const ALL = bestiary(GAME_DATA);
const MAX_LEVEL_MONSTER = Math.max(...ALL.map((m) => m.level ?? 1));

type Filter = 'level' | 'all' | 'hunted' | 'boss';
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'level', label: 'Meu nível' },
  { id: 'all', label: 'Todas' },
  { id: 'hunted', label: 'Já venci' },
  { id: 'boss', label: 'Chefes' },
];

const fold = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Criaturas perto do nível de quem joga (acima do topo do mundo, as mais fortes). */
const nearLevel = (m: MonsterDef, level: number) => {
  const l = Math.min(level, MAX_LEVEL_MONSTER);
  const reach = Math.max(5, l * 0.2);
  return Math.abs((m.level ?? 1) - l) <= reach;
};

/** Desenho da criatura encaixado num quadrado, seja qual for o tamanho da folha. */
function Portrait({ monster, box, walk = false }: { monster: MonsterDef; box: number; walk?: boolean }) {
  const info = SHEETS.find((s) => s.key === monster.sprite);
  const fit = info ? Math.min(box / info.frameWidth, box / info.frameHeight) : 1;
  return (
    <span className="flex shrink-0 items-center justify-center overflow-hidden" style={{ width: box, height: box }}>
      <SpriteFrame sheet={monster.sprite} scale={fit} walk={walk} />
    </span>
  );
}

/** Bônus ou perda de dano por elemento, só o que foge do normal. */
function Weakness({ monster, short = false }: { monster: MonsterDef; short?: boolean }) {
  const table = elementTable(monster);
  const weak = table.filter((e) => e.factor > 1);
  const strong = table.filter((e) => e.factor < 1).reverse();
  const chip = (e: { element: keyof typeof ELEMENT_LABEL; factor: number }) => (
    <span key={e.element} className="whitespace-nowrap" style={{ color: ELEMENT_COLOR[e.element] }}>
      {ELEMENT_LABEL[e.element]} {e.factor > 1 ? '+' : '−'}
      {Math.round(Math.abs(e.factor - 1) * 100)}%
    </span>
  );
  if (short)
    return weak[0] ? (
      <span style={{ color: ELEMENT_COLOR[weak[0].element] }}>fraca a {ELEMENT_LABEL[weak[0].element].toLowerCase()}</span>
    ) : (
      <span className="text-muted">sem fraqueza</span>
    );
  return (
    <div className="grid grid-cols-2 gap-1 text-[12px]" data-testid="bestiary-weakness">
      <div className="frame-slot !border-[5px] px-1">
        <div className="text-heal">▲ Leva mais dano de</div>
        <div className="flex flex-wrap gap-x-2">{weak.length ? weak.map(chip) : <span className="text-muted">nenhum elemento</span>}</div>
      </div>
      <div className="frame-slot !border-[5px] px-1">
        <div className="text-hp-light">▼ Resiste a</div>
        <div className="flex flex-wrap gap-x-2">{strong.length ? strong.map(chip) : <span className="text-muted">nenhum elemento</span>}</div>
      </div>
    </div>
  );
}

/** Chance em linguagem de jogador: "35%" ou "1 em 400". */
export function chanceText(p: number): string {
  if (p >= 0.995) return 'sempre';
  if (p >= 0.01) return `${Math.round(p * 100)}%`;
  return `1 em ${Math.round(1 / p).toLocaleString('pt-BR')}`;
}

function Loot({ monster }: { monster: MonsterDef }) {
  const [all, setAll] = useState(false);
  const loot = useMemo(
    () =>
      [...monster.loot]
        .map((l) => ({ ...l, def: GAME_DATA.items[l.itemId]! }))
        .filter((l) => l.def)
        .sort((a, b) => b.chance - a.chance),
    [monster],
  );
  const odds = monster.elite ? QUALITY_DROP.elite : QUALITY_DROP.normal;
  const shown = all ? loot : loot.slice(0, 8);
  const g = monster.gold;
  return (
    <div data-testid="bestiary-loot">
      <div className="mb-1 text-[13px] text-gold-light">O que larga</div>
      <div className="grid grid-cols-1 gap-[3px] sm:grid-cols-2">
        {g.max > 0 && (
          <div className="frame-slot flex items-center gap-2 !border-[4px] px-1 text-[12px]">
            <ItemIcon icon="ui_coin" size={22} />
            <span className="min-w-0 flex-1 truncate">
              {g.min} a {g.max} de ouro
            </span>
            <span className="text-muted">{chanceText(g.chance)}</span>
          </div>
        )}
        {shown.map((l) => (
          <div key={l.itemId} className="frame-slot flex items-center gap-2 !border-[4px] px-1 text-[12px]">
            <ItemIcon icon={l.def.icon} size={22} />
            <span className="min-w-0 flex-1 truncate">
              {l.def.name}
              {l.max > 1 ? ` ×${l.min === l.max ? l.max : `${l.min} a ${l.max}`}` : ''}
              {l.def.type === 'loot' && <span className="text-heal"> · forja</span>}
              {l.def.slot && <span className="text-muted"> · nv {l.def.minLevel ?? 1}</span>}
            </span>
            <span className="text-muted">{chanceText(l.chance)}</span>
          </div>
        ))}
      </div>
      {loot.length > shown.length && (
        <PixelButton className="mt-1 w-full !border-[5px] text-[12px]" onClick={() => setAll(true)} data-testid="bestiary-more">
          Mostrar mais {loot.length - shown.length} itens
        </PixelButton>
      )}
      {loot.some((l) => l.def.slot) && (
        <p className="mt-1 text-[11px] text-muted">
          Cada equipamento que cai tem {Math.round(odds.rare * 100)}% de chance de vir Raro e {odds.epic * 100}% de vir Épico.
        </p>
      )}
    </div>
  );
}

function Places({ monster, onGo }: { monster: MonsterDef; onGo: () => void }) {
  const session = useSession();
  const places = useMemo(() => session.monsterPlaces(monster.id), [session, monster]);
  if (!places.length) return null;
  return (
    <div>
      <div className="mb-1 text-[13px] text-gold-light">Onde vive</div>
      <div className="flex flex-col gap-1">
        {places.slice(0, 3).map((p) => (
          <div key={p.region} className="frame-slot flex items-center gap-2 !border-[5px] px-1 text-[12px]">
            <span className="min-w-0 flex-1">
              {p.region} <span className="text-muted">· a {p.distance} passos</span>
            </span>
            <PixelButton
              className="min-h-[38px] !border-[5px] px-2 text-[12px]"
              onClick={() => session.travelTo(p.x, p.y) && onGo()}
              data-testid="bestiary-go"
            >
              Ir até lá
            </PixelButton>
          </div>
        ))}
      </div>
    </div>
  );
}

function Creature({ monster, kills, onGo }: { monster: MonsterDef; kills: number; onGo: () => void }) {
  const level = useSnap((s) => s.player.level);
  const lv = monster.level ?? 1;
  const gap = lv - level;
  const danger =
    gap >= 8 ? { t: 'muito acima do seu nível', c: 'text-hp-light' } : gap >= 3 ? { t: 'acima do seu nível', c: 'text-gold' } : gap <= -15 ? { t: 'fraca para você', c: 'text-muted' } : { t: 'boa para o seu nível', c: 'text-heal' };
  const a = monster.attack;
  return (
    <div className="flex flex-col gap-2" data-testid={`bestiary-creature-${monster.id}`}>
      <div className="frame-tooltip flex items-center gap-3">
        <Portrait monster={monster} box={88} walk />
        <div className="min-w-0 flex-1">
          <div className="text-[15px] leading-tight text-gold-light">
            {monster.name}
            {monster.elite && <span className="ml-1 text-[11px] text-hp-light">CHEFE</span>}
          </div>
          <div className="text-[12px]">
            Nível {lv} <span className={danger.c}>· {danger.t}</span>
          </div>
          <div className="text-[11px] leading-snug text-muted">{monster.description}</div>
          <div className="text-[11px] text-parchment">
            {kills ? `Você já venceu ${kills.toLocaleString('pt-BR')}` : 'Você ainda não venceu nenhuma'}
          </div>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-1 text-center text-[11px]">
        {(
          [
            ['Vida', monster.health.toLocaleString('pt-BR')],
            ['XP', monster.experience.toLocaleString('pt-BR')],
            ['Golpe', `${a.min} a ${a.max}`],
            ['Alcance', a.range > 1 ? `${a.range} casas` : 'corpo'],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="frame-slot !border-[4px]">
            <div className="text-muted">{k}</div>
            <div className="truncate text-[12px]" style={k === 'Golpe' ? { color: ELEMENT_COLOR[a.element] } : undefined}>
              {v}
            </div>
          </div>
        ))}
      </div>
      <Weakness monster={monster} />
      <Places monster={monster} onGo={onGo} />
      <Loot key={monster.id} monster={monster} />
    </div>
  );
}

export function BestiaryPanel({ onClose }: { onClose: () => void }) {
  const session = useSession();
  const asked = useLocal((s) => s.bestiaryId);
  const level = useSnap((s) => s.player.level);
  const kills = useSnap((s) => s.player.killsBySpecies);
  const [selId, setSelId] = useState<string | null>(asked);
  const [filter, setFilter] = useState<Filter>('level');
  const [query, setQuery] = useState('');
  useEffect(() => setSelId(asked), [asked]);
  const sel = selId ? (GAME_DATA.monsters[selId] ?? null) : null;
  const q = fold(query.trim());
  const list = ALL.filter((m) =>
    q
      ? fold(m.name).includes(q) || m.loot.some((l) => fold(GAME_DATA.items[l.itemId]?.name ?? '').includes(q))
      : filter === 'all' || (filter === 'level' ? nearLevel(m, level) : filter === 'boss' ? !!m.elite : !!kills[m.id]),
  );
  const seen = ALL.filter((m) => kills[m.id]).length;
  // a criatura aberta começa do topo
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 }); // (sem devolver: no Chrome novo o scrollTo retorna uma promessa)
  }, [selId]);
  const goAway = () => {
    session.closeForge();
    onClose();
  };
  return (
    <Panel title="Bestiário" onClose={onClose} icon="item_bear_claw" wide scroll={false} fill>
      <div className="flex min-h-0 flex-1 gap-2" data-testid="bestiary-panel">
        <div className={`min-h-0 min-w-0 flex-1 flex-col gap-2 ${sel ? 'hidden max-lg:landscape:flex lg:flex' : 'flex'}`}>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Criatura ou item que ela larga"
            aria-label="Buscar criatura ou item"
            autoComplete="off"
            className="frame-slot shrink-0 !border-[5px] bg-transparent px-2 py-1 text-[16px] text-parchment outline-none placeholder:text-muted"
            data-testid="bestiary-search"
          />
          {!q && (
            <div className="flex shrink-0 gap-1 overflow-x-auto">
              {FILTERS.map((f) => (
                <TapButton
                  key={f.id}
                  onTap={() => setFilter(f.id)}
                  aria-pressed={filter === f.id}
                  className={`min-h-[36px] shrink-0 rounded-sm border-2 px-2 text-[12px] ${filter === f.id ? 'border-gold bg-[#3a2a12] text-gold-light' : 'border-[#4a3a2a] text-muted'}`}
                  data-testid={`bestiary-filter-${f.id}`}
                >
                  {f.label}
                </TapButton>
              ))}
              <span className="ml-auto self-center whitespace-nowrap text-[11px] text-muted">
                {seen}/{ALL.length}<span className="max-lg:landscape:hidden"> vencidas</span>
              </span>
            </div>
          )}
          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain pr-1" data-testid="bestiary-list">
            {list.map((m) => (
              <TapButton
                key={m.id}
                onTap={() => setSelId(m.id)}
                aria-pressed={selId === m.id}
                className={`frame-slot flex shrink-0 items-center gap-2 !border-[6px] px-1 text-left ${selId === m.id ? 'outline-2 outline-gold-light' : ''}`}
                data-testid={`bestiary-${m.id}`}
              >
                <Portrait monster={m} box={40} />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[13px]">
                    {m.name}
                    {m.elite && <span className="ml-1 text-[10px] text-hp-light">CHEFE</span>}
                  </span>
                  <span className="block text-[11px]">
                    <span className="text-muted">nv {m.level ?? 1} · </span>
                    <Weakness monster={m} short />
                  </span>
                </span>
                {kills[m.id] ? <span className="text-[11px] text-muted">×{kills[m.id]}</span> : null}
              </TapButton>
            ))}
            {!list.length && (
              <p className="frame-tooltip text-[12px] text-muted">
                {filter === 'hunted' && !q ? 'Você ainda não venceu nenhuma criatura desde que o bestiário existe.' : 'Nada encontrado.'}
              </p>
            )}
          </div>
        </div>
        {sel ? (
          <div className="flex min-h-0 min-w-0 flex-[1.3] flex-col gap-2">
            <PixelButton
              className="shrink-0 self-start !border-[6px] px-2 text-[12px] lg:hidden max-lg:landscape:hidden"
              onClick={() => setSelId(null)}
              data-testid="bestiary-back"
            >
              ‹ Todas as criaturas
            </PixelButton>
            <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
              <Creature monster={sel} kills={kills[sel.id] ?? 0} onGo={goAway} />
            </div>
          </div>
        ) : (
          <p className="frame-tooltip hidden flex-[1.3] self-start text-[12px] text-muted max-lg:landscape:block lg:block">
            Escolha uma criatura para ver fraquezas, o que ela larga e onde vive.
          </p>
        )}
      </div>
    </Panel>
  );
}
