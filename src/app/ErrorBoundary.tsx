// Última rede: um erro que derrubaria a página vira um aviso com o relatório para copiar e um botão para voltar.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { recordError } from '../integration/errorLog';
import { ErrorReportActions } from '../ui/common/ErrorReport';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error: error ?? new Error('erro desconhecido') };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    if (error instanceof Error && info.componentStack) error.stack = `${error.stack ?? ''}\n--- interface ---${info.componentStack}`;
    recordError('interface', error);
  }

  override render(): ReactNode {
    if (!this.state.error) return this.props.children;
    return (
      <div className="fixed inset-0 flex items-center justify-center bg-ink p-4" data-testid="crash-screen">
        <div className="frame-dark w-full max-w-[380px]">
          <h1 className="text-lg text-gold-light">O jogo tropeçou</h1>
          <p className="my-2 text-[14px] text-parchment">
            Seu progresso está salvo até o último salvamento automático. Recarregue para voltar; se acontecer de novo, copie o erro e
            envie.
          </p>
          <button type="button" className="btn-gold mb-3 w-full py-1" onClick={() => window.location.reload()}>
            Recarregar o jogo
          </button>
          <ErrorReportActions />
        </div>
      </div>
    );
  }
}
