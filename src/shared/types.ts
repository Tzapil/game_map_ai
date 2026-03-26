export const TILE_WIDTH = 64;
export const TILE_HEIGHT = 32;
export const CHUNK_SIZE = 256;

export enum Terrain {
  DeepOcean = 0,
  ShallowWater = 1,
  Coast = 2,
  Plains = 3,
  Forest = 4,
  Swamp = 5,
  Hills = 6,
  Mountains = 7,
  Desert = 8,
  Tundra = 9,
  Snowfield = 10
}

export enum Hydro {
  None = 0,
  River = 1,
  Lake = 2
}

export enum Overlay {
  Road = 1 << 0,
  Bridge = 1 << 1,
  Village = 1 << 2,
  Town = 1 << 3,
  City = 1 << 4,
  Ruins = 1 << 5
}

export type OverlayMask = number;

export interface TileData {
  x: number;
  y: number;
  terrain: Terrain;
  hydro: Hydro;
  overlay: OverlayMask;
  height: number;
  moisture: number;
  temperature: number;
}

export interface MapData {
  size: number;
  chunkSize: number;
  seed: string;
  worldType: WorldType;
  createdAt: number;
  params: GenerationParams;
  terrain: Uint8Array;
  hydro: Uint8Array;
  overlay: Uint8Array;
  height: Float32Array;
}

export type WorldType = "archipelago" | "balanced" | "continental";

export interface GenerationParams {
  seed: string;
  mapSize: number;
  worldType: WorldType;
  waterPct: number;
  forestPct: number;
  mountainPct: number;
  riverDensityPer1mTiles: number;
  villageDensityPer1mTiles: number;
  townDensityPer1mTiles: number;
  cityDensityPer1mTiles: number;
  ruinsDensityPer1mTiles: number;
  temperatureBias: number;
  humidityPct: number;
  roadLinksPerSettlement: number;
  settlementsMinDistance: number;
  ruinsMinDistanceToSettlement: number;
}

export const TerrainNames: Record<Terrain, string> = {
  [Terrain.DeepOcean]: "deep_ocean",
  [Terrain.ShallowWater]: "shallow_water",
  [Terrain.Coast]: "coast",
  [Terrain.Plains]: "plains",
  [Terrain.Forest]: "forest",
  [Terrain.Swamp]: "swamp",
  [Terrain.Hills]: "hills",
  [Terrain.Mountains]: "mountains",
  [Terrain.Desert]: "desert",
  [Terrain.Tundra]: "tundra",
  [Terrain.Snowfield]: "snowfield"
};

export const HydroNames: Record<Hydro, string> = {
  [Hydro.None]: "none",
  [Hydro.River]: "river",
  [Hydro.Lake]: "lake"
};

export const OverlayNames: Record<Overlay, string> = {
  [Overlay.Road]: "road",
  [Overlay.Bridge]: "bridge",
  [Overlay.Village]: "village",
  [Overlay.Town]: "town",
  [Overlay.City]: "city",
  [Overlay.Ruins]: "ruins"
};

export function hasOverlay(mask: OverlayMask, overlay: Overlay): boolean {
  return (mask & overlay) === overlay;
}

export function addOverlay(mask: OverlayMask, overlay: Overlay): OverlayMask {
  return mask | overlay;
}

export function removeOverlay(mask: OverlayMask, overlay: Overlay): OverlayMask {
  return mask & ~overlay;
}

export function overlayList(mask: OverlayMask): string[] {
  const entries: string[] = [];
  (Object.keys(OverlayNames) as unknown as Overlay[]).forEach((key) => {
    if (hasOverlay(mask, key)) {
      entries.push(OverlayNames[key]);
    }
  });
  return entries;
}

export function isSettlement(mask: OverlayMask): boolean {
  return (
    hasOverlay(mask, Overlay.Village) ||
    hasOverlay(mask, Overlay.Town) ||
    hasOverlay(mask, Overlay.City)
  );
}

export function settlementOverlay(mask: OverlayMask): Overlay | null {
  if (hasOverlay(mask, Overlay.City)) return Overlay.City;
  if (hasOverlay(mask, Overlay.Town)) return Overlay.Town;
  if (hasOverlay(mask, Overlay.Village)) return Overlay.Village;
  return null;
}

export function isWater(terrain: Terrain): boolean {
  return (
    terrain === Terrain.DeepOcean ||
    terrain === Terrain.ShallowWater ||
    terrain === Terrain.Coast
  );
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function tileIndex(size: number, x: number, y: number): number {
  return y * size + x;
}

export function tileCoords(size: number, index: number): { x: number; y: number } {
  const y = Math.floor(index / size);
  const x = index - y * size;
  return { x, y };
}

export function chunkCoords(
  x: number,
  y: number,
  chunkSize = CHUNK_SIZE
): { cx: number; cy: number } {
  return {
    cx: Math.floor(x / chunkSize),
    cy: Math.floor(y / chunkSize)
  };
}

export function chunkIndex(
  size: number,
  x: number,
  y: number,
  chunkSize = CHUNK_SIZE
): number {
  const chunksX = Math.ceil(size / chunkSize);
  const cx = Math.floor(x / chunkSize);
  const cy = Math.floor(y / chunkSize);
  return cy * chunksX + cx;
}

export function mapBounds(size: number): { width: number; height: number } {
  return {
    width: size * TILE_WIDTH,
    height: size * TILE_HEIGHT
  };
}
