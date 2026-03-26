import { CHUNK_SIZE, tileIndex } from "./types";

export interface ChunkData {
  cx: number;
  cy: number;
  size: number;
  terrain: Uint8Array;
  hydro: Uint8Array;
  overlay: Uint8Array;
}

export function chunkDimensions(mapSize: number, chunkSize = CHUNK_SIZE): { x: number; y: number } {
  return {
    x: Math.ceil(mapSize / chunkSize),
    y: Math.ceil(mapSize / chunkSize)
  };
}

export function chunkBounds(
  mapSize: number,
  cx: number,
  cy: number,
  chunkSize = CHUNK_SIZE
): { x0: number; y0: number; x1: number; y1: number } {
  const x0 = cx * chunkSize;
  const y0 = cy * chunkSize;
  return {
    x0,
    y0,
    x1: Math.min(mapSize, x0 + chunkSize),
    y1: Math.min(mapSize, y0 + chunkSize)
  };
}

export function createChunkBuffers(chunkSize = CHUNK_SIZE): ChunkData {
  const total = chunkSize * chunkSize;
  return {
    cx: 0,
    cy: 0,
    size: chunkSize,
    terrain: new Uint8Array(total),
    hydro: new Uint8Array(total),
    overlay: new Uint8Array(total)
  };
}

export function writeChunk(
  chunk: ChunkData,
  mapSize: number,
  terrain: Uint8Array,
  hydro: Uint8Array,
  overlay: Uint8Array
): void {
  const { x0, y0, x1, y1 } = chunkBounds(mapSize, chunk.cx, chunk.cy, chunk.size);
  const width = chunk.size;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const mapIndex = tileIndex(mapSize, x, y);
      const localX = x - x0;
      const localY = y - y0;
      const localIndex = localY * width + localX;
      chunk.terrain[localIndex] = terrain[mapIndex];
      chunk.hydro[localIndex] = hydro[mapIndex];
      chunk.overlay[localIndex] = overlay[mapIndex];
    }
  }
}
