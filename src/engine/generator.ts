import {
  CHUNK_SIZE,
  GenerationParams,
  Hydro,
  MapData,
  Overlay,
  Terrain,
  clamp,
  clamp01,
  hasOverlay,
  isSettlement,
  isWater,
  tileIndex
} from "../shared/types";
import { computeCountByDensity, normalizeParams } from "../shared/params";
import { createRng, Rng } from "./rng";
import { noise01, octaveNoise2D, OpenSimplex2S } from "./noise";

export interface GenerationCallbacks {
  onProgress?: (stage: string, percent: number) => void;
  onStage?: (stage: string, durationMs: number) => void;
  shouldCancel?: () => boolean;
}

class CancelledError extends Error {
  constructor() {
    super("Generation cancelled");
  }
}

interface Blob {
  x: number;
  y: number;
  radius: number;
  radiusSq: number;
}

interface Settlement {
  index: number;
  x: number;
  y: number;
  overlay: Overlay;
}

interface HeightField {
  size: number;
  data: Float32Array;
}

export function generateMap(
  input: GenerationParams,
  callbacks: GenerationCallbacks = {}
): MapData {
  const params = normalizeParams(input);
  const seed = params.seed.trim() === "" ? randomSeed() : params.seed;
  params.seed = seed;

  const size = params.mapSize;
  const total = size * size;
  const height = new Float32Array(total);
  const terrain = new Uint8Array(total);
  const hydro = new Uint8Array(total);
  const overlay = new Uint8Array(total);

  const startTime = performance.now();

  const heightNoise = new OpenSimplex2S(`${seed}:height`);
  const moistureNoise = new OpenSimplex2S(`${seed}:moisture`);
  const tempNoise = new OpenSimplex2S(`${seed}:temperature`);

  const landRng = createRng(seed, "land");
  const riverRng = createRng(seed, "rivers");
  const settlementRng = createRng(seed, "settlements");
  const ruinRng = createRng(seed, "ruins");
  const roadRng = createRng(seed, "roads");
  const lakeRng = createRng(seed, "lakes");

  const blobs = createLandBlobs(params.worldType, size, landRng);
  const maskWeight = landMaskWeight(params.worldType);

  const heightOptions = {
    octaves: 5,
    lacunarity: 2.0,
    persistence: 0.5,
    baseScale: heightBaseScale(params.worldType, size)
  };

  stage("height", callbacks, () => {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const index = tileIndex(size, x, y);
        const raw = noise01(octaveNoise2D(heightNoise, x, y, heightOptions));
        const mask = landMaskValue(blobs, x, y);
        const blended = clamp01(raw * (1 - maskWeight) + mask * maskWeight);
        height[index] = blended;
      }
      reportProgress(callbacks, "height", (y + 1) / size);
      checkCancel(callbacks);
    }
  });

  const seaLevel = stage("sea_level", callbacks, () =>
    percentile(height, params.waterPct)
  );

  stage("water", callbacks, () => {
    for (let i = 0; i < total; i += 1) {
      const h = height[i];
      if (h < seaLevel - 0.14) {
        terrain[i] = Terrain.DeepOcean;
      } else if (h < seaLevel) {
        terrain[i] = Terrain.ShallowWater;
      } else {
        terrain[i] = Terrain.Plains;
      }
      hydro[i] = Hydro.None;
      overlay[i] = 0;
    }

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const index = tileIndex(size, x, y);
        const h = height[index];
        if (h < seaLevel || h >= seaLevel + 0.08) {
          continue;
        }
        if (hasNeighborWater(terrain, size, x, y)) {
          terrain[index] = Terrain.Coast;
        }
      }
      reportProgress(callbacks, "water", (y + 1) / size);
      checkCancel(callbacks);
    }
  });

  const landHeights = collectLandHeights(height, terrain);
  const mountainThreshold = stage("mountain_threshold", callbacks, () =>
    percentileArray(landHeights, 100 - params.mountainPct)
  );
  const hillsPct = clamp(params.mountainPct * 1.5, 5, 35);
  const hillThreshold = stage("hill_threshold", callbacks, () =>
    percentileArray(landHeights, 100 - params.mountainPct - hillsPct)
  );

  stage("mountains_hills", callbacks, () => {
    for (let i = 0; i < total; i += 1) {
      if (terrain[i] !== Terrain.Plains) {
        continue;
      }
      const h = height[i];
      if (h >= mountainThreshold) {
        terrain[i] = Terrain.Mountains;
      } else if (h >= hillThreshold) {
        terrain[i] = Terrain.Hills;
      }
    }
  });

  stage("climate", callbacks, () => {
    const tempOptions = {
      octaves: 3,
      lacunarity: 2.0,
      persistence: 0.5,
      baseScale: size / 3
    };
    const moistureOptions = {
      octaves: 4,
      lacunarity: 2.0,
      persistence: 0.5,
      baseScale: size / 6
    };

    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const index = tileIndex(size, x, y);
        if (terrain[index] !== Terrain.Plains) {
          continue;
        }
        const temperature = adjustTemperature(
          noise01(octaveNoise2D(tempNoise, x, y, tempOptions)),
          params.temperatureBias
        );
        const moisture = adjustMoisture(
          noise01(octaveNoise2D(moistureNoise, x, y, moistureOptions)),
          params.humidityPct
        );

        if (temperature < 0.18) {
          terrain[index] = Terrain.Snowfield;
        } else if (temperature < 0.3) {
          terrain[index] = Terrain.Tundra;
        } else if (moisture >= 0.78 && temperature >= 0.3 && temperature <= 0.75) {
          terrain[index] = Terrain.Swamp;
        } else if (temperature >= 0.7 && moisture < 0.28) {
          terrain[index] = Terrain.Desert;
        }
      }
      reportProgress(callbacks, "climate", (y + 1) / size);
      checkCancel(callbacks);
    }

    const forestCandidates: number[] = [];
    for (let i = 0; i < total; i += 1) {
      if (terrain[i] === Terrain.Plains) {
        forestCandidates.push(i);
      }
    }

    if (params.forestPct > 0 && forestCandidates.length > 0) {
      const moistureValues = new Float32Array(forestCandidates.length);
      for (let i = 0; i < forestCandidates.length; i += 1) {
        const index = forestCandidates[i];
        const { x, y } = coordsFromIndex(index, size);
        const moisture = adjustMoisture(
          noise01(octaveNoise2D(moistureNoise, x, y, moistureOptions)),
          params.humidityPct
        );
        moistureValues[i] = moisture;
      }
      const forestThreshold = percentileArray(moistureValues, 100 - params.forestPct);
      for (let i = 0; i < forestCandidates.length; i += 1) {
        const index = forestCandidates[i];
        const { x, y } = coordsFromIndex(index, size);
        const moisture = adjustMoisture(
          noise01(octaveNoise2D(moistureNoise, x, y, moistureOptions)),
          params.humidityPct
        );
        if (moisture >= forestThreshold) {
          terrain[index] = Terrain.Forest;
        }
      }
    }
  });

  stage("hydrology", callbacks, () => {
    generateRiversAndLakes(
      { size, data: height },
      terrain,
      hydro,
      riverRng,
      lakeRng,
      seaLevel,
      params,
      callbacks
    );
  });

  const settlements = stage("settlements", callbacks, () =>
    generateSettlements(
      size,
      terrain,
      hydro,
      overlay,
      settlementRng,
      params,
      callbacks
    )
  );

  stage("ruins", callbacks, () => {
    generateRuins(size, terrain, hydro, overlay, ruinRng, params, settlements, callbacks);
  });

  stage("roads", callbacks, () => {
    generateRoads(size, terrain, hydro, overlay, settlements, roadRng, params, callbacks);
  });

  const endTime = performance.now();
  callbacks.onStage?.("total", endTime - startTime);

  return {
    size,
    chunkSize: CHUNK_SIZE,
    seed,
    worldType: params.worldType,
    createdAt: Date.now(),
    params,
    terrain,
    hydro,
    overlay,
    height
  };
}

function stage<T>(
  name: string,
  callbacks: GenerationCallbacks,
  fn: () => T
): T {
  const start = performance.now();
  const result = fn();
  const duration = performance.now() - start;
  callbacks.onStage?.(name, duration);
  return result;
}

function reportProgress(callbacks: GenerationCallbacks, stageName: string, percent: number) {
  callbacks.onProgress?.(stageName, Math.round(percent * 100));
}

function checkCancel(callbacks: GenerationCallbacks) {
  if (callbacks.shouldCancel?.()) {
    throw new CancelledError();
  }
}

function randomSeed(): string {
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    const buffer = new Uint32Array(2);
    crypto.getRandomValues(buffer);
    return `${buffer[0].toString(16)}${buffer[1].toString(16)}`;
  }
  return `${Date.now().toString(16)}${Math.floor(performance.now()).toString(16)}`;
}

function createLandBlobs(worldType: GenerationParams["worldType"], size: number, rng: Rng): Blob[] {
  const blobs: Blob[] = [];
  const pushBlob = (radiusMin: number, radiusMax: number, count: number) => {
    for (let i = 0; i < count; i += 1) {
      const radius = rng.nextRange(radiusMin, radiusMax);
      const x = rng.nextRange(0, size - 1);
      const y = rng.nextRange(0, size - 1);
      blobs.push({ x, y, radius, radiusSq: radius * radius });
    }
  };

  if (worldType === "archipelago") {
    pushBlob(size * 0.04, size * 0.1, rng.nextInt(25, 45));
  } else if (worldType === "balanced") {
    pushBlob(size * 0.1, size * 0.2, rng.nextInt(6, 12));
  } else {
    pushBlob(size * 0.35, size * 0.55, rng.nextInt(1, 3));
    pushBlob(size * 0.08, size * 0.15, rng.nextInt(3, 6));
  }

  return blobs;
}

function landMaskWeight(worldType: GenerationParams["worldType"]): number {
  if (worldType === "archipelago") return 0.25;
  if (worldType === "balanced") return 0.35;
  return 0.55;
}

function heightBaseScale(worldType: GenerationParams["worldType"], size: number): number {
  if (worldType === "archipelago") return size / 8;
  if (worldType === "balanced") return size / 4;
  return size / 2;
}

function landMaskValue(blobs: Blob[], x: number, y: number): number {
  let maxValue = 0;
  for (const blob of blobs) {
    const dx = x - blob.x;
    const dy = y - blob.y;
    const distSq = dx * dx + dy * dy;
    if (distSq > blob.radiusSq) {
      continue;
    }
    const value = 1 - distSq / blob.radiusSq;
    if (value > maxValue) {
      maxValue = value;
    }
  }
  return maxValue;
}

function hasNeighborWater(terrain: Uint8Array, size: number, x: number, y: number): boolean {
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const neighbor = terrain[tileIndex(size, nx, ny)];
      if (neighbor === Terrain.DeepOcean || neighbor === Terrain.ShallowWater) {
        return true;
      }
    }
  }
  return false;
}

function collectLandHeights(height: Float32Array, terrain: Uint8Array): Float32Array {
  const values: number[] = [];
  for (let i = 0; i < height.length; i += 1) {
    const t = terrain[i];
    if (t === Terrain.DeepOcean || t === Terrain.ShallowWater) {
      continue;
    }
    values.push(height[i]);
  }
  return Float32Array.from(values);
}

function percentile(values: Float32Array, pct: number): number {
  const copy = Float32Array.from(values);
  return percentileArray(copy, pct);
}

function percentileArray(values: Float32Array, pct: number): number {
  if (values.length === 0) return 0;
  const clamped = clamp(pct, 0, 100);
  const k = Math.floor((clamped / 100) * (values.length - 1));
  return quickSelect(values, k);
}

function quickSelect(values: Float32Array, k: number): number {
  let left = 0;
  let right = values.length - 1;
  while (left <= right) {
    if (left === right) {
      return values[left];
    }
    const pivotIndex = Math.floor((left + right) / 2);
    const pivotNewIndex = partition(values, left, right, pivotIndex);
    if (k === pivotNewIndex) {
      return values[k];
    }
    if (k < pivotNewIndex) {
      right = pivotNewIndex - 1;
    } else {
      left = pivotNewIndex + 1;
    }
  }
  return values[k];
}

function partition(values: Float32Array, left: number, right: number, pivotIndex: number): number {
  const pivotValue = values[pivotIndex];
  swap(values, pivotIndex, right);
  let storeIndex = left;
  for (let i = left; i < right; i += 1) {
    if (values[i] < pivotValue) {
      swap(values, storeIndex, i);
      storeIndex += 1;
    }
  }
  swap(values, right, storeIndex);
  return storeIndex;
}

function swap(values: Float32Array, a: number, b: number) {
  const temp = values[a];
  values[a] = values[b];
  values[b] = temp;
}

function coordsFromIndex(index: number, size: number): { x: number; y: number } {
  const y = Math.floor(index / size);
  return { x: index - y * size, y };
}

function adjustTemperature(value: number, bias: number): number {
  return clamp01(value + (bias / 100) * 0.25);
}

function adjustMoisture(value: number, humidity: number): number {
  return clamp01(value * (humidity / 50));
}

function generateRiversAndLakes(
  height: HeightField,
  terrain: Uint8Array,
  hydro: Uint8Array,
  riverRng: Rng,
  lakeRng: Rng,
  seaLevel: number,
  params: GenerationParams,
  callbacks: GenerationCallbacks
): void {
  const size = height.size;
  const total = size * size;
  const riverCount = computeCountByDensity(params.riverDensityPer1mTiles, size);
  const sourceCandidates: number[] = [];

  for (let i = 0; i < total; i += 1) {
    const t = terrain[i];
    if (t === Terrain.Hills || t === Terrain.Mountains) {
      sourceCandidates.push(i);
    }
  }

  shuffleInPlace(sourceCandidates, riverRng);
  const sources = sourceCandidates.slice(0, Math.min(riverCount, sourceCandidates.length));
  sources.sort((a, b) => a - b);

  for (const source of sources) {
    traceRiver(height, terrain, hydro, source);
    checkCancel(callbacks);
  }

  const lowlandCount = Math.floor((size * size) / 1_000_000);
  if (lowlandCount > 0) {
    const lowlandCandidates: number[] = [];
    for (let i = 0; i < total; i += 1) {
      if (hydro[i] !== Hydro.None) continue;
      const t = terrain[i];
      if (t === Terrain.DeepOcean || t === Terrain.ShallowWater) continue;
      const h = height.data[i];
      if (h < seaLevel || h > seaLevel + 0.06) continue;
      const { x, y } = coordsFromIndex(i, size);
      if (hasNeighborSea(terrain, size, x, y)) continue;
      lowlandCandidates.push(i);
      if (i % 50000 === 0) checkCancel(callbacks);
    }
    shuffleInPlace(lowlandCandidates, lakeRng);
    const lakes = lowlandCandidates.slice(0, Math.min(lowlandCount, lowlandCandidates.length));
    for (const index of lakes) {
      hydro[index] = Hydro.Lake;
      checkCancel(callbacks);
    }
  }
}

function traceRiver(
  height: HeightField,
  terrain: Uint8Array,
  hydro: Uint8Array,
  startIndex: number
): void {
  const size = height.size;
  let current = startIndex;
  const maxSteps = size * size;

  for (let step = 0; step < maxSteps; step += 1) {
    if (hydro[current] === Hydro.River || hydro[current] === Hydro.Lake) {
      return;
    }
    if (isWater(terrain[current])) {
      return;
    }

    const { x, y } = coordsFromIndex(current, size);
    let bestIndex = -1;
    let bestHeight = Number.POSITIVE_INFINITY;

    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const nIndex = tileIndex(size, nx, ny);
        const nHeight = height.data[nIndex];
        if (nHeight < bestHeight || (nHeight === bestHeight && nIndex < bestIndex)) {
          bestHeight = nHeight;
          bestIndex = nIndex;
        }
      }
    }

    if (bestIndex === -1 || bestHeight >= height.data[current]) {
      hydro[current] = Hydro.Lake;
      return;
    }

    if (isWater(terrain[bestIndex]) || hydro[bestIndex] === Hydro.River) {
      hydro[current] = Hydro.River;
      return;
    }

    hydro[current] = Hydro.River;
    current = bestIndex;
  }
}

function hasNeighborSea(terrain: Uint8Array, size: number, x: number, y: number): boolean {
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const t = terrain[tileIndex(size, nx, ny)];
      if (t === Terrain.DeepOcean || t === Terrain.ShallowWater || t === Terrain.Coast) {
        return true;
      }
    }
  }
  return false;
}

function generateSettlements(
  size: number,
  terrain: Uint8Array,
  hydro: Uint8Array,
  overlay: Uint8Array,
  rng: Rng,
  params: GenerationParams,
  callbacks: GenerationCallbacks
): Settlement[] {
  const settlementCounts: Array<{ overlay: Overlay; count: number }> = [
    { overlay: Overlay.City, count: computeCountByDensity(params.cityDensityPer1mTiles, size) },
    { overlay: Overlay.Town, count: computeCountByDensity(params.townDensityPer1mTiles, size) },
    { overlay: Overlay.Village, count: computeCountByDensity(params.villageDensityPer1mTiles, size) }
  ];

  const candidates: number[] = [];
  const total = size * size;
  for (let i = 0; i < total; i += 1) {
    if (hydro[i] !== Hydro.None) continue;
    const t = terrain[i];
    if (t === Terrain.DeepOcean || t === Terrain.ShallowWater || t === Terrain.Mountains) {
      continue;
    }
    candidates.push(i);
    if (i % 50000 === 0) checkCancel(callbacks);
  }

  shuffleInPlace(candidates, rng);

  const settlements: Settlement[] = [];
  const minDistance = params.settlementsMinDistance;
  const grid = new Map<string, Settlement[]>();
  const cellSize = Math.max(1, minDistance);

  for (const entry of settlementCounts) {
    let remaining = entry.count;
    if (remaining <= 0) continue;
    for (const index of candidates) {
      if (remaining <= 0) break;
      if (overlay[index] !== 0) continue;
      const { x, y } = coordsFromIndex(index, size);
      if (!isFarEnough(x, y, grid, cellSize, minDistance)) continue;
      overlay[index] |= entry.overlay;
      const settlement: Settlement = { index, x, y, overlay: entry.overlay };
      settlements.push(settlement);
      addToGrid(settlement, grid, cellSize);
      remaining -= 1;
      if (remaining % 5 === 0) checkCancel(callbacks);
    }
  }

  return settlements;
}

function generateRuins(
  size: number,
  terrain: Uint8Array,
  hydro: Uint8Array,
  overlay: Uint8Array,
  rng: Rng,
  params: GenerationParams,
  settlements: Settlement[],
  callbacks: GenerationCallbacks
): void {
  const ruinsCount = computeCountByDensity(params.ruinsDensityPer1mTiles, size);
  if (ruinsCount <= 0) return;

  const settlementGrid = new Map<string, Settlement[]>();
  const minDistance = params.ruinsMinDistanceToSettlement;
  const cellSize = Math.max(1, minDistance);
  for (const settlement of settlements) {
    addToGrid(settlement, settlementGrid, cellSize);
  }

  const candidates: number[] = [];
  const total = size * size;
  for (let i = 0; i < total; i += 1) {
    if (hydro[i] !== Hydro.None) continue;
    if (overlay[i] !== 0) continue;
    const t = terrain[i];
    if (t === Terrain.DeepOcean || t === Terrain.ShallowWater || t === Terrain.Mountains) {
      continue;
    }
    candidates.push(i);
    if (i % 50000 === 0) checkCancel(callbacks);
  }

  shuffleInPlace(candidates, rng);

  let placed = 0;
  for (const index of candidates) {
    if (placed >= ruinsCount) break;
    const { x, y } = coordsFromIndex(index, size);
    if (!isFarEnough(x, y, settlementGrid, cellSize, minDistance)) continue;
    overlay[index] |= Overlay.Ruins;
    placed += 1;
    if (placed % 5 === 0) checkCancel(callbacks);
  }
}

function generateRoads(
  size: number,
  terrain: Uint8Array,
  hydro: Uint8Array,
  overlay: Uint8Array,
  settlements: Settlement[],
  rng: Rng,
  params: GenerationParams,
  callbacks: GenerationCallbacks
): void {
  if (settlements.length === 0) return;
  const links = params.roadLinksPerSettlement;
  const edges = new Set<string>();

  for (let i = 0; i < settlements.length; i += 1) {
    const origin = settlements[i];
    const distances = settlements
      .map((other, index) => ({
        index,
        dist: Math.hypot(origin.x - other.x, origin.y - other.y)
      }))
      .filter((entry) => entry.index !== i)
      .sort((a, b) => a.dist - b.dist)
      .slice(0, links);

    for (const entry of distances) {
      const a = Math.min(i, entry.index);
      const b = Math.max(i, entry.index);
      edges.add(`${a}:${b}`);
    }
  }

  const edgeList = Array.from(edges);
  shuffleInPlace(edgeList, rng);

  for (const edge of edgeList) {
    checkCancel(callbacks);
    const [aStr, bStr] = edge.split(":");
    const a = Number(aStr);
    const b = Number(bStr);
    const start = settlements[a];
    const goal = settlements[b];
    const path = findPath(size, terrain, hydro, overlay, start, goal);
    if (!path) continue;
    for (const index of path) {
      if (hasOverlay(overlay[index], Overlay.Ruins)) {
        continue;
      }
      overlay[index] |= Overlay.Road;
      if (terrain[index] === Terrain.ShallowWater || hydro[index] === Hydro.River) {
        overlay[index] |= Overlay.Bridge;
      }
    }
  }
}

function findPath(
  size: number,
  terrain: Uint8Array,
  hydro: Uint8Array,
  overlay: Uint8Array,
  start: Settlement,
  goal: Settlement
): number[] | null {
  const startIndex = start.index;
  const goalIndex = goal.index;

  const open = new PriorityQueue();
  open.push(startIndex, 0);

  const cameFrom = new Map<number, number>();
  const gScore = new Map<number, number>();
  gScore.set(startIndex, 0);

  while (!open.isEmpty()) {
    const current = open.pop();
    if (current === goalIndex) {
      return reconstructPath(cameFrom, current);
    }

    const { x, y } = coordsFromIndex(current, size);

    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
        const neighbor = tileIndex(size, nx, ny);
        const cost = tileCost(terrain, hydro, overlay, neighbor);
        if (!Number.isFinite(cost)) continue;
        const step = cost * (dx !== 0 && dy !== 0 ? 1.414 : 1);
        const tentative = (gScore.get(current) ?? Number.POSITIVE_INFINITY) + step;
        const existing = gScore.get(neighbor);
        if (existing !== undefined && tentative >= existing) continue;
        cameFrom.set(neighbor, current);
        gScore.set(neighbor, tentative);
        const heuristic = octileHeuristic(nx, ny, goal.x, goal.y);
        open.push(neighbor, tentative + heuristic);
      }
    }
  }

  return null;
}

function tileCost(
  terrain: Uint8Array,
  hydro: Uint8Array,
  overlay: Uint8Array,
  index: number
): number {
  if (hasOverlay(overlay[index], Overlay.Ruins)) return Number.POSITIVE_INFINITY;

  const t = terrain[index];
  const h = hydro[index];

  if (t === Terrain.Mountains) return Number.POSITIVE_INFINITY;
  if (t === Terrain.DeepOcean) return Number.POSITIVE_INFINITY;
  if (h === Hydro.Lake) return Number.POSITIVE_INFINITY;

  if (t === Terrain.ShallowWater) return 6.0;
  if (h === Hydro.River) return 4.5;

  let cost = 1;
  switch (t) {
    case Terrain.Plains:
      cost = 1.0;
      break;
    case Terrain.Forest:
      cost = 1.8;
      break;
    case Terrain.Desert:
      cost = 1.6;
      break;
    case Terrain.Tundra:
      cost = 1.7;
      break;
    case Terrain.Snowfield:
      cost = 2.2;
      break;
    case Terrain.Swamp:
      cost = 3.2;
      break;
    case Terrain.Hills:
      cost = 2.6;
      break;
    case Terrain.Coast:
      cost = 2.4;
      break;
    default:
      cost = 1.0;
  }

  if (hasOverlay(overlay[index], Overlay.Road)) return 0.2;
  if (isSettlement(overlay[index])) return 0.3;
  return cost;
}

function octileHeuristic(x0: number, y0: number, x1: number, y1: number): number {
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const min = Math.min(dx, dy);
  const max = Math.max(dx, dy);
  return (max - min) + min * 1.414;
}

function reconstructPath(cameFrom: Map<number, number>, current: number): number[] {
  const path = [current];
  let node = current;
  while (cameFrom.has(node)) {
    node = cameFrom.get(node) as number;
    path.push(node);
  }
  return path.reverse();
}

function shuffleInPlace<T>(array: T[], rng: Rng): void {
  for (let i = array.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng.next() * (i + 1));
    const temp = array[i];
    array[i] = array[j];
    array[j] = temp;
  }
}

function addToGrid(item: Settlement, grid: Map<string, Settlement[]>, cellSize: number) {
  const key = `${Math.floor(item.x / cellSize)}:${Math.floor(item.y / cellSize)}`;
  const bucket = grid.get(key);
  if (bucket) {
    bucket.push(item);
  } else {
    grid.set(key, [item]);
  }
}

function isFarEnough(
  x: number,
  y: number,
  grid: Map<string, Settlement[]>,
  cellSize: number,
  minDistance: number
): boolean {
  if (minDistance <= 0) return true;
  const cx = Math.floor(x / cellSize);
  const cy = Math.floor(y / cellSize);
  const range = 1;
  for (let dy = -range; dy <= range; dy += 1) {
    for (let dx = -range; dx <= range; dx += 1) {
      const key = `${cx + dx}:${cy + dy}`;
      const bucket = grid.get(key);
      if (!bucket) continue;
      for (const item of bucket) {
        const dist = Math.hypot(item.x - x, item.y - y);
        if (dist < minDistance) return false;
      }
    }
  }
  return true;
}

class PriorityQueue {
  private heap: Array<{ index: number; priority: number }> = [];

  push(index: number, priority: number): void {
    const node = { index, priority };
    this.heap.push(node);
    this.bubbleUp(this.heap.length - 1);
  }

  pop(): number {
    const root = this.heap[0];
    const last = this.heap.pop();
    if (!root) {
      throw new Error("Priority queue is empty");
    }
    if (last && this.heap.length > 0) {
      this.heap[0] = last;
      this.bubbleDown(0);
    }
    return root.index;
  }

  isEmpty(): boolean {
    return this.heap.length === 0;
  }

  private bubbleUp(index: number): void {
    let current = index;
    while (current > 0) {
      const parent = Math.floor((current - 1) / 2);
      if (this.heap[parent].priority <= this.heap[current].priority) break;
      [this.heap[parent], this.heap[current]] = [this.heap[current], this.heap[parent]];
      current = parent;
    }
  }

  private bubbleDown(index: number): void {
    let current = index;
    const length = this.heap.length;
    while (true) {
      const left = current * 2 + 1;
      const right = current * 2 + 2;
      let smallest = current;
      if (left < length && this.heap[left].priority < this.heap[smallest].priority) {
        smallest = left;
      }
      if (right < length && this.heap[right].priority < this.heap[smallest].priority) {
        smallest = right;
      }
      if (smallest === current) break;
      [this.heap[current], this.heap[smallest]] = [this.heap[smallest], this.heap[current]];
      current = smallest;
    }
  }
}

export function generateMapSafe(
  input: GenerationParams,
  callbacks: GenerationCallbacks = {}
): MapData | null {
  try {
    return generateMap(input, callbacks);
  } catch (error) {
    if (error instanceof CancelledError) {
      return null;
    }
    throw error;
  }
}
