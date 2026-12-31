// Service worker do RPGZONES: deixa o jogo abrir rápido e funcionar sem internet depois da primeira visita.
// - Páginas (navegação): rede primeiro (pega a versão nova logo após publicar), cache se estiver offline.
// - Arquivos com hash no nome (assets/): nunca mudam, então vêm do cache sem baixar de novo.
// - Demais arquivos (ícones, manifest): cache primeiro, atualizando em segundo plano.
// - Chamadas à API do GitHub (sincronização de saves) nunca passam pelo cache.
// o build substitui a versão e a lista abaixo por todos os arquivos publicados (ver vite.config.ts)
const CACHE = 'rpgzones-mybyv80j';
const PRECACHE = ["./apple-touch-icon.png","./assets/account-pqj2F_fa.js","./assets/CloudPanel-_uUhrA90.js","./assets/core-BsFT7oiy.js","./assets/CreateCharacter-BpfSNrRJ.js","./assets/experience-ODtl2mTo.js","./assets/font-D2wnZyf8.xml","./assets/font-hHfcMZK4.png","./assets/fx-BZNwUCsG.png","./assets/GameScreen-Bzbb1KVs.js","./assets/icons-DXmUZFJz.png","./assets/index-DsLkTFi6.js","./assets/index-Dy5VI6pG.css","./assets/InstallPanel-Cu1JkQGR.js","./assets/minimap-Br5GkEkL.png","./assets/nunito-cyrillic-ext-wght-normal-D4X5GqEv.woff2","./assets/nunito-cyrillic-wght-normal-CY6AOgYE.woff2","./assets/nunito-latin-ext-wght-normal-CXYtwYOx.woff2","./assets/nunito-latin-wght-normal-BzFMHfZw.woff2","./assets/nunito-vietnamese-wght-normal-U01xdrZh.woff2","./assets/objects-DETVqguV.png","./assets/phaser-B0Ef34k_.js","./assets/phaser-DXXWZowi.js","./assets/pixelify-sans-cyrillic-700-normal-CYtG5Rfp.woff2","./assets/pixelify-sans-latin-700-normal-D3Xxx3QE.woff2","./assets/pixelify-sans-latin-ext-700-normal-ClyJstAh.woff2","./assets/primitives-CHe_o6dp.js","./assets/react-CmYJyJek.js","./assets/season-B5IolHq1.js","./assets/tiles-D_LKPmlJ.png","./assets/ui_button-DXxGoseo.png","./assets/ui_button_gold-BucpPLfS.png","./assets/ui_button_gold_pressed-xRXTJSOC.png","./assets/ui_button_pressed-B8E9w27a.png","./assets/ui_joystick_base-AJpky_Pi.png","./assets/ui_joystick_knob-CLkd5Xgb.png","./assets/ui_panel_dark-D9yMCqhm.png","./assets/ui_panel_parchment-VHn-Hp6D.png","./assets/ui_slot-ucSC62a8.png","./assets/ui_slot_parchment-DvqFBmHF.png","./assets/ui_title_bg-DIVbYa5e.png","./assets/ui_tooltip-DOv0FBZ8.png","./favicon.png","./icon-192.png","./icon-512.png","./icon-maskable-480.png","./index.html","./manifest.webmanifest"];
const SHELL = ['./', ...PRECACHE];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k.startsWith('rpgzones-')).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // GitHub API, fontes externas: direto pela rede
  if (req.mode === 'navigate') {
    event.respondWith(
      // no-cache: sempre confere com o servidor (o GitHub Pages guarda a página por até 10 min)
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./index.html', copy));
          return res;
        })
        .catch(() => caches.match('./index.html', { ignoreVary: true }).then((r) => r || caches.match('./', { ignoreVary: true }))),
    );
    return;
  }
  event.respondWith(
    // ignoreVary: scripts de módulo mandam "Origin" e o servidor pode responder com "Vary: Origin"
    caches.match(req, { ignoreVary: true }).then((cached) => {
      if (cached && url.pathname.includes('/assets/')) return cached;
      const network = fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    }),
  );
});
