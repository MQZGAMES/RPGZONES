// Comparação de um equipamento com outro (o que está vestido, ou a mesma peça antes da forja): mochila, loja,
// mercado e forja usam a mesma conta, com todos os atributos da peça.
import { GAME_DATA } from '../../data';
import type { ItemView } from '../../integration/game-ui-bridge/snapshot';

/** Atributos da peça, na ordem de importância. */
function statMap(itemId: string | null | undefined): Record<string, number> {
  const d = itemId ? GAME_DATA.items[itemId] : undefined;
  if (!d) return {};
  const b = d.bonuses;
  const m: Record<string, number> = {};
  const put = (k: string, v: number | undefined) => {
    if (v) m[k] = (m[k] ?? 0) + v;
  };
  put('Ataque', (d.weapon && d.weapon.kind !== 'wand' ? d.weapon.attack : 0) + (b?.attack ?? 0));
  if (d.weapon?.damage) put('Dano médio', (d.weapon.damage[0] + d.weapon.damage[1]) / 2);
  put('Poder mágico', b?.power);
  put('Armadura', d.armor);
  put('Defesa', d.defense);
  put('Bloqueio', b?.block);
  put('Vida', b?.maxHealth);
  put('Mana', b?.maxMana);
  put('Crítico %', b?.crit);
  put('Velocidade', b?.speed);
  put('Alcance', d.weapon?.range);
  return m;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Atributo por atributo: valor novo e a diferença. `against` = null: não há nada vestido. */
export function StatCompare({
  itemId,
  against,
  title,
}: {
  itemId: string;
  against: Pick<ItemView, 'itemId' | 'name'> | null;
  title?: string;
}) {
  const a = statMap(itemId);
  const b = statMap(against?.itemId);
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  if (!keys.length) return null;
  const same = against?.itemId === itemId;
  // arma de duas mãos no lugar de uma de uma mão: o escudo sai junto
  const losesShield = !!GAME_DATA.items[itemId]?.twoHanded && !(against && GAME_DATA.items[against.itemId]?.twoHanded);
  return (
    <div className="mt-1 border-t border-[#3b2f52] pt-1 text-[11px]" data-testid="item-compare">
      <div className="text-muted">
        {same ? 'Você já usa esta peça' : (title ?? `Comparado ao equipado${against ? ` (${against.name})` : ' (nada vestido)'}:`)}
      </div>
      {!same && (
        <div className="flex flex-wrap gap-x-3">
          {keys.map((k) => {
            const diff = round1((a[k] ?? 0) - (b[k] ?? 0));
            return (
              <span key={k} className="whitespace-nowrap">
                {k} {round1(a[k] ?? 0)}{' '}
                <b className={diff > 0 ? 'text-heal' : diff < 0 ? 'text-hp-light' : 'text-muted'}>
                  {diff > 0 ? `+${diff}` : diff === 0 ? '=' : `−${-diff}`}
                </b>
              </span>
            );
          })}
        </div>
      )}
      {losesShield && <div className="text-gold">Usa as duas mãos: sem escudo.</div>}
    </div>
  );
}

/** Diferença resumida de ataque/defesa (aparece nas grades e listas, sem abrir o item). */
export function statDiff(item: ItemView, equipped: ItemView | null): string | null {
  // slot vazio: o item inteiro é ganho (ex.: "+8 def"); equipado sem aquele atributo conta como 0
  const parts: string[] = [];
  const atk = (item.atk ?? 0) - (equipped?.atk ?? 0);
  if (item.atk !== null && atk !== 0) parts.push(`${atk > 0 ? '+' : ''}${atk} atq`);
  const def = (item.def ?? 0) - (equipped?.def ?? 0);
  if (item.def !== null && def !== 0) parts.push(`${def > 0 ? '+' : ''}${def} def`);
  return parts.length ? parts.join(' · ') : null;
}
