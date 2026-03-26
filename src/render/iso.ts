import { TILE_HEIGHT, TILE_WIDTH } from "../shared/types";

export interface Point {
  x: number;
  y: number;
}

export function tileToScreen(x: number, y: number): Point {
  return {
    x: (x - y) * (TILE_WIDTH / 2),
    y: (x + y) * (TILE_HEIGHT / 2)
  };
}

export function screenToTile(screenX: number, screenY: number): Point {
  const x = (screenX / (TILE_WIDTH / 2) + screenY / (TILE_HEIGHT / 2)) / 2;
  const y = (screenY / (TILE_HEIGHT / 2) - screenX / (TILE_WIDTH / 2)) / 2;
  return { x, y };
}

export function mapScreenBounds(size: number): { minX: number; maxX: number; minY: number; maxY: number } {
  const corners = [
    tileToScreen(0, 0),
    tileToScreen(size - 1, 0),
    tileToScreen(0, size - 1),
    tileToScreen(size - 1, size - 1)
  ];
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys)
  };
}
