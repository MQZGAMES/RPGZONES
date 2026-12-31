// Preferências deste aparelho (tela, bateria e atalhos). Observáveis: a interface e o motor leem do mesmo lugar.
import { Store } from './store';

/** Economia de bateria: desligada, ligada, ou só quando a bateria está acabando (navegadores que informam a carga). */
export type BatteryMode = 'off' | 'auto' | 'on';
/** Atalhos no celular: a grade 3×3 de sempre ou o arco em volta do polegar. */
export type HotbarLayout = 'grid' | 'arc';
/** Tamanho dos botões da grade: o grande é o de sempre. */
export type GridSize = 'large' | 'medium' | 'small';

export interface Prefs {
  zoomBias: number;
  showFps: boolean;
  showLog: boolean;
  battery: BatteryMode;
  hotbarLayout: HotbarLayout;
  gridSize: GridSize;
}

const KEY = 'rpgzones:prefs';
export const DEFAULT_PREFS: Prefs = { zoomBias: 0, showFps: false, showLog: true, battery: 'off', hotbarLayout: 'grid', gridSize: 'large' };

/** Aceita só valores conhecidos: um registro antigo, incompleto ou estragado cai no padrão campo a campo. */
export function parsePrefs(raw: unknown): Prefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
  return {
    zoomBias: r.zoomBias === -1 || r.zoomBias === 1 ? r.zoomBias : 0,
    showFps: bool(r.showFps, DEFAULT_PREFS.showFps),
    showLog: bool(r.showLog, DEFAULT_PREFS.showLog),
    battery: r.battery === 'on' || r.battery === 'auto' ? r.battery : 'off',
    hotbarLayout: r.hotbarLayout === 'arc' ? 'arc' : 'grid',
    gridSize: r.gridSize === 'medium' || r.gridSize === 'small' ? r.gridSize : 'large',
  };
}

function read(): Prefs {
  try {
    return parsePrefs(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return DEFAULT_PREFS;
  }
}

export const prefs = new Store<Prefs>(read());

export function setPrefs(patch: Partial<Prefs>): void {
  prefs.update(patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs.get()));
  } catch {
    /* sem armazenamento: vale só nesta visita */
  }
}
