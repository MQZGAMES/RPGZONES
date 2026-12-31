// Tela de jogo: cria sessão + engine dentro do efeito e as destrói na limpeza. Seguro com StrictMode
// (montar/desmontar/remontar gera uma sessão nova) e sem vazamentos ao voltar ao menu.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CharacterState } from '../../domain/entities/character';
import { buildWorld } from '../../data/maps/world';
import { createGame, type GameHandle } from '../../game/Game';
import { GameSession } from '../../integration/game-ui-bridge/GameSession';
import { SessionContext } from '../../integration/game-ui-bridge/hooks';
import { useServices } from '../providers/services';
import { Hud } from '../../ui/hud/Hud';
import { MapInputLayer } from '../../ui/controls/MapInput';
import { installDebugApi } from '../debugApi';
import { resetViewportZoom } from '../preventZoom';
import { prefs } from '../../integration/game-ui-bridge/prefs';
import { loading, nextPaint } from '../loading';
import { LoadingScreen } from '../LoadingScreen';
import { watchLowPower } from '../battery';

export { prefetchArt } from '../../game/scenes/BootScene';

/** Tempo do esmaecer da tela de carregamento. */
const FADE_MS = 320;

export function GameScreen({
  character,
  heroes = [],
  offline = [],
  onExit,
}: {
  character: CharacterState;
  heroes?: CharacterState[];
  offline?: CharacterState[];
  onExit: () => void;
}) {
  const services = useServices();
  const host = useRef<HTMLDivElement>(null);
  const handle = useRef<GameHandle | null>(null);
  const exitRef = useRef(onExit);
  exitRef.current = onExit;
  const [session, setSession] = useState<GameSession | null>(null);
  /** loading: montando; leaving: a barra chegou ao fim e esmaece; done: jogo à vista. */
  const [phase, setPhase] = useState<'loading' | 'leaving' | 'done'>('loading');
  const { zoomBias, battery } = useSyncExternalStore(prefs.subscribe, prefs.get);
  const [failure, setFailure] = useState<unknown>(null);

  useEffect(() => {
    if (!host.current) return;
    const parent = host.current;
    let alive = true;
    let cleanup = () => undefined as void;
    let fade = 0;
    resetViewportZoom();
    setPhase('loading');
    // em partes, com um respiro entre elas: a barra anda de verdade e a página não parece travada
    void (async () => {
      loading.restart('world');
      await nextPaint();
      if (!alive) return;
      const map = buildWorld();
      loading.stage('people');
      await nextPaint();
      if (!alive) return;
      const s = new GameSession({
        data: services.data,
        map,
        character: structuredClone(character),
        heroes: heroes.map((h) => structuredClone(h)),
        offline: offline.map((h) => structuredClone(h)),
        saves: services.saves,
        audio: services.audio,
        touch: services.touch,
        onExit: () => exitRef.current(),
      });
      loading.stage('art');
      const h = createGame(parent, s, {
        onArtProgress: (p) => loading.stage(p < 1 ? 'art' : 'scene', p < 1 ? p : 0),
        onReady: () => {
          if (!alive) return;
          loading.stage('scene', 1);
          setPhase('leaving');
          fade = window.setTimeout(() => setPhase('done'), FADE_MS);
        },
      });
      h.setZoomBias(prefs.get().zoomBias);
      handle.current = h;
      const uninstall = installDebugApi(s, () => h.game);
      s.pushMessage(`Bem-vindo a Pedraluz, ${character.name}! Fale com o Sacerdote Oriel para aprender o básico.`, 'system');
      setSession(s);
      cleanup = () => {
        uninstall();
        void s.saveNow().finally(() => s.dispose());
        h.destroy();
        handle.current = null;
        setSession(null);
      };
    })().catch((e: unknown) => alive && setFailure(e ?? new Error('Falha ao montar o jogo')));
    return () => {
      alive = false;
      window.clearTimeout(fade);
      cleanup();
    };
  }, [character, heroes, offline, services]);

  useEffect(() => handle.current?.setZoomBias(zoomBias), [zoomBias, session]);
  useEffect(() => {
    if (!session) return;
    return watchLowPower(battery, (on) => {
      handle.current?.setLowPower(on);
      document.documentElement.classList.toggle('low-power', on);
    });
  }, [battery, session]);

  if (failure) throw failure;
  return (
    <div className="fixed inset-0 touch-none overflow-hidden bg-ink" onContextMenu={(e) => e.preventDefault()}>
      <div ref={host} className="absolute inset-0" data-testid="game-canvas-host" />
      {session && (
        <SessionContext.Provider value={session}>
          <MapInputLayer />
          <Hud />
        </SessionContext.Provider>
      )}
      {phase !== 'done' && <LoadingScreen leaving={phase === 'leaving'} />}
    </div>
  );
}
