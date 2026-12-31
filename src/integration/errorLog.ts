// Registro de erros do jogo neste aparelho, para o jogador copiar e enviar. Nada sai do aparelho sozinho.
// Erros iguais são contados, não repetidos; a lista é curta e sobrevive a recarregar a página.

export interface ErrorEntry {
  /** Primeira e última vez (ms). */
  at: number;
  lastAt: number;
  count: number;
  /** Onde foi pego: página, promessa, interface, quadro do jogo, carregamento... */
  kind: string;
  message: string;
  stack: string;
  version: string;
  /** Situação do jogo na primeira vez (nível, posição, tela...). */
  context: string;
}

const KEY = 'rpgzones:errors';
const MAX_ENTRIES = 20;
const MAX_STACK = 1800;
const MAX_TEXT = 400;

/** Tira do texto o que não pode ser compartilhado (chaves de acesso do GitHub). */
export function redact(text: string): string {
  return text.replace(/\b(gh[a-z]_|github_pat_)[A-Za-z0-9_]+/g, '$1***').replace(/(Bearer|token)\s+[A-Za-z0-9._-]{12,}/gi, '$1 ***');
}

/** Junta um erro à lista: igual a um já registrado, só soma; lista cheia, sai o mais antigo. */
export function addEntry(list: readonly ErrorEntry[], e: Omit<ErrorEntry, 'count' | 'lastAt'>): ErrorEntry[] {
  const same = list.findIndex((x) => x.kind === e.kind && x.message === e.message && x.version === e.version);
  if (same >= 0) return list.map((x, i) => (i === same ? { ...x, count: x.count + 1, lastAt: e.at } : x));
  const next = [...list, { ...e, count: 1, lastAt: e.at }];
  return next.length > MAX_ENTRIES ? next.slice(next.length - MAX_ENTRIES) : next;
}

function read(): ErrorEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? (raw as ErrorEntry[]).filter((e) => e && typeof e.message === 'string' && typeof e.at === 'number').slice(-MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

let entries: ErrorEntry[] = read();
let describeGame: (() => string) | null = null;
const listeners = new Set<() => void>();
/** Um erro por quadro não pode virar 60 gravações por segundo. */
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function changed(now = false): void {
  for (const fn of [...listeners]) fn();
  const save = () => {
    saveTimer = null;
    try {
      localStorage.setItem(KEY, JSON.stringify(entries));
    } catch {
      /* sem armazenamento: fica só na memória */
    }
  };
  if (now) save();
  else saveTimer ??= setTimeout(save, 500);
}

export const errorLog = {
  get: (): readonly ErrorEntry[] => entries,
  subscribe: (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  clear(): void {
    entries = [];
    changed(true);
  },
  /** A sessão informa a situação do jogo (sem nomes) para acompanhar os erros. */
  setContext(fn: (() => string) | null): void {
    describeGame = fn;
  },
};

export function recordError(kind: string, error: unknown): void {
  const err = error instanceof Error ? error : null;
  const message = redact(err ? `${err.name}: ${err.message}` : String(error)).slice(0, MAX_TEXT);
  // o navegador só avisa que adiou a medição de um elemento: não é defeito do jogo
  if (message.includes('ResizeObserver loop')) return;
  let context = '';
  try {
    context = describeGame?.() ?? '';
  } catch {
    context = 'estado do jogo ilegível';
  }
  const known = entries.length;
  entries = addEntry(entries, { at: Date.now(), kind, message, stack: redact(err?.stack ?? '').slice(0, MAX_STACK), version: __APP_VERSION__, context: context.slice(0, MAX_TEXT) });
  if (entries.length !== known) console.error(`[${kind}]`, error);
  changed();
}

const stamp = (t: number): string => new Date(t).toLocaleString('pt-BR');

/** Texto pronto para colar numa conversa. */
export function errorReport(list: readonly ErrorEntry[] = entries): string {
  const device =
    typeof window === 'undefined' ? '' : `Aparelho: ${navigator.userAgent}\nTela: ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}`;
  const blocks = list.map((e, i) =>
    [
      `#${i + 1} [${e.kind}] ${e.message}`,
      `Quando: ${stamp(e.at)}${e.count > 1 ? ` (${e.count} vezes, última ${stamp(e.lastAt)})` : ''} · versão ${e.version}`,
      e.context && `Jogo: ${e.context}`,
      e.stack,
    ]
      .filter(Boolean)
      .join('\n'),
  );
  return [`RPGZONES: ${list.length} erro(s) registrado(s)`, device, ...blocks].filter(Boolean).join('\n\n');
}

export function installErrorLog(): void {
  window.addEventListener('error', (e) => {
    // imagem ou script que não baixou chega sem `error`
    const el = e.target as (HTMLElement & { src?: string; href?: string }) | null;
    if (!e.error && el && el !== (window as unknown) && (el.src || el.href)) recordError('arquivo', `Não baixou: ${(el.src || el.href)!.split('/').pop()}`);
    else recordError('página', e.error ?? e.message);
  }, true);
  window.addEventListener('unhandledrejection', (e) => recordError('promessa', e.reason));
}
