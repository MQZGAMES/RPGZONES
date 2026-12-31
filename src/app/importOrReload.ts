// Baixa uma parte do jogo. Se publicaram uma versão nova com a aba aberta, o arquivo antigo sumiu do servidor: recarrega
// a página uma vez só (na segunda falha seguida o erro aparece).
const KEY = 'rpgzones:reloaded';

export async function importOrReload<T>(load: () => Promise<T>): Promise<T> {
  try {
    const m = await load();
    try {
      sessionStorage.removeItem(KEY);
    } catch {
      /* sem armazenamento */
    }
    return m;
  } catch (e) {
    let first = false;
    try {
      first = !sessionStorage.getItem(KEY);
      if (first) sessionStorage.setItem(KEY, '1');
    } catch {
      /* sem armazenamento: não recarrega, para não entrar em laço */
    }
    if (first && navigator.onLine !== false) window.location.reload();
    throw e;
  }
}
