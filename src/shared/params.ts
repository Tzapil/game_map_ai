import type { GenerationParams, WorldType } from "./types";
import { clamp } from "./types";

export interface ParamRange {
  min: number;
  max: number;
  default: number;
}

export const PARAM_RANGES: Record<
  keyof Omit<GenerationParams, "seed" | "worldType" | "mapSize">,
  ParamRange
> = {
  waterPct: { min: 5, max: 80, default: 35 },
  forestPct: { min: 0, max: 75, default: 30 },
  mountainPct: { min: 0, max: 55, default: 18 },
  riverDensityPer1mTiles: { min: 0, max: 12, default: 2 },
  villageDensityPer1mTiles: { min: 0, max: 60, default: 10 },
  townDensityPer1mTiles: { min: 0, max: 20, default: 3 },
  cityDensityPer1mTiles: { min: 0, max: 8, default: 1 },
  ruinsDensityPer1mTiles: { min: 0, max: 25, default: 4 },
  temperatureBias: { min: -100, max: 100, default: 0 },
  humidityPct: { min: 0, max: 100, default: 50 },
  roadLinksPerSettlement: { min: 1, max: 4, default: 2 },
  settlementsMinDistance: { min: 3, max: 80, default: 12 },
  ruinsMinDistanceToSettlement: { min: 0, max: 60, default: 10 }
};

export const WORLD_PRESETS: Record<WorldType, Pick<GenerationParams, "waterPct" | "mountainPct" | "forestPct">> = {
  archipelago: { waterPct: 65, mountainPct: 12, forestPct: 28 },
  balanced: { waterPct: 35, mountainPct: 18, forestPct: 30 },
  continental: { waterPct: 20, mountainPct: 25, forestPct: 35 }
};

export function defaultParams(): GenerationParams {
  return {
    seed: "",
    mapSize: 256,
    worldType: "balanced",
    waterPct: PARAM_RANGES.waterPct.default,
    forestPct: PARAM_RANGES.forestPct.default,
    mountainPct: PARAM_RANGES.mountainPct.default,
    riverDensityPer1mTiles: PARAM_RANGES.riverDensityPer1mTiles.default,
    villageDensityPer1mTiles: PARAM_RANGES.villageDensityPer1mTiles.default,
    townDensityPer1mTiles: PARAM_RANGES.townDensityPer1mTiles.default,
    cityDensityPer1mTiles: PARAM_RANGES.cityDensityPer1mTiles.default,
    ruinsDensityPer1mTiles: PARAM_RANGES.ruinsDensityPer1mTiles.default,
    temperatureBias: PARAM_RANGES.temperatureBias.default,
    humidityPct: PARAM_RANGES.humidityPct.default,
    roadLinksPerSettlement: PARAM_RANGES.roadLinksPerSettlement.default,
    settlementsMinDistance: PARAM_RANGES.settlementsMinDistance.default,
    ruinsMinDistanceToSettlement: PARAM_RANGES.ruinsMinDistanceToSettlement.default
  };
}

export function applyWorldPreset(params: GenerationParams, worldType: WorldType): GenerationParams {
  const preset = WORLD_PRESETS[worldType];
  return {
    ...params,
    worldType,
    waterPct: preset.waterPct,
    mountainPct: preset.mountainPct,
    forestPct: preset.forestPct
  };
}

export function normalizeParams(raw: Partial<GenerationParams>): GenerationParams {
  const base = defaultParams();
  const worldType = raw.worldType ?? base.worldType;
  const merged = {
    ...base,
    ...raw,
    worldType
  } as GenerationParams;

  merged.mapSize = clamp(Math.floor(merged.mapSize), 128, 10000);
  if (Number.isNaN(merged.mapSize)) {
    merged.mapSize = base.mapSize;
  }

  merged.seed = typeof merged.seed === "string" ? merged.seed : base.seed;

  const mergedAny = merged as unknown as Record<string, number>;
  (Object.keys(PARAM_RANGES) as Array<keyof typeof PARAM_RANGES>).forEach((key) => {
    const range = PARAM_RANGES[key];
    const value = merged[key as keyof GenerationParams] as number;
    const normalized = clamp(Number.isFinite(value) ? value : range.default, range.min, range.max);
    mergedAny[key] = normalized;
  });

  return merged;
}

export function computeCountByDensity(densityPer1mTiles: number, size: number): number {
  return Math.floor((densityPer1mTiles * size * size) / 50_000);
}
