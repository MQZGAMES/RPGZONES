// A* em grade com 8 direções (sem cortar quinas de paredes) e linha de visão por Bresenham.
import type { TilePos } from '../../domain/value-objects/position';

export type Passable = (x: number, y: number) => boolean;

const SQRT2 = Math.SQRT2;
/** The 8 directions, in the order the search tries them. */
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DY = [0, 0, 1, -1, 1, -1, 1, -1];

/** Movimento diagonal só é permitido se as duas células ortogonais adjacentes forem livres (estáticas). */
export function canStep(staticFree: Passable, x: number, y: number, dx: number, dy: number): boolean {
  if (dx !== 0 && dy !== 0) return staticFree(x + dx, y) && staticFree(x, y + dy);
  return true;
}

/** Heap mínimo de (chave, valor) em dois arrays de números (sem um objeto por item: menos coleta de lixo). */
class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(v: number, k: number) {
    const K = this.k;
    const V = this.v;
    K.push(k);
    V.push(v);
    let i = K.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (K[p]! <= k) break;
      K[i] = K[p]!;
      V[i] = V[p]!;
      i = p;
    }
    K[i] = k;
    V[i] = v;
  }
  pop(): number {
    const K = this.k;
    const V = this.v;
    const top = V[0]!;
    const lk = K.pop()!;
    const lv = V.pop()!;
    if (K.length) {
      const n = K.length;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let m = -1;
        let best = lk;
        if (l < n && K[l]! < best) {
          m = l;
          best = K[l]!;
        }
        if (r < n && K[r]! < best) {
          m = r;
          best = K[r]!;
        }
        if (m < 0) break;
        K[i] = best;
        V[i] = V[m]!;
        i = m;
      }
      K[i] = lk;
      V[i] = lv;
    }
    return top;
  }
}

/**
 * Memória reaproveitada entre as buscas (uma por mapa de tamanho W×H): custo, pai e "visto/fechado" marcados com um
 * número de geração — zerar tudo a cada busca custaria mais que a própria busca. Antes eram Map/Set novos por busca,
 * o maior custo do jogo com muitos personagens andando.
 */
let cap = 0;
let gCost = new Float64Array(0);
let parentOf = new Int32Array(0);
let seenGen = new Uint32Array(0);
let closedGen = new Uint32Array(0);
let gen = 0;
function nextGen(n: number): number {
  if (cap < n) {
    cap = n;
    gCost = new Float64Array(n);
    parentOf = new Int32Array(n);
    seenGen = new Uint32Array(n);
    closedGen = new Uint32Array(n);
    gen = 0;
  }
  if (++gen >= 0xffffffff) {
    seenGen.fill(0);
    closedGen.fill(0);
    gen = 1;
  }
  return gen;
}

export interface PathOptions {
  width: number;
  height: number;
  /**
   * Extra cost of entering the cell (0 = plain floor), or, when it cannot be entered, `-1 - cost` (the goal itself
   * may be occupied: the path ends there and still pays the cost). Only called for cells inside the map.
   */
  enterCost: (x: number, y: number) => number;
  /** Célula livre de obstáculos estáticos (para a regra das quinas). */
  staticFree: Passable;
  maxNodes?: number;
  /** Aceita parar a esta distância (Chebyshev) do destino — útil para alvos ocupados. */
  stopWithin?: number;
}

/** Retorna os passos (sem a origem) até o destino, ou null se não houver caminho. */
export function findPath(from: TilePos, to: TilePos, o: PathOptions): TilePos[] | null {
  const W = o.width;
  const H = o.height;
  if (to.x < 0 || to.y < 0 || to.x >= W || to.y >= H) return null;
  const stop = o.stopWithin ?? 0;
  const done = (x: number, y: number) => Math.max(Math.abs(x - to.x), Math.abs(y - to.y)) <= stop;
  if (done(from.x, from.y)) return [];
  const maxNodes = o.maxNodes ?? 4000;
  const start = from.y * W + from.x;
  const G = nextGen(W * H);
  gCost[start] = 0;
  seenGen[start] = G;
  const heap = new MinHeap();
  const h = (x: number, y: number) => {
    const dx = Math.abs(x - to.x);
    const dy = Math.abs(y - to.y);
    return Math.max(dx, dy) + (SQRT2 - 1) * Math.min(dx, dy);
  };
  heap.push(start, h(from.x, from.y));
  let expanded = 0;
  while (heap.size) {
    const cur = heap.pop();
    if (closedGen[cur] === G) continue;
    closedGen[cur] = G;
    const cx = cur % W;
    const cy = (cur - cx) / W;
    if (done(cx, cy)) {
      const out: TilePos[] = [];
      let n = cur;
      while (n !== start) {
        out.push({ x: n % W, y: Math.floor(n / W) });
        n = parentOf[n]!;
      }
      return out.reverse();
    }
    if (++expanded > maxNodes) return null;
    const gc = gCost[cur]!;
    for (let k = 0; k < 8; k++) {
      const dx = DX[k]!;
      const dy = DY[k]!;
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const ni = ny * W + nx;
      if (closedGen[ni] === G) continue;
      const isGoal = nx === to.x && ny === to.y;
      let extra = o.enterCost(nx, ny);
      if (extra < 0) {
        if (!isGoal) continue;
        extra = -1 - extra;
      }
      if (isGoal && stop === 0 && !o.staticFree(nx, ny)) continue;
      if (dx !== 0 && dy !== 0 && !(o.staticFree(nx, cy) && o.staticFree(cx, ny))) continue;
      const ng = gc + (dx !== 0 && dy !== 0 ? SQRT2 : 1) + extra;
      if (seenGen[ni] !== G || ng < gCost[ni]!) {
        gCost[ni] = ng;
        seenGen[ni] = G;
        parentOf[ni] = cur;
        heap.push(ni, ng + h(nx, ny));
      }
    }
  }
  return null;
}

/** Linha de visão: nenhuma célula intermediária pode bloquear a visão. */
export function lineOfSight(a: TilePos, b: TilePos, blocks: Passable): boolean {
  let x0 = a.x;
  let y0 = a.y;
  const dx = Math.abs(b.x - x0);
  const dy = -Math.abs(b.y - y0);
  const sx = x0 < b.x ? 1 : -1;
  const sy = y0 < b.y ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    if (x0 === b.x && y0 === b.y) return true;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
    if (x0 === b.x && y0 === b.y) return true;
    if (blocks(x0, y0)) return false;
  }
}
