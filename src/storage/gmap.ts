import { GenerationParams, MapData, WorldType, tileIndex } from "../shared/types";
import { crc32 } from "../shared/crc32";
import { OpenSimplex2S, noise01, octaveNoise2D } from "../engine/noise";
import { clamp01 } from "../shared/types";
import { createRng } from "../engine/rng";

const MAGIC = "GMAP";
const FILE_VERSION = 1;
const GENERATOR_VERSION = 1;
const ENDIANNESS_LITTLE = 1;

const WORLD_TYPE_MAP: Record<WorldType, number> = {
  archipelago: 0,
  balanced: 1,
  continental: 2
};

const WORLD_TYPE_LIST: WorldType[] = ["archipelago", "balanced", "continental"];

export async function encodeGmap(map: MapData): Promise<Uint8Array> {
  const size = map.size;
  const chunkSize = map.chunkSize;
  const chunksX = Math.ceil(size / chunkSize);
  const chunksY = Math.ceil(size / chunkSize);
  const chunkCount = chunksX * chunksY;

  const seedBytes = new TextEncoder().encode(map.seed);

  const headerLength =
    4 + // magic
    2 + // file_version
    2 + // generator_version
    1 + // endianness
    8 + // created_at
    4 + // map_size
    2 + // chunk_size
    1 + // world_type
    2 + // seed length
    seedBytes.length +
    4 * 13 + // params as float32
    2 + // chunk_count_x
    2; // chunk_count_y

  const tableLength = chunkCount * 16;
  const header = new ArrayBuffer(headerLength);
  const headerView = new DataView(header);
  let offset = 0;

  writeString(headerView, offset, MAGIC);
  offset += 4;
  headerView.setUint16(offset, FILE_VERSION, true);
  offset += 2;
  headerView.setUint16(offset, GENERATOR_VERSION, true);
  offset += 2;
  headerView.setUint8(offset, ENDIANNESS_LITTLE);
  offset += 1;
  headerView.setBigUint64(offset, BigInt(map.createdAt), true);
  offset += 8;
  headerView.setUint32(offset, size, true);
  offset += 4;
  headerView.setUint16(offset, chunkSize, true);
  offset += 2;
  headerView.setUint8(offset, WORLD_TYPE_MAP[map.worldType]);
  offset += 1;
  headerView.setUint16(offset, seedBytes.length, true);
  offset += 2;
  new Uint8Array(header, offset, seedBytes.length).set(seedBytes);
  offset += seedBytes.length;

  const params = map.params;
  const paramValues: number[] = [
    params.waterPct,
    params.forestPct,
    params.mountainPct,
    params.riverDensityPer1mTiles,
    params.villageDensityPer1mTiles,
    params.townDensityPer1mTiles,
    params.cityDensityPer1mTiles,
    params.ruinsDensityPer1mTiles,
    params.temperatureBias,
    params.humidityPct,
    params.roadLinksPerSettlement,
    params.settlementsMinDistance,
    params.ruinsMinDistanceToSettlement
  ];

  for (const value of paramValues) {
    headerView.setFloat32(offset, value, true);
    offset += 4;
  }

  headerView.setUint16(offset, chunksX, true);
  offset += 2;
  headerView.setUint16(offset, chunksY, true);
  offset += 2;

  const table = new ArrayBuffer(tableLength);
  const tableView = new DataView(table);
  const chunkDataBuffers: Uint8Array[] = [];
  let dataOffset = 0;

  for (let cy = 0; cy < chunksY; cy += 1) {
    for (let cx = 0; cx < chunksX; cx += 1) {
      const rawChunk = buildChunk(map, cx, cy);
      const rawCrc = crc32(rawChunk);
      const compressed = await gzip(rawChunk);

      const entryIndex = cy * chunksX + cx;
      const entryOffset = entryIndex * 16;

      tableView.setUint32(entryOffset, dataOffset, true);
      tableView.setUint32(entryOffset + 4, compressed.length, true);
      tableView.setUint32(entryOffset + 8, rawChunk.length, true);
      tableView.setUint32(entryOffset + 12, rawCrc, true);

      dataOffset += compressed.length;
      chunkDataBuffers.push(compressed);
    }
  }

  const chunkData = concatBuffers(chunkDataBuffers);
  const totalLength = headerLength + tableLength + chunkData.length + 4;
  const output = new Uint8Array(totalLength);
  let writeOffset = 0;
  output.set(new Uint8Array(header), writeOffset);
  writeOffset += headerLength;
  output.set(new Uint8Array(table), writeOffset);
  writeOffset += tableLength;
  output.set(chunkData, writeOffset);
  writeOffset += chunkData.length;

  const fileCrc = crc32(output.subarray(0, writeOffset));
  const crcView = new DataView(output.buffer);
  crcView.setUint32(writeOffset, fileCrc, true);

  return output;
}

export async function decodeGmap(buffer: ArrayBuffer): Promise<MapData> {
  const data = new Uint8Array(buffer);
  const view = new DataView(buffer);
  let offset = 0;

  const magic = readString(view, offset, 4);
  if (magic !== MAGIC) {
    throw new Error("Invalid GMAP file");
  }
  offset += 4;
  const fileVersion = view.getUint16(offset, true);
  offset += 2;
  if (fileVersion !== FILE_VERSION) {
    throw new Error(`Unsupported GMAP version ${fileVersion}`);
  }
  offset += 2; // generator_version
  offset += 1; // endianness
  const createdAt = Number(view.getBigUint64(offset, true));
  offset += 8;
  const size = view.getUint32(offset, true);
  offset += 4;
  const chunkSize = view.getUint16(offset, true);
  offset += 2;
  const worldTypeIndex = view.getUint8(offset);
  offset += 1;
  const seedLength = view.getUint16(offset, true);
  offset += 2;
  const seed = new TextDecoder().decode(new Uint8Array(buffer, offset, seedLength));
  offset += seedLength;

  const paramValues: number[] = [];
  for (let i = 0; i < 13; i += 1) {
    paramValues.push(view.getFloat32(offset, true));
    offset += 4;
  }

  const chunksX = view.getUint16(offset, true);
  offset += 2;
  const chunksY = view.getUint16(offset, true);
  offset += 2;

  const params: GenerationParams = {
    seed,
    mapSize: size,
    worldType: WORLD_TYPE_LIST[worldTypeIndex] ?? "balanced",
    waterPct: paramValues[0],
    forestPct: paramValues[1],
    mountainPct: paramValues[2],
    riverDensityPer1mTiles: paramValues[3],
    villageDensityPer1mTiles: paramValues[4],
    townDensityPer1mTiles: paramValues[5],
    cityDensityPer1mTiles: paramValues[6],
    ruinsDensityPer1mTiles: paramValues[7],
    temperatureBias: paramValues[8],
    humidityPct: paramValues[9],
    roadLinksPerSettlement: paramValues[10],
    settlementsMinDistance: paramValues[11],
    ruinsMinDistanceToSettlement: paramValues[12]
  };

  const tableOffset = offset;
  const tableLength = chunksX * chunksY * 16;
  const dataOffset = tableOffset + tableLength;

  const expectedCrc = view.getUint32(data.length - 4, true);
  const actualCrc = crc32(data.subarray(0, data.length - 4));
  if (expectedCrc !== actualCrc) {
    throw new Error("CRC32 mismatch");
  }

  const terrain = new Uint8Array(size * size);
  const hydro = new Uint8Array(size * size);
  const overlay = new Uint8Array(size * size);

  for (let cy = 0; cy < chunksY; cy += 1) {
    for (let cx = 0; cx < chunksX; cx += 1) {
      const entryIndex = cy * chunksX + cx;
      const entryOffset = tableOffset + entryIndex * 16;
      const chunkOffset = view.getUint32(entryOffset, true);
      const compressedSize = view.getUint32(entryOffset + 4, true);
      const uncompressedSize = view.getUint32(entryOffset + 8, true);
      const chunkCrc = view.getUint32(entryOffset + 12, true);

      const chunkStart = dataOffset + chunkOffset;
      const chunkEnd = chunkStart + compressedSize;
      const compressed = data.subarray(chunkStart, chunkEnd);
      const raw = await ungzip(compressed, uncompressedSize);
      if (crc32(raw) !== chunkCrc) {
        throw new Error("Chunk CRC32 mismatch");
      }
      writeChunkData(raw, size, chunkSize, cx, cy, terrain, hydro, overlay);
    }
  }

  const height = generateHeightField(size, seed, params.worldType, params);

  return {
    size,
    chunkSize,
    seed,
    worldType: params.worldType,
    createdAt,
    params,
    terrain,
    hydro,
    overlay,
    height
  };
}

function buildChunk(map: MapData, cx: number, cy: number): Uint8Array {
  const size = map.size;
  const chunkSize = map.chunkSize;
  const x0 = cx * chunkSize;
  const y0 = cy * chunkSize;
  const x1 = Math.min(size, x0 + chunkSize);
  const y1 = Math.min(size, y0 + chunkSize);
  const width = chunkSize;
  const raw = new Uint8Array(chunkSize * chunkSize * 3);

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const mapIndex = tileIndex(size, x, y);
      const localX = x - x0;
      const localY = y - y0;
      const localIndex = (localY * width + localX) * 3;
      raw[localIndex] = map.terrain[mapIndex];
      raw[localIndex + 1] = map.hydro[mapIndex];
      raw[localIndex + 2] = map.overlay[mapIndex];
    }
  }

  return raw;
}

function writeChunkData(
  raw: Uint8Array,
  size: number,
  chunkSize: number,
  cx: number,
  cy: number,
  terrain: Uint8Array,
  hydro: Uint8Array,
  overlay: Uint8Array
) {
  const x0 = cx * chunkSize;
  const y0 = cy * chunkSize;
  const x1 = Math.min(size, x0 + chunkSize);
  const y1 = Math.min(size, y0 + chunkSize);
  const width = chunkSize;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const localX = x - x0;
      const localY = y - y0;
      const localIndex = (localY * width + localX) * 3;
      const mapIndex = tileIndex(size, x, y);
      terrain[mapIndex] = raw[localIndex];
      hydro[mapIndex] = raw[localIndex + 1];
      overlay[mapIndex] = raw[localIndex + 2];
    }
  }
}

async function gzip(data: Uint8Array): Promise<Uint8Array> {
  const scope = typeof window === "undefined" ? globalThis : window;
  if ("CompressionStream" in scope) {
    const stream = new CompressionStream("gzip");
    const writer = stream.writable.getWriter();
    writer.write(new Uint8Array(data));
    writer.close();
    const compressed = await new Response(stream.readable).arrayBuffer();
    return new Uint8Array(compressed);
  }
  return data;
}

async function ungzip(data: Uint8Array, expectedSize: number): Promise<Uint8Array> {
  const scope = typeof window === "undefined" ? globalThis : window;
  if ("DecompressionStream" in scope) {
    const stream = new DecompressionStream("gzip");
    const writer = stream.writable.getWriter();
    writer.write(new Uint8Array(data));
    writer.close();
    const decompressed = await new Response(stream.readable).arrayBuffer();
    return new Uint8Array(decompressed);
  }
  if (data.length !== expectedSize) {
    throw new Error("Decompression unavailable");
  }
  return data;
}

function concatBuffers(buffers: Uint8Array[]): Uint8Array {
  const total = buffers.reduce((sum, buffer) => sum + buffer.length, 0);
  const result = new Uint8Array(total);
  let offset = 0;
  for (const buffer of buffers) {
    result.set(buffer, offset);
    offset += buffer.length;
  }
  return result;
}

function writeString(view: DataView, offset: number, value: string) {
  for (let i = 0; i < value.length; i += 1) {
    view.setUint8(offset + i, value.charCodeAt(i));
  }
}

function readString(view: DataView, offset: number, length: number): string {
  let result = "";
  for (let i = 0; i < length; i += 1) {
    result += String.fromCharCode(view.getUint8(offset + i));
  }
  return result;
}

function generateHeightField(
  size: number,
  seed: string,
  worldType: WorldType,
  params: GenerationParams
): Float32Array {
  const height = new Float32Array(size * size);
  const noise = new OpenSimplex2S(`${seed}:height`);
  const landRng = createRng(seed, "land");
  const blobs = createLandBlobs(worldType, size, landRng);
  const maskWeight = landMaskWeight(worldType);
  const options = {
    octaves: 5,
    lacunarity: 2.0,
    persistence: 0.5,
    baseScale: heightBaseScale(worldType, size)
  };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = tileIndex(size, x, y);
      const raw = noise01(octaveNoise2D(noise, x, y, options));
      const mask = landMaskValue(blobs, x, y);
      height[index] = clamp01(raw * (1 - maskWeight) + mask * maskWeight);
    }
  }

  return height;
}

interface Blob {
  x: number;
  y: number;
  radius: number;
  radiusSq: number;
}

function createLandBlobs(worldType: WorldType, size: number, rng = createRng("seed", "land")): Blob[] {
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

function landMaskWeight(worldType: WorldType): number {
  if (worldType === "archipelago") return 0.25;
  if (worldType === "balanced") return 0.35;
  return 0.55;
}

function heightBaseScale(worldType: WorldType, size: number): number {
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
