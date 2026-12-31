// Botão do jogo. Fica fora de `primitives` para a tela inicial não carregar os atlas de ícones junto.
import type { ReactNode } from 'react';
import { useTap } from './useTap';

export function PixelButton({
  children,
  onClick,
  variant = 'stone',
  disabled,
  className = '',
  title,
  ariaLabel,
  type = 'button',
  'data-testid': testId,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: 'stone' | 'gold';
  disabled?: boolean;
  className?: string;
  title?: string;
  ariaLabel?: string;
  type?: 'button' | 'submit';
  'data-testid'?: string;
}) {
  const tap = useTap(onClick, disabled);
  return (
    <button
      type={type}
      title={title}
      aria-label={ariaLabel}
      disabled={disabled}
      {...tap}
      data-testid={testId}
      className={`${variant === 'gold' ? 'btn-gold' : 'btn-pixel'} text-sm leading-tight ${className}`}
    >
      {children}
    </button>
  );
}
