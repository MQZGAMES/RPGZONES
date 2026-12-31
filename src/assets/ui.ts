// Imagens soltas da interface (fundo do título, molduras). Separadas dos atlas: a tela inicial só precisa disto e
// abre sem baixar as listas de quadros de ícones, objetos e efeitos.
const uiUrls = import.meta.glob('./generated/ui_*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

export function uiImage(name: string): string {
  const url = uiUrls[`./generated/ui_${name}.png`];
  if (!url) throw new Error(`Imagem de interface inexistente: ${name}`);
  return url;
}
