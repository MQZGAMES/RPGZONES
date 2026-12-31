// Números de dano desenhados com uma fonte de bitmap feita na hora a partir da fonte do jogo.
// Um Text do Phaser cria um canvas e sobe uma textura nova por número (caro no celular, com vários golpes por
// segundo); aqui os dígitos ficam numa textura só, e cada número é um punhado de quads na mesma leva de desenho.
import type Phaser from 'phaser';
import { WORLD_FONT, dprSafe, getWorldTextZoom } from './text';

const GLYPHS = '0123456789+-!▲▼';

/** Fonte no tamanho pedido (px CSS), criada uma vez por tamanho. Glifos brancos com borda escura: a cor vem do tint. */
function fontKey(scene: Phaser.Scene, size: number): { key: string; px: number } {
  const px = Math.round(size * dprSafe());
  const key = `dmgfont${px}`;
  if (scene.cache.bitmapFont.has(key)) return { key, px };
  const stroke = Math.max(3, Math.round(px * 0.26));
  const pad = Math.ceil(stroke / 2) + 1;
  const h = Math.ceil(px * 1.25) + pad * 2;
  const font = `900 ${px}px ${WORLD_FONT}`;
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = font;
  const adv = [...GLYPHS].map((g) => probe.measureText(g).width);
  const width = adv.reduce((s, a) => s + Math.ceil(a) + pad * 2 + 1, 0);
  const tex = scene.textures.createCanvas(key, width, h)!;
  const ctx = tex.getContext();
  ctx.font = font;
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  ctx.lineWidth = stroke;
  ctx.strokeStyle = '#120d18';
  ctx.fillStyle = '#ffffff';
  const chars: Record<number, object> = {};
  let x = 0;
  [...GLYPHS].forEach((g, i) => {
    const w = Math.ceil(adv[i]!) + pad * 2;
    ctx.strokeText(g, x + pad, pad + px);
    ctx.fillText(g, x + pad, pad + px);
    chars[g.charCodeAt(0)] = {
      x,
      y: 0,
      width: w,
      height: h,
      centerX: Math.floor(w / 2),
      centerY: Math.floor(h / 2),
      xOffset: -pad,
      yOffset: 0,
      xAdvance: adv[i]!,
      data: {},
      kerning: {},
      u0: x / width,
      v0: 0,
      u1: (x + w) / width,
      v1: 1,
    };
    x += w + 1;
  });
  tex.refresh();
  scene.cache.bitmapFont.add(key, {
    data: { font: key, size: px, lineHeight: h, retroFont: false, chars },
    texture: key,
    frame: null,
  });
  return { key, px };
}

/** Número na escala da tela (nítido em qualquer zoom), centralizado e apoiado na base. */
export function damageNumber(
  scene: Phaser.Scene,
  x: number,
  y: number,
  text: string,
  size: number,
  color: number,
): Phaser.GameObjects.BitmapText {
  const f = fontKey(scene, size);
  return scene.add
    .bitmapText(x, y, f.key, text, f.px)
    .setOrigin(0.5, 1)
    .setTint(color)
    .setScale(1 / getWorldTextZoom());
}
