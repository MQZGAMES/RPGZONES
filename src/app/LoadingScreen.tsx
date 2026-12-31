// Tela de carregamento com barra de progresso real (ver `loading.ts`).
import { useSyncExternalStore } from 'react';
import { uiImage } from '../assets/ui';
import { loading } from './loading';

export function LoadingScreen({ leaving = false }: { leaving?: boolean }) {
  const { progress, label } = useSyncExternalStore(loading.subscribe, loading.get);
  const pct = Math.round((leaving ? 1 : progress) * 100);
  return (
    <div
      className={`fixed inset-0 z-50 bg-ink transition-opacity duration-300 ${leaving ? 'pointer-events-none opacity-0' : ''}`}
      data-testid="loading-screen"
    >
      <img src={uiImage('title_bg')} alt="" className="pixelated absolute inset-0 h-full w-full object-cover opacity-60" draggable={false} />
      <div className="absolute inset-0 bg-gradient-to-b from-black/20 via-black/30 to-black/80" />
      <div className="safe-bottom safe-x relative flex h-full flex-col items-center justify-end gap-2 pb-[14vh]">
        <p className="font-pixel text-outline mb-4 text-5xl text-gold-light">RPGZONES</p>
        <div
          role="progressbar"
          aria-label="Carregando o jogo"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="relative h-5 w-[min(320px,80vw)] overflow-hidden border-2 border-ink bg-[#2a1d33] shadow-[0_0_0_2px_#7c5418]"
        >
          <div className="load-bar h-full transition-[width] duration-200 ease-out" style={{ width: `${pct}%` }} />
          <span className="text-outline absolute inset-0 flex items-center justify-center text-[12px] leading-none">{pct}%</span>
        </div>
        <p className="text-outline text-[13px] text-parchment" aria-live="polite">
          {label}…
        </p>
      </div>
    </div>
  );
}
