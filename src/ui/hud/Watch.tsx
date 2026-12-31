// Assistir outro personagem: a tela de quem só olha (sem controles) e o perfil dele, com a opção de assumir o controle.
import { EQUIP_SLOTS } from '../../domain/entities/definitions';
import { useSession, useSnap } from '../../integration/game-ui-bridge/hooks';
import type { HeroCloseUp } from '../../integration/game-ui-bridge/snapshot';
import { Bar, ItemIcon, Panel, PixelButton, SpriteFrame } from '../common/primitives';
import { useTap } from '../common/useTap';
import { qualityStyle } from '../inventory/ItemCell';
import { HudButton } from './Social';

const doing = (h: HeroCloseUp) => (h.dead ? 'morto, renascendo…' : h.activity);

/** Quadro de quem você assiste (no lugar do seu): tocar abre o perfil. */
function WatchedStatus({ h }: { h: HeroCloseUp }) {
  const session = useSession();
  const tap = useTap(() => session.openProfile(h.id));
  return (
    <button
      type="button"
      {...tap}
      aria-label={`Assistindo ${h.name}, nível ${h.level}: abrir perfil`}
      className="frame-dark pointer-events-auto flex w-[min(214px,calc(100vw-168px))] cursor-pointer items-center gap-[6px] !border-[9px] text-left active:brightness-125 sm:w-[270px]"
      data-testid="watch-status"
    >
      <div className="frame-slot flex h-[52px] w-[40px] shrink-0 items-end justify-center overflow-hidden !border-[5px]">
        <SpriteFrame sheet={h.vocation} scale={1.25} className="-mb-[2px]" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 text-[10px] leading-none text-gold-light">
          <ItemIcon icon="ui_eye" size={12} />
          ASSISTINDO
          {h.inPz && <span className="text-heal">PZ</span>}
        </div>
        <div className="mt-[3px] flex items-baseline gap-1 leading-none">
          {h.skull && <ItemIcon icon={`ui_skull_${h.skull}`} size={13} />}
          <b className="truncate text-[12px] text-[#8ff0b0] sm:text-[13px]">{h.name}</b>
          <span className="ml-auto shrink-0 text-[11px] font-bold text-gold-light">Nv {h.level}</span>
        </div>
        <Bar className="mt-[3px]" value={h.hp} max={h.maxHp} color="var(--color-hp)" label={`${h.hp}/${h.maxHp}`} height={10} />
        <Bar className="mt-[2px]" value={h.mana} max={h.maxMana} color="var(--color-mana)" label={`${h.mana}/${h.maxMana}`} height={10} />
      </div>
    </button>
  );
}

/** Tela de quem está assistindo: quem é, o que faz, passar para outro, abrir o perfil e voltar. */
export function WatchHud() {
  const session = useSession();
  const h = useSnap((s) => s.watched);
  const me = useSnap((s) => ({ name: s.player.name, hp: s.player.hp, maxHp: s.player.maxHp }));
  // na mesma ordem da lista de online
  const ids = useSnap((s) =>
    [...s.heroes]
      .sort((a, b) => b.level - a.level || a.name.localeCompare(b.name, 'pt-BR'))
      .map((x) => x.id)
      .join('|'),
  ).split('|');
  if (!h) return null;
  const step = (by: number) => {
    const next = ids[(ids.indexOf(h.id) + by + ids.length) % ids.length];
    if (next) session.watch(next);
  };
  return (
    <div data-testid="watch-hud">
      <div className="safe-top safe-x absolute left-0 right-0 top-0 flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col items-start gap-1">
          <WatchedStatus h={h} />
          <div
            className="max-w-[min(270px,calc(100vw-168px))] rounded-sm bg-[#120d18]/80 px-2 py-1 text-[11px] leading-snug text-parchment"
            data-testid="watch-activity"
          >
            <span className="block first-letter:uppercase">{doing(h)}</span>
            <span className="block text-[10px] text-muted">{h.region}</span>
          </div>
        </div>
        <div className="pointer-events-auto flex gap-1">
          {ids.length > 1 && (
            <>
              <PixelButton className="h-10 w-10 !border-[7px] text-[16px]" ariaLabel="Assistir o anterior" title="Assistir o anterior" onClick={() => step(-1)} data-testid="watch-prev">
                ‹
              </PixelButton>
              <PixelButton className="h-10 w-10 !border-[7px] text-[16px]" ariaLabel="Assistir o próximo" title="Assistir o próximo" onClick={() => step(1)} data-testid="watch-next">
                ›
              </PixelButton>
            </>
          )}
          <HudButton icon="ui_players" label="Personagens online" hotkey="O" onClick={() => session.setPanel('players')} testId="btn-players" />
        </div>
      </div>
      <div className="absolute bottom-[calc(12px+env(safe-area-inset-bottom))] left-0 right-0 flex justify-center px-2">
        <div className="pointer-events-auto flex w-full max-w-[380px] gap-2">
          <PixelButton className="min-h-[46px] min-w-0 flex-1 text-[13px]" onClick={() => session.stopWatching()} data-testid="watch-stop">
            <span className="block truncate">Voltar a {me.name}</span>
            <Bar className="mt-[2px]" value={me.hp} max={me.maxHp} color="var(--color-hp)" height={4} />
          </PixelButton>
          <PixelButton variant="gold" className="min-h-[46px] flex-1 text-[13px]" onClick={() => session.openProfile(h.id)} data-testid="watch-profile">
            Perfil e controlar
          </PixelButton>
        </div>
      </div>
    </div>
  );
}

/** Perfil de um personagem online: como ele está, o que veste e o botão para assumir o controle. */
export function ProfilePanel() {
  const session = useSession();
  const h = useSnap((s) => s.profile);
  const me = useSnap((s) => s.player.name);
  const watchedId = useSnap((s) => s.watched?.id ?? null);
  const myselfDead = useSnap((s) => s.player.dead);
  if (!h) return null;
  const row = (k: string, v: string | number) => (
    <div className="flex justify-between gap-3 border-b border-dusk py-[3px] text-[13px]">
      <span className="shrink-0 text-muted">{k}</span>
      <span className="min-w-0 text-right">{v}</span>
    </div>
  );
  return (
    <Panel title="Perfil" icon="ui_eye" onClose={() => session.closeProfile()}>
      <div data-testid="profile-panel">
        <div className="flex gap-3">
          <div className="frame-slot flex h-[96px] w-[76px] shrink-0 items-end justify-center !border-[6px]">
            <SpriteFrame sheet={h.vocation} scale={2.6} walk />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 text-lg text-gold-light">
              {h.skull && <ItemIcon icon={`ui_skull_${h.skull}`} size={16} />}
              <span className="truncate" data-testid="profile-name">{h.name}</span>
            </div>
            <div className="text-[13px]" style={{ color: h.vocationColor }}>
              {h.vocationName} · Nível {h.level}
            </div>
            <Bar className="mt-1" value={h.hp} max={h.maxHp} color="var(--color-hp)" label={`${h.hp}/${h.maxHp}`} height={11} />
            <Bar className="mt-[2px]" value={h.mana} max={h.maxMana} color="var(--color-mana)" label={`${h.mana}/${h.maxMana}`} height={11} />
            <Bar className="mt-[2px]" value={h.xpPct} max={1} color="var(--color-xp)" label={`XP ${Math.floor(h.xpPct * 100)}%`} height={11} />
          </div>
        </div>

        <PixelButton
          variant="gold"
          className="mt-3 min-h-[46px] w-full text-[15px]"
          disabled={h.dead}
          onClick={() => session.controlCharacter(h.id)}
          data-testid="profile-control"
        >
          {h.dead ? 'Espere ele renascer para controlar' : 'Controlar personagem'}
        </PixelButton>
        <p className="mt-1 text-[12px] leading-snug text-muted">
          Você joga com {h.name} como se tivesse entrado com esse personagem. {me} continua no mundo com a IA, de onde
          está agora.
        </p>
        <div className="mt-2 flex gap-2">
          {watchedId === h.id ? (
            <PixelButton className="min-h-[40px] flex-1 text-[13px]" onClick={() => session.stopWatching()} data-testid="profile-stop">
              Parar de assistir
            </PixelButton>
          ) : (
            <PixelButton className="min-h-[40px] flex-1 text-[13px]" disabled={myselfDead} onClick={() => session.watch(h.id)} data-testid="profile-watch">
              Assistir
            </PixelButton>
          )}
        </div>

        <h3 className="mb-1 mt-3 text-[13px] text-gold">Agora</h3>
        {row('Fazendo', doing(h))}
        {h.target && row('Atacando', h.target)}
        {row('Lugar', h.region)}
        {row('Personalidade', h.persona)}

        <h3 className="mb-1 mt-3 text-[13px] text-gold">Equipamento</h3>
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2" data-testid="profile-equipment">
          {EQUIP_SLOTS.map((slot) => {
            const item = h.equipment[slot];
            return (
              item && (
                <div key={slot} className="flex items-center gap-2 border-b border-dusk py-[3px] text-[13px]">
                  <ItemIcon icon={item.icon} size={22} />
                  <span className="min-w-0 truncate" style={qualityStyle(item)}>
                    {item.name}
                  </span>
                </div>
              )
            );
          })}
        </div>

        <h3 className="mb-1 mt-3 text-[13px] text-gold">Histórico</h3>
        {row('Ouro na mochila', h.gold.toLocaleString('pt-BR'))}
        {row('XP para o próximo nível', h.xpToNext.toLocaleString('pt-BR'))}
        {row('Monstros derrotados', h.kills.toLocaleString('pt-BR'))}
        {row('Mortes', h.deaths)}
      </div>
    </Panel>
  );
}
