// Convite para instalar o jogo na tela de início (iPhone: passo a passo pelo Compartilhar do Safari;
// Android/desktop: botão que abre o prompt nativo). Some quando o jogo já está aberto como app.
import { lazy, Suspense, useState, useSyncExternalStore } from 'react';
import { canPromptInstall, isIos, isStandalone, promptInstall, subscribeInstall } from '../pwa';
import { PixelButton } from '../../ui/common/PixelButton';

const InstallPanel = lazy(() => import('./InstallPanel').then((m) => ({ default: m.InstallPanel })));

export function InstallHint() {
  const promptable = useSyncExternalStore(subscribeInstall, canPromptInstall, () => false);
  const [open, setOpen] = useState(false);
  if (isStandalone()) return null;
  const ios = isIos();
  if (!ios && !promptable) return null;
  return (
    <>
      <PixelButton className="mt-2 w-full py-1 text-[13px]" onClick={() => (ios ? setOpen(true) : void promptInstall())}>
        📲 {ios ? 'Instalar no iPhone (tela de início)' : 'Instalar o app'}
      </PixelButton>
      {open && (
        <Suspense fallback={null}>
          <InstallPanel onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
