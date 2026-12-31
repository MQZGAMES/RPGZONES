// Página de um item no bestiário: onde conseguir (lojas, criaturas, forja, mercado), como melhorar na forja e, se for
// material, em que peças ele entra. Tudo que aparece é tocável: a criatura e o material abrem a própria página.
import { useMemo } from 'react';
import { GAME_DATA } from '../../data';
import { QUALITY_LABEL, type ItemDef } from '../../domain/entities/definitions';
import { evolveRecipe } from '../../domain/rules/evolve';
import { baseIdOf, forgeNpc, itemDrops, itemSellers, materialUses, qualityFamily, type ItemDrop } from '../../domain/rules/itemGuide';
import { shortStats } from '../../domain/rules/marketCatalog';
import { useSession, useSnap } from '../../integration/game-ui-bridge/hooks';
import { ItemIcon, PixelButton, TapButton } from '../common/primitives';
import { StatCompare } from '../inventory/compare';
import { qualityStyle } from '../inventory/ItemCell';
import { useState } from 'react';
import { chanceText, levelTone, Portrait, Section, type OpenPage } from './bestiaryUi';

const FORGE = forgeNpc(GAME_DATA);
const vocName = (def: ItemDef) =>
  def.vocations ? def.vocations.map((v) => GAME_DATA.vocations[v].name).join(', ') : 'todas as vocações';

function GoButton({ go, onGo, testId }: { go: () => boolean; onGo: () => void; testId: string }) {
  return (
    <PixelButton
      className="min-h-[40px] shrink-0 whitespace-nowrap !border-[5px] px-2 text-[12px]"
      onClick={() => go() && onGo()}
      data-testid={testId}
    >
      Ir até lá
    </PixelButton>
  );
}

/** Criaturas que largam o item: primeiro as que você já encara, da maior para a menor chance. */
function Droppers({ drops, open, onGo }: { drops: ItemDrop[]; open: OpenPage; onGo: () => void }) {
  const session = useSession();
  const level = useSnap((s) => s.player.level);
  const [all, setAll] = useState(false);
  const sorted = useMemo(() => {
    const hard = (d: ItemDrop) => ((d.monster.level ?? 1) > level + 3 ? 1 : 0);
    return [...drops].sort((a, b) => hard(a) - hard(b) || b.chance - a.chance);
  }, [drops, level]);
  const shown = all ? sorted : sorted.slice(0, 5);
  return (
    <div className="flex flex-col gap-1" data-testid="guide-drops">
      {shown.map(({ monster: m, chance }) => (
        <div key={m.id} className="frame-slot flex items-center gap-1 !border-[5px] px-1">
          <TapButton
            onTap={() => open({ kind: 'creature', id: m.id })}
            className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 text-left"
            data-testid={`guide-from-${m.id}`}
          >
            <Portrait monster={m} box={36} />
            <span className="min-w-0 leading-tight">
              <span className="block truncate text-[13px]">
                {m.name}
                {m.elite && <span className="ml-1 text-[10px] text-hp-light">CHEFE</span>}
              </span>
              <span className="block text-[11px] text-muted">
                <span className={levelTone(m.level ?? 1, level)}>nv {m.level ?? 1}</span> · chance {chanceText(chance)}
              </span>
            </span>
          </TapButton>
          <GoButton go={() => session.travelToMonster(m.id)} onGo={onGo} testId={`guide-go-${m.id}`} />
        </div>
      ))}
      {sorted.length > shown.length && (
        <PixelButton className="w-full !border-[5px] text-[12px]" onClick={() => setAll(true)} data-testid="guide-more">
          Mostrar mais {sorted.length - shown.length} criaturas
        </PixelButton>
      )}
    </div>
  );
}

function Where({ def, open, onGo }: { def: ItemDef; open: OpenPage; onGo: () => void }) {
  const session = useSession();
  const drops = useMemo(() => itemDrops(GAME_DATA, def.id), [def]);
  const sellers = useMemo(() => itemSellers(GAME_DATA, def.id), [def]);
  const family = qualityFamily(GAME_DATA, def.id);
  const below = def.quality && def.quality !== 'normal' ? family[family.findIndex((d) => d.id === def.id) - 1] : undefined;
  const conjured = Object.values(GAME_DATA.spells).find((s) => s.conjure?.itemId === def.id);
  const { item } = session.itemInfo(def.id);
  return (
    <Section title={def.type === 'loot' ? 'Quem larga' : 'Onde conseguir'}>
      <div className="flex flex-col gap-1 text-[12px]" data-testid="guide-where">
        {sellers.map((s) => (
          <div key={s.npcId} className="frame-slot flex items-center gap-2 !border-[5px] px-1">
            <ItemIcon icon="ui_coin" size={26} />
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-[13px]">{s.npcName}</span>
              <span className="block text-[11px] text-gold-light">vende por {s.price.toLocaleString('pt-BR')} de ouro</span>
            </span>
            <GoButton go={() => session.travelToNpc(s.npcId)} onGo={onGo} testId={`guide-shop-${s.npcId}`} />
          </div>
        ))}
        {item.market && (
          <div className="frame-slot !border-[5px] px-1 py-1 text-mana-light">
            Mercado de Pedraluz: a partir de {item.market.price.toLocaleString('pt-BR')} de ouro ({item.market.listings}{' '}
            {item.market.listings > 1 ? 'anúncios' : 'anúncio'})
          </div>
        )}
        {below && (
          <TapButton
            onTap={() => open({ kind: 'item', id: below.id })}
            className="frame-slot min-h-[40px] !border-[5px] px-1 text-left"
            data-testid="guide-from-forge"
          >
            Na forja: evolua a versão {QUALITY_LABEL[below.quality!]} <span className="text-mana-light">(ver receita)</span>
          </TapButton>
        )}
        {conjured && (
          <div className="frame-slot !border-[5px] px-1 py-1 text-muted">
            {conjured.vocations.map((v) => GAME_DATA.vocations[v].name).join(', ')} nv {conjured.minLevel} cria com magia (
            {conjured.manaCost} de mana)
          </div>
        )}
        {drops.length > 0 && <Droppers key={def.id} drops={drops} open={open} onGo={onGo} />}
        {!drops.length && !sellers.length && !below && !conjured && (
          <p className="text-muted">Nenhuma criatura larga e nenhuma loja vende. Procure no mercado.</p>
        )}
      </div>
    </Section>
  );
}

function Improve({ def, open, onGo }: { def: ItemDef; open: OpenPage; onGo: () => void }) {
  const session = useSession();
  // (o que você tem muda enquanto a página está aberta)
  useSnap((s) => s.inventory);
  const recipe = evolveRecipe(GAME_DATA, def.id);
  if (!recipe)
    return def.quality === 'epic' ? (
      <Section title="Como melhorar">
        <p className="text-[12px] text-muted">Já está no máximo: Épica é a melhor qualidade.</p>
      </Section>
    ) : null;
  const next = GAME_DATA.items[recipe.to]!;
  return (
    <Section title={`Como melhorar para ${QUALITY_LABEL[next.quality!]}`}>
      <div className="flex flex-col gap-1 text-[12px]" data-testid="guide-improve">
        {recipe.materials.map((m) => {
          const mat = GAME_DATA.items[m.itemId]!;
          const have = session.itemInfo(m.itemId).owned;
          return (
            <TapButton
              key={m.itemId}
              onTap={() => open({ kind: 'item', id: m.itemId })}
              className="frame-slot flex min-h-[44px] items-center gap-2 !border-[5px] px-1 text-left"
              data-testid={`guide-mat-${m.itemId}`}
            >
              <ItemIcon icon={mat.icon} size={28} />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block truncate text-[13px]">{mat.name}</span>
                <span className="block text-[11px] text-mana-light">ver quem larga</span>
              </span>
              <b className={have >= m.count ? 'text-heal' : 'text-hp-light'}>
                {have}/{m.count}
              </b>
            </TapButton>
          );
        })}
        {recipe.sacrificeLevel !== null && (
          <div className="frame-slot !border-[5px] px-1 py-1">1 peça Rara de nível {recipe.sacrificeLevel} ou mais (ela é consumida)</div>
        )}
        <div className="frame-slot flex items-center gap-2 !border-[5px] px-1">
          <ItemIcon icon="ui_coin" size={26} />
          <span className="min-w-0 flex-1 text-gold-light">{recipe.gold.toLocaleString('pt-BR')} de ouro, no ferreiro. Nunca falha.</span>
          {FORGE && <GoButton go={() => session.travelToNpc(FORGE.id)} onGo={onGo} testId="guide-go-forge" />}
        </div>
        <StatCompare itemId={next.id} against={{ itemId: def.id, name: def.name }} title="Depois de evoluir:" />
      </div>
    </Section>
  );
}

/** Peças que pedem este material na forja: as mais perto do seu nível primeiro. */
function Uses({ def, open }: { def: ItemDef; open: OpenPage }) {
  const level = useSnap((s) => s.player.level);
  const vocation = useSnap((s) => s.player.vocation);
  const [all, setAll] = useState(false);
  const uses = useMemo(() => {
    const rank = (id: string) => {
      const d = GAME_DATA.items[id]!;
      return (d.vocations && !d.vocations.includes(vocation) ? 1000 : 0) + Math.abs((d.minLevel ?? 1) - level);
    };
    return [...materialUses(GAME_DATA, def.id)].sort((a, b) => rank(a.recipe.from) - rank(b.recipe.from));
  }, [def, level, vocation]);
  if (!uses.length) return null;
  const shown = all ? uses : uses.slice(0, 5);
  return (
    <Section title="Para que serve na forja">
      <div className="flex flex-col gap-1 text-[12px]" data-testid="guide-uses">
        {shown.map(({ recipe, count }) => {
          const to = GAME_DATA.items[recipe.to]!;
          return (
            <TapButton
              key={recipe.to}
              onTap={() => open({ kind: 'item', id: recipe.from })}
              className="frame-slot flex min-h-[40px] items-center gap-2 !border-[5px] px-1 text-left"
              data-testid={`guide-use-${recipe.to}`}
            >
              <ItemIcon icon={to.icon} size={26} />
              <span className="min-w-0 flex-1 truncate" style={qualityStyle({ quality: to.quality ?? null })}>
                {to.name}
              </span>
              <span className="shrink-0 text-muted">
                nv {to.minLevel ?? 1} · usa {count}
              </span>
            </TapButton>
          );
        })}
        {uses.length > shown.length && (
          <PixelButton className="w-full !border-[5px] text-[12px]" onClick={() => setAll(true)}>
            Mostrar mais {uses.length - shown.length} peças
          </PixelButton>
        )}
      </div>
    </Section>
  );
}

export function ItemPage({ itemId, open, swap, onGo }: { itemId: string; open: OpenPage; swap: (id: string) => void; onGo: () => void }) {
  const session = useSession();
  const equipment = useSnap((s) => s.equipment);
  useSnap((s) => s.inventory);
  const def = GAME_DATA.items[itemId]!;
  const family = qualityFamily(GAME_DATA, itemId);
  const { item, owned } = session.itemInfo(itemId);
  const worn = def.slot ? equipment[def.slot] : null;
  return (
    <div className="flex flex-col gap-2" data-testid={`guide-item-${itemId}`}>
      <div className="frame-tooltip">
        <div className="flex items-center gap-3">
          <ItemIcon icon={def.icon} size={52} />
          <div className="min-w-0 flex-1 leading-snug">
            <div className="text-[15px] leading-tight" style={qualityStyle(item)}>
              {GAME_DATA.items[baseIdOf(def)]!.name}
            </div>
            <div className="text-[12px]">
              {def.slot || def.type === 'potion' ? `Nível ${def.minLevel ?? 1} · ${vocName(def)}` : 'Material de criatura'}
            </div>
            {def.type !== 'loot' && <div className="text-[12px] text-gold-light">{shortStats(def)}</div>}
            <div className="text-[11px] text-muted">{def.description}</div>
            <div className="text-[11px]">
              Você tem {owned.toLocaleString('pt-BR')}
              {item.npcSell && ` · a loja paga ${item.npcSell.price.toLocaleString('pt-BR')}`}
            </div>
          </div>
        </div>
        {family.length > 1 && (
          <div className="mt-2 grid grid-cols-3 gap-1" role="group" aria-label="Qualidade">
            {family.map((d) => (
              <TapButton
                key={d.id}
                onTap={() => swap(d.id)}
                aria-pressed={d.id === itemId}
                className={`min-h-[38px] rounded-sm border-2 text-[12px] ${d.id === itemId ? 'border-gold bg-[#3a2a12]' : 'border-[#4a3a2a]'}`}
                style={qualityStyle({ quality: d.quality ?? null })}
                data-testid={`guide-quality-${d.quality}`}
              >
                {QUALITY_LABEL[d.quality!]}
              </TapButton>
            ))}
          </div>
        )}
        {def.slot && item.canEquipNow && <StatCompare itemId={itemId} against={worn ?? null} />}
      </div>
      <Where def={def} open={open} onGo={onGo} />
      <Improve def={def} open={open} onGo={onGo} />
      {def.type === 'loot' && <Uses key={itemId} def={def} open={open} />}
    </div>
  );
}
