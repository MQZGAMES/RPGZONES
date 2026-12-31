// Erros registrados: copiar, enviar pelo compartilhar do celular ou apagar.
import { useState, useSyncExternalStore } from 'react';
import { errorLog, errorReport } from '../../integration/errorLog';
import { PixelButton } from './PixelButton';

export function useErrorCount(): number {
  return useSyncExternalStore(errorLog.subscribe, errorLog.get).reduce((n, e) => n + e.count, 0);
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // sem permissão (ou página sem https): cai na cópia antiga, por um campo de texto invisível
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

export function ErrorReportActions({ onCleared }: { onCleared?: () => void }) {
  const [note, setNote] = useState('');
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <PixelButton
          variant="gold"
          data-testid="errors-copy"
          onClick={() => void copyText(errorReport()).then((ok) => setNote(ok ? 'Copiado. Agora é só colar na conversa.' : 'Não deu para copiar neste navegador.'))}
        >
          Copiar erros
        </PixelButton>
        {canShare && (
          <PixelButton
            data-testid="errors-share"
            onClick={() => void navigator.share({ title: 'Erros do RPGZONES', text: errorReport() }).catch(() => undefined)}
          >
            Enviar
          </PixelButton>
        )}
        <PixelButton
          data-testid="errors-clear"
          onClick={() => {
            errorLog.clear();
            onCleared?.();
          }}
        >
          Apagar
        </PixelButton>
      </div>
      {note && (
        <p className="mt-1 text-[12px] text-heal" role="status">
          {note}
        </p>
      )}
    </div>
  );
}

/** Seção do menu do jogo. */
export function ErrorReportSection() {
  const list = useSyncExternalStore(errorLog.subscribe, errorLog.get);
  if (!list.length)
    return (
      <p className="text-[12px] text-muted" data-testid="errors-none">
        Nenhum erro registrado neste aparelho.
      </p>
    );
  return (
    <div data-testid="errors-list">
      <ul className="mb-2 max-h-32 space-y-1 overflow-y-auto text-[12px]">
        {[...list].reverse().map((e) => (
          <li key={`${e.at}-${e.message}`} className="break-words border-l-2 border-hp pl-2">
            {e.message}
            {e.count > 1 && <span className="text-muted"> ({e.count}×)</span>}
          </li>
        ))}
      </ul>
      <ErrorReportActions />
      <p className="mt-1 text-[11px] text-muted">
        Vai junto: modelo do aparelho, versão do jogo, nível e posição. Nomes, saves e a chave do GitHub não vão.
      </p>
    </div>
  );
}
