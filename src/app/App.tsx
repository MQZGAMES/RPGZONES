// Fluxo de telas: título -> criação de personagem -> jogo (e volta ao título ao sair).
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { CharacterState } from '../domain/entities/character';
import type { VocationId } from '../domain/value-objects/ids';
import { importCore, ServicesProvider, useServices } from './providers/services';
import { TitleScreen, TitleSplash } from './routes/TitleScreen';
import type * as GameModule from './routes/GameScreen';
import { importOrReload } from './importOrReload';
import { onlinePrefs } from '../integration/game-ui-bridge/onlinePrefs';
import { loading } from './loading';
import { LoadingScreen } from './LoadingScreen';

// o jogo (com o motor gráfico) fica em arquivos à parte: a tela inicial abre sem esperar por eles
let gameModule: Promise<typeof GameModule> | null = null;
const importGame = () => {
  gameModule ??= importOrReload(async () => {
    loading.stage('engine');
    const engine = import('phaser').then(() => loading.stage('code'));
    const [m] = await Promise.all([import('./routes/GameScreen'), engine]);
    loading.stage('code', 1);
    m.prefetchArt();
    return m;
  });
  // uma falha de rede não fica guardada: a próxima tentativa baixa de novo
  gameModule.catch(() => (gameModule = null));
  return gameModule;
};
const GameScreen = lazy(() => importGame().then((m) => ({ default: m.GameScreen })));
const importCreate = () => import('./routes/CreateCharacter');
const CreateCharacter = lazy(() => importOrReload(importCreate).then((m) => ({ default: m.CreateCharacter })));

type Screen = { kind: 'title' } | { kind: 'create' } | { kind: 'game'; character: CharacterState; heroes: CharacterState[]; offline: CharacterState[] } | { kind: 'error'; message: string };

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `c-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function Screens() {
  const { data, saves, audio } = useServices();
  const [screen, setScreen] = useState<Screen>({ kind: 'title' });
  const toTitle = useCallback(() => setScreen({ kind: 'title' }), []);
  // com a tela inicial já visível, adianta o download do jogo para o primeiro toque não esperar
  useEffect(() => {
    const id = window.setTimeout(() => {
      void importGame().catch(() => undefined);
      void importCreate().catch(() => undefined);
    }, 200);
    return () => window.clearTimeout(id);
  }, []);

  const create = async (name: string, vocation: VocationId) => {
    audio.unlock();
    const { createCharacter, loadRosterFor, PLAYER_START } = await importCore();
    // o ponto de partida é constante: montar o mundo inteiro aqui só para lê-lo atrasava a criação do personagem
    const start = { ...PLAYER_START };
    const c = createCharacter(data, { id: newId(), name, vocation, now: Date.now(), position: start });
    try {
      await saves.save(c);
    } catch {
      /* segue mesmo sem armazenamento persistente */
    }
    const r = await loadRosterFor(saves, data, c.id, onlinePrefs());
    setScreen({ kind: 'game', character: c, heroes: r.online, offline: r.offline });
  };

  const load = async (slotId: string) => {
    audio.unlock();
    try {
      const { loadRosterFor } = await importCore();
      const c = await saves.load(slotId);
      if (c) {
        const r = await loadRosterFor(saves, data, c.id, onlinePrefs());
        setScreen({ kind: 'game', character: c, heroes: r.online, offline: r.offline });
      }
      else setScreen({ kind: 'error', message: 'Save não encontrado.' });
    } catch (e) {
      setScreen({ kind: 'error', message: `Save inválido ou corrompido: ${(e as Error).message}` });
    }
  };

  switch (screen.kind) {
    case 'title':
      return <TitleScreen onNew={() => setScreen({ kind: 'create' })} onLoad={(id) => void load(id)} />;
    case 'create':
      return (
        <Suspense fallback={<TitleSplash />}>
          <CreateCharacter onBack={toTitle} onCreate={(n, v) => void create(n, v)} />
        </Suspense>
      );
    case 'game':
      return (
        <Suspense fallback={<LoadingScreen />}>
          <GameScreen key={screen.character.id} character={screen.character} heroes={screen.heroes} offline={screen.offline} onExit={toTitle} />
        </Suspense>
      );
    case 'error':
      return (
        <div className="fixed inset-0 flex items-center justify-center p-4">
          <div className="frame-dark max-w-[360px] text-center">
            <p className="text-hp-light">{screen.message}</p>
            <button type="button" className="btn-pixel mt-3 px-2" onClick={toTitle}>
              Voltar
            </button>
          </div>
        </div>
      );
  }
}

export function App() {
  return (
    <ServicesProvider fallback={<TitleSplash />}>
      <Screens />
    </ServicesProvider>
  );
}
