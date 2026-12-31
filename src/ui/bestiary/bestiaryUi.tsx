// Peças comuns das páginas do bestiário (criaturas, itens e materiais).
import type { ReactNode } from 'react';
import { SHEETS } from '../../assets';
import type { MonsterDef } from '../../domain/entities/definitions';
import type { BestiaryRef } from '../../integration/game-ui-bridge/store';
import { SpriteFrame, TapButton } from '../common/primitives';

/** Abre outra página do bestiário (o "voltar" retorna para esta). */
export type OpenPage = (ref: BestiaryRef) => void;

export const fold = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Chance em linguagem de jogador: "35%" ou "1 em 400". */
export function chanceText(p: number): string {
  if (p >= 0.995) return 'sempre';
  if (p >= 0.01) return `${Math.round(p * 100)}%`;
  return `1 em ${Math.round(1 / p).toLocaleString('pt-BR')}`;
}

/** Desenho da criatura encaixado num quadrado, seja qual for o tamanho da folha. */
export function Portrait({ monster, box, walk = false }: { monster: MonsterDef; box: number; walk?: boolean }) {
  const info = SHEETS.find((s) => s.key === monster.sprite);
  const fit = info ? Math.min(box / info.frameWidth, box / info.frameHeight) : 1;
  return (
    <span className="flex shrink-0 items-center justify-center overflow-hidden" style={{ width: box, height: box }}>
      <SpriteFrame sheet={monster.sprite} scale={fit} walk={walk} />
    </span>
  );
}

/** Cor do nível da criatura para quem joga: verde dá conta, dourado é arriscado, vermelho é demais. */
export const levelTone = (monsterLevel: number, level: number): string =>
  monsterLevel - level >= 8 ? 'text-hp-light' : monsterLevel - level >= 3 ? 'text-gold' : 'text-heal';

export function Chip({ on, onTap, children, testId }: { on: boolean; onTap: () => void; children: ReactNode; testId: string }) {
  return (
    <TapButton
      onTap={onTap}
      aria-pressed={on}
      className={`flex min-h-[36px] shrink-0 items-center gap-1 whitespace-nowrap rounded-sm border-2 px-2 text-[12px] ${on ? 'border-gold bg-[#3a2a12] text-gold-light' : 'border-[#4a3a2a] text-muted'}`}
      data-testid={testId}
    >
      {children}
    </TapButton>
  );
}

export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <div>
    <div className="mb-1 text-[13px] text-gold-light">{title}</div>
    {children}
  </div>
);
