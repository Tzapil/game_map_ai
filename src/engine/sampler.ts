import type { GenerationParams, MapData } from "../shared/types";
import { clamp01 } from "../shared/types";
import { noise01, octaveNoise2D, OpenSimplex2S } from "./noise";

export interface ClimateSampler {
  temperature(x: number, y: number): number;
  moisture(x: number, y: number): number;
}

export function createClimateSampler(map: MapData): ClimateSampler {
  const tempNoise = new OpenSimplex2S(`${map.seed}:temperature`);
  const moistureNoise = new OpenSimplex2S(`${map.seed}:moisture`);
  const size = map.size;
  const params = map.params;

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

  return {
    temperature: (x, y) =>
      adjustTemperature(noise01(octaveNoise2D(tempNoise, x, y, tempOptions)), params),
    moisture: (x, y) =>
      adjustMoisture(noise01(octaveNoise2D(moistureNoise, x, y, moistureOptions)), params)
  };
}

function adjustTemperature(value: number, params: GenerationParams): number {
  return clamp01(value + (params.temperatureBias / 100) * 0.25);
}

function adjustMoisture(value: number, params: GenerationParams): number {
  return clamp01(value * (params.humidityPct / 50));
}
