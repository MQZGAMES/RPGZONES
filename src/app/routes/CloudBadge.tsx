// Conta GitHub na tela inicial: estado da sincronização numa linha (o painel completo só é baixado ao abrir).
import { useSyncExternalStore } from 'react';
import { useServices } from '../providers/services';
import type { CloudState } from '../cloud';

export function useCloud(): CloudState {
  const { cloud } = useServices();
  return useSyncExternalStore(cloud.subscribe, cloud.get);
}

/** Linha compacta para a tela inicial: abre o painel. */
export function CloudBadge({ onOpen }: { onOpen: () => void }) {
  const { account, status } = useCloud();
  const color = status.state === 'error' ? 'text-hp-light' : status.state === 'syncing' ? 'text-gold-light' : 'text-heal';
  return (
    <button type="button" onClick={onOpen} className="btn-pixel mt-3 flex w-full items-center justify-center gap-2 py-1 text-[13px]" data-testid="cloud-badge">
      {account ? (
        <>
          {account.avatarUrl && <img src={account.avatarUrl} alt="" className="h-5 w-5 rounded-full" />}
          <span>@{account.login}</span>
          <span className={`text-[11px] ${color}`}>{status.state === 'error' ? 'erro na sincronização' : status.state === 'syncing' ? 'sincronizando…' : 'sincronizado'}</span>
        </>
      ) : (
        <span>Entrar com GitHub (sincronizar a conta)</span>
      )}
    </button>
  );
}
