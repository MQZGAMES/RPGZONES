// Serviços da aplicação (dados, persistência, áudio) criados uma vez e compartilhados via contexto.
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { GameData } from '../../domain/entities/gameData';
import type { SaveService } from '../../game/persistence/SaveService';
import type { AudioService } from '../../game/audio/AudioService';
import type { CloudAccount } from '../cloud';
import { importOrReload } from '../importOrReload';

export interface Services {
  data: GameData;
  saves: SaveService;
  audio: AudioService;
  touch: boolean;
  /** Conta GitHub opcional para sincronizar os saves entre aparelhos. */
  cloud: CloudAccount;
  /** Personagens que recomeçaram do nível 1 ao abrir o jogo (temporada nova). */
  seasonReset: number;
}

const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const s = useContext(ServicesContext);
  if (!s) throw new Error('Serviços indisponíveis');
  return s;
}

export function detectTouch(): boolean {
  if (typeof window === 'undefined') return false;
  if (new URLSearchParams(window.location.search).has('touch')) return true;
  const mq = (q: string) => window.matchMedia?.(q).matches ?? false;
  if (mq('(pointer: coarse)')) return true;
  // notebook com tela de toque: tem mouse ou touchpad (any-pointer: fine) e fica com a interface do desktop
  return 'ontouchstart' in window && !mq('(any-pointer: fine)');
}

/** O miolo (dados, saves e áudio) baixa em paralelo com a tela inicial. */
export const importCore = () => importOrReload(() => import('./core'));

export function ServicesProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [services, setServices] = useState<Services | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  useEffect(() => {
    let alive = true;
    importCore()
      .then((m) => m.createServices(detectTouch()))
      .then(
        (s) => alive && setServices(s),
        (e: unknown) => alive && setFailed(e ?? new Error('Falha ao abrir o jogo')),
      );
    return () => {
      alive = false;
    };
  }, []);
  if (failed) throw failed;
  if (!services) return <>{fallback}</>;
  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}
