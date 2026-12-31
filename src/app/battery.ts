// Decide se o modo economia está valendo agora, conforme a preferência e a carga do aparelho.
import type { BatteryMode } from '../integration/game-ui-bridge/prefs';

interface BatteryLike extends EventTarget {
  level: number;
  charging: boolean;
}
type NavigatorWithBattery = Navigator & { getBattery?: () => Promise<BatteryLike> };

/** Carga em que o modo automático liga. */
export const LOW_BATTERY = 0.2;

/** O navegador informa a carga? (Android sim; iPhone não.) */
export const canReadBattery = (): boolean => typeof navigator !== 'undefined' && typeof (navigator as NavigatorWithBattery).getBattery === 'function';

export function shouldSave(mode: BatteryMode, battery: { level: number; charging: boolean } | null): boolean {
  if (mode !== 'auto') return mode === 'on';
  return !!battery && !battery.charging && battery.level <= LOW_BATTERY;
}

/** Chama `fn` com o estado atual e a cada mudança. Devolve como parar. */
export function watchLowPower(mode: BatteryMode, fn: (on: boolean) => void): () => void {
  fn(shouldSave(mode, null));
  if (mode !== 'auto' || !canReadBattery()) return () => undefined;
  let stopped = false;
  let off = () => undefined as void;
  void (navigator as NavigatorWithBattery).getBattery!().then(
    (b) => {
      if (stopped) return;
      const apply = () => fn(shouldSave('auto', b));
      b.addEventListener('levelchange', apply);
      b.addEventListener('chargingchange', apply);
      off = () => {
        b.removeEventListener('levelchange', apply);
        b.removeEventListener('chargingchange', apply);
      };
      apply();
    },
    () => undefined,
  );
  return () => {
    stopped = true;
    off();
  };
}
