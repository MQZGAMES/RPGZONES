// Inicialização do Phaser. O canvas usa a resolução física (CSS x devicePixelRatio) para manter o
// pixel art nítido; a câmera aplica zoom inteiro. A sessão é injetada pelo registry (sem globais).
import Phaser from 'phaser';
import type { GameSession } from '../integration/game-ui-bridge/GameSession';
import { devicePixelRatioSafe } from './config/viewport';
import { BootScene } from './scenes/BootScene';
import { WorldScene } from './scenes/WorldScene';

export interface GameHandle {
  game: Phaser.Game;
  setZoomBias(bias: number): void;
  /** Economia de bateria: 30 quadros por segundo e menos efeitos. */
  setLowPower(on: boolean): void;
  destroy(): void;
}

export interface GameHooks {
  /** Carregamento dos desenhos, de 0 a 1. */
  onArtProgress?: (p: number) => void;
  /** O primeiro quadro do mundo está pronto. */
  onReady?: () => void;
}

/** Limite do modo economia. 33 e não 30: com 30 exatos, a menor oscilação perdia um quadro da tela e caía para 20. */
const LOW_POWER_FPS = 33;

/** Troca o limite de quadros com o jogo rodando (o Phaser só lê o limite ao ligar o laço). */
function limitFps(loop: Phaser.Core.TimeStep, fps: number): void {
  if (loop.fpsLimit === fps) return;
  const l = loop as Phaser.Core.TimeStep & { _limitRate: number };
  const wasRunning = l.running;
  l.sleep();
  l.fpsLimit = fps;
  l.hasFpsLimit = fps > 0;
  l._limitRate = fps > 0 ? 1000 / fps : 0;
  if (wasRunning) l.wake(true);
}

export function createGame(parent: HTMLElement, session: GameSession, hooks: GameHooks = {}): GameHandle {
  const dpr = devicePixelRatioSafe();
  const size = () => ({ w: Math.max(1, Math.round(parent.clientWidth * dpr)), h: Math.max(1, Math.round(parent.clientHeight * dpr)) });
  const s0 = size();
  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent,
    width: s0.w,
    height: s0.h,
    backgroundColor: '#120d18',
    pixelArt: true,
    roundPixels: true,
    antialias: false,
    disableContextMenu: true,
    banner: false,
    fps: { target: 60, smoothStep: true },
    input: { activePointers: 3 },
    scale: { mode: Phaser.Scale.NONE, zoom: 1 / dpr },
    render: { powerPreference: 'high-performance', batchSize: 4096 },
    callbacks: {
      preBoot: (g) => {
        g.registry.set('session', session);
        g.registry.set('touch', session.local.get().touch);
        g.registry.set('onArtProgress', hooks.onArtProgress);
        g.registry.set('onReady', hooks.onReady);
      },
    },
    scene: [BootScene, WorldScene],
  });
  const ro = new ResizeObserver(() => {
    const s = size();
    if (game.scale.width !== s.w || game.scale.height !== s.h) game.scale.resize(s.w, s.h);
  });
  ro.observe(parent);
  return {
    game,
    setZoomBias(bias: number) {
      game.registry.set('zoomBias', bias);
      const scene = game.scene.getScene('world') as WorldScene | null;
      if (scene?.sys.isActive()) scene.setZoomBias(bias);
    },
    setLowPower(on: boolean) {
      game.registry.set('lowPower', on);
      session.setLowPower(on);
      const apply = () => limitFps(game.loop, on ? LOW_POWER_FPS : 0);
      if (game.isRunning) apply();
      else game.events.once('ready', apply);
      const scene = game.scene.getScene('world') as WorldScene | null;
      if (scene?.sys.isActive()) scene.setLowPower(on);
    },
    destroy() {
      ro.disconnect();
      game.destroy(true);
    },
  };
}
