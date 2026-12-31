// Telhados como camadas independentes por construção. Ao entrar, o telhado some suavemente e revela
// o interior no mesmo mapa (sem troca de cena). Atrás da construção, o telhado fica translúcido.
// Cada telhado é uma textura própria na memória do vídeo: só existe enquanto a construção está perto da câmera.
import type Phaser from 'phaser';
import type { BuildingDef, GameMap } from '../world/GameMap';
import { isPeekingInside, roofRows, roofTileName } from '../world/roof';
import { DEPTH } from './depth';

interface Roof {
  b: BuildingDef;
  /** Área do desenho, em pixels do mundo. */
  x: number;
  y: number;
  w: number;
  h: number;
  img: Phaser.GameObjects.RenderTexture | null;
  alpha: number;
}

type View = { x: number; y: number; right: number; bottom: number };

const CHIMNEY_EXTRA = 20;
/** Distância da câmera (pixels) em que o telhado é desenhado, antes de aparecer na tela. */
const BUILD_MARGIN = 160;
/** Distância em que a textura é devolvida: bem maior, para não refazer ao andar de um lado para o outro. */
const DROP_MARGIN = 640;

const near = (r: Roof, v: View, m: number) => r.x < v.right + m && r.x + r.w > v.x - m && r.y < v.bottom + m && r.y + r.h > v.y - m;

export class RoofView {
  private readonly roofs: Roof[];
  /** O vídeo perdeu a memória (celular voltando do segundo plano): refaz os telhados no próximo quadro. */
  private readonly onRestore = () => this.dropAll();

  constructor(
    private readonly scene: Phaser.Scene,
    map: GameMap,
    private readonly tileNames: Record<string, number>,
  ) {
    this.roofs = map.buildings.map((b) => {
      const { top, bottom } = roofRows(b);
      return { b, x: b.x * 16, y: top * 16 - CHIMNEY_EXTRA, w: b.w * 16, h: (bottom - top + 1) * 16 + CHIMNEY_EXTRA, img: null, alpha: 1 };
    });
    scene.game.renderer.on('restorewebgl', this.onRestore);
  }

  private build(r: Roof): void {
    const { b } = r;
    const { top, bottom } = roofRows(b);
    const rt = this.scene.add.renderTexture(r.x, r.y, r.w, r.h).setOrigin(0, 0);
    for (let y = top; y <= bottom; y++)
      for (let x = b.x; x < b.x + b.w; x++) rt.drawFrame('tiles', this.tileNames[roofTileName(b, x, y)]!, (x - b.x) * 16, (y - top) * 16 + CHIMNEY_EXTRA);
    if (b.chimneyX !== undefined) {
      const ch = this.scene.textures.getFrame('objects', 'chimney');
      rt.drawFrame('objects', 'chimney', (b.chimneyX - b.x) * 16 + 2, CHIMNEY_EXTRA + 16 - ch.height + 6);
    }
    if (b.wall === 'marble') {
      // emblema solar dourado no telhado do templo
      const mid = Math.floor(b.w / 2) * 16;
      rt.drawFrame('icons', 'ui_star', mid, CHIMNEY_EXTRA + 18);
    }
    // a profundidade segue a linha da fachada: o que está ao sul da casa fica por cima do telhado
    rt.setDepth(DEPTH.ySortBase + (b.y + b.h) * 16 - 0.5);
    r.img = rt;
  }

  private dropAll(): void {
    for (const r of this.roofs) {
      r.img?.destroy();
      r.img = null;
    }
  }

  /** Atualiza a opacidade conforme a posição do jogador (em tiles fracionários). */
  update(deltaMs: number, insideId: string | null, px: number, py: number, tileX: number, tileY: number, view: View): void {
    const k = 1 - Math.exp(-deltaMs / 90);
    let built = false;
    for (const r of this.roofs) {
      const { top, bottom } = roofRows(r.b);
      let target = 1;
      if (insideId === r.b.id || isPeekingInside(r.b, tileX, tileY)) target = 0;
      else if (px > r.b.x - 0.6 && px < r.b.x + r.b.w - 0.4 && py >= top - 1.5 && py <= bottom) target = 0.45;
      r.alpha += (target - r.alpha) * k;
      if (Math.abs(r.alpha - target) < 0.01) r.alpha = target;
      if (!r.img) {
        // o que já está na tela sai na hora; os próximos, um por quadro, antes de a câmera chegar
        const onScreen = near(r, view, 0);
        if (!onScreen && (built || !near(r, view, BUILD_MARGIN))) continue;
        this.build(r);
        built = true;
      } else if (!near(r, view, DROP_MARGIN)) {
        r.img.destroy();
        r.img = null;
        continue;
      }
      r.img!.setAlpha(r.alpha);
      r.img!.setVisible(r.alpha > 0.01);
    }
  }

  /** Quantos telhados existem de verdade agora (para testes). */
  get count(): number {
    return this.roofs.filter((r) => r.img).length;
  }

  destroy(): void {
    this.scene.game.renderer?.off('restorewebgl', this.onRestore);
  }
}
