// Composição do HUD sobre o canvas. Layout próprio para toque (celular) e para desktop.
import { useLocal, usePrefs, useSession } from '../../integration/game-ui-bridge/hooks';
import { InventoryPanel } from '../inventory/InventoryPanel';
import { CharacterPanel } from '../character/CharacterPanel';
import { SpellBookPanel } from '../spells/SpellBookPanel';
import { HotbarPanel } from '../spells/HotbarPanel';
import { MinimapPanel } from '../map/MinimapPanel';
import { PlayersPanel } from '../map/PlayersPanel';
import { NpcDialog, LootWindow } from '../dialogs/NpcDialog';
import { ShopPanel } from '../shops/ShopPanel';
import { DepotPanel } from '../shops/DepotPanel';
import { MarketPanel } from '../market/MarketPanel';
import { ForgePanel } from '../forge/ForgePanel';
import { TradePanel } from '../trade/TradePanel';
import { BestiaryPanel } from '../bestiary/BestiaryPanel';
import { HelpPanel, SettingsPanel } from '../settings/SettingsPanel';
import { BuffBar, StatusPanel } from './StatusPanel';
import { ActorMenu, GoingTo, HudButton as MenuButton, InvitePrompt, PartyPanel, PkBadge, QuickToggles } from './Social';
import { gridWidth } from './gridGeometry';
import { ProfilePanel, WatchHud } from './Watch';
import { DesktopActionBar, TouchActions } from './ActionControls';
import { DeathOverlay, FpsCounter, LevelUpToast, MessageLog, PkToast, RegionBanner } from './Overlays';

export function Hud() {
  const { showFps, showLog, hotbarLayout, gridSize } = usePrefs();
  const session = useSession();
  const panel = useLocal((s) => s.panel);
  const touch = useLocal((s) => s.touch);
  const ready = useLocal((s) => s.ready);
  const watching = useLocal((s) => s.watching !== null);
  const close = () => session.setPanel(null);
  if (!ready) return null;
  // assistindo outro personagem: sem os seus controles (o seu fica parado no mundo), só o que serve para olhar
  if (watching)
    return (
      <div className="hud-scale pointer-events-none absolute inset-0 z-10 select-none" data-testid="hud">
        <WatchHud />
        <PkToast />
        {showFps && <FpsCounter />}
        {panel === 'players' && <PlayersPanel onClose={close} />}
        {panel === 'bestiary' && <BestiaryPanel onClose={close} />}
        {panel === 'help' && <HelpPanel onClose={close} touch={touch} />}
        <ProfilePanel />
      </div>
    );
  return (
    <div className="hud-scale pointer-events-none absolute inset-0 z-10 select-none" data-testid="hud">
      <div className="safe-top safe-x absolute left-0 right-0 top-0 flex items-start justify-between gap-2">
        <div className="flex flex-col items-start">
          <StatusPanel />
          <PkBadge />
          <BuffBar />
        </div>
        <div className="flex flex-col items-end gap-1">
          {/* celular em pé: fileiras de 4 (o grupo, quando existe, fica sozinho na ponta direita); telas largas: uma linha só.
              O personagem abre tocando no quadro de vida e mana. */}
          <div className="pointer-events-auto grid grid-cols-4 gap-1 sm:flex [&>*:nth-child(9)]:col-start-4" data-testid="hud-menu">
            <MenuButton icon="ui_bag" label="Mochila" hotkey="I" onClick={() => session.setPanel('inventory')} testId="btn-inventory" />
            <MenuButton icon="ui_book" label="Grimório" hotkey="K" onClick={() => session.setPanel('spells')} testId="btn-spells" />
            <MenuButton icon="ui_gear" label="Menu" hotkey="Esc" onClick={() => session.setPanel('settings')} testId="btn-settings" />
            <MenuButton icon="ui_map" label="Mini mapa" hotkey="M" onClick={() => session.setPanel('minimap')} testId="btn-minimap" />
            <MenuButton icon="ui_players" label="Personagens online" hotkey="O" onClick={() => session.setPanel('players')} testId="btn-players" />
            <MenuButton icon="item_bear_claw" label="Bestiário" hotkey="J" onClick={() => session.openBestiary()} testId="btn-bestiary" />
            <QuickToggles />
          </div>
        </div>
      </div>
      <div className="absolute left-1/2 top-[calc(env(safe-area-inset-top)+92px)] max-sm:portrait:top-[calc(env(safe-area-inset-top)+150px)] -translate-x-1/2 lg:top-3">
        <div className="flex flex-col items-center gap-1">
          <InvitePrompt />
          <GoingTo />
          <ActorMenu />
        </div>
      </div>
      {showLog && (
        <div
          className={`absolute left-[max(8px,env(safe-area-inset-left))] ${
            touch ? 'bottom-[calc(8px+env(safe-area-inset-bottom))]' : 'bottom-3 max-w-[min(440px,calc(100vw-580px))]'
          }`}
          style={touch ? { maxWidth: `calc(100vw - ${hotbarLayout === 'arc' ? 222 : gridWidth(gridSize) + 22}px)` } : undefined}
        >
          <MessageLog max={touch ? 5 : 7} />
        </div>
      )}
      {touch ? <TouchActions /> : <DesktopActionBar />}
      <RegionBanner />
      <LevelUpToast />
      <PkToast />
      {showFps && <FpsCounter />}
      <NpcDialog />
      <LootWindow />
      <ShopPanel />
      <DepotPanel />
      <MarketPanel />
      <ForgePanel />
      <TradePanel />
      {panel === 'inventory' && <InventoryPanel onClose={close} />}
      {panel === 'character' && <CharacterPanel onClose={close} />}
      {panel === 'spells' && <SpellBookPanel onClose={close} />}
      {panel === 'hotbar' && <HotbarPanel onClose={close} />}
      {panel === 'minimap' && <MinimapPanel onClose={close} />}
      {panel === 'players' && <PlayersPanel onClose={close} />}
      {panel === 'bestiary' && <BestiaryPanel onClose={close} />}
      {panel === 'settings' && <SettingsPanel onClose={close} />}
      {panel === 'help' && <HelpPanel onClose={close} touch={touch} />}
      <PartyPanel />
      <ProfilePanel />
      <DeathOverlay />
    </div>
  );
}
