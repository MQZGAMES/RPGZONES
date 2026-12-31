// Progresso real da abertura do jogo. Cada etapa avisa quando começa (e, se souber, quanto já fez); a barra soma os pesos.
// Os pesos seguem o tempo medido de cada etapa num celular médio na primeira visita.
const STAGES = [
  { id: 'engine', weight: 30, label: 'Baixando o motor do jogo' },
  { id: 'code', weight: 15, label: 'Baixando o jogo' },
  { id: 'world', weight: 15, label: 'Montando Pedraluz e arredores' },
  { id: 'people', weight: 10, label: 'Acordando os aventureiros' },
  { id: 'art', weight: 20, label: 'Carregando os desenhos' },
  { id: 'scene', weight: 10, label: 'Abrindo os portões' },
] as const;

export type LoadStage = (typeof STAGES)[number]['id'];

export interface LoadState {
  /** 0 a 1. */
  progress: number;
  label: string;
}

const TOTAL = STAGES.reduce((a, s) => a + s.weight, 0);

/** Fração total quando a etapa `id` está com `part` (0 a 1) concluída. */
export function progressAt(id: LoadStage, part = 0): number {
  let done = 0;
  for (const s of STAGES) {
    if (s.id === id) return (done + s.weight * Math.max(0, Math.min(1, part))) / TOTAL;
    done += s.weight;
  }
  return 1;
}

let state: LoadState = { progress: 0, label: STAGES[0].label };
const listeners = new Set<() => void>();

export const loading = {
  get: (): LoadState => state,
  subscribe: (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Recomeça a partir de uma etapa (ex.: voltar ao menu e entrar com outro personagem: o código já está baixado). */
  restart(id: LoadStage): void {
    set({ progress: progressAt(id), label: labelOf(id) });
  },
  /** A barra nunca anda para trás dentro da mesma abertura. */
  stage(id: LoadStage, part = 0): void {
    const progress = progressAt(id, part);
    if (progress < state.progress) return;
    set({ progress, label: labelOf(id) });
  },
};

const labelOf = (id: LoadStage): string => STAGES.find((s) => s.id === id)!.label;

function set(next: LoadState): void {
  if (next.progress === state.progress && next.label === state.label) return;
  state = next;
  for (const fn of [...listeners]) fn();
}

/** Deixa o navegador desenhar a barra antes do próximo trabalho pesado (com aba oculta, segue sem esperar o quadro). */
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 80);
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(timer);
        resolve();
      }, 0),
    );
  });
}
