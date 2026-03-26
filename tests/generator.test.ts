import { describe, expect, it } from "vitest";
import { generateMapSafe } from "../src/engine/generator";
import { normalizeParams } from "../src/shared/params";
import { decodeGmap, encodeGmap } from "../src/storage/gmap";

const baseParams = normalizeParams({
  seed: "test-seed",
  mapSize: 128,
  worldType: "balanced",
  waterPct: 35,
  forestPct: 30,
  mountainPct: 18,
  riverDensityPer1mTiles: 1,
  villageDensityPer1mTiles: 2,
  townDensityPer1mTiles: 1,
  cityDensityPer1mTiles: 1,
  ruinsDensityPer1mTiles: 1,
  temperatureBias: 0,
  humidityPct: 50,
  roadLinksPerSettlement: 1,
  settlementsMinDistance: 6,
  ruinsMinDistanceToSettlement: 4
});

describe("generator", () => {
  it("is deterministic for same seed and params", () => {
    const mapA = generateMapSafe({ ...baseParams });
    const mapB = generateMapSafe({ ...baseParams });
    expect(mapA).toBeTruthy();
    expect(mapB).toBeTruthy();
    if (!mapA || !mapB) return;
    expect(Array.from(mapA.terrain)).toEqual(Array.from(mapB.terrain));
    expect(Array.from(mapA.hydro)).toEqual(Array.from(mapB.hydro));
    expect(Array.from(mapA.overlay)).toEqual(Array.from(mapB.overlay));
  });

  it("round-trips save/load without loss", async () => {
    const map = generateMapSafe({ ...baseParams });
    expect(map).toBeTruthy();
    if (!map) return;
    const encoded = await encodeGmap(map);
    const decoded = await decodeGmap(
      encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength)
    );
    expect(Array.from(decoded.terrain)).toEqual(Array.from(map.terrain));
    expect(Array.from(decoded.hydro)).toEqual(Array.from(map.hydro));
    expect(Array.from(decoded.overlay)).toEqual(Array.from(map.overlay));
  });

  it("detects CRC32 corruption", async () => {
    const map = generateMapSafe({ ...baseParams });
    expect(map).toBeTruthy();
    if (!map) return;
    const encoded = await encodeGmap(map);
    const corrupted = new Uint8Array(encoded);
    corrupted[corrupted.length - 10] ^= 0xff;
    await expect(
      decodeGmap(corrupted.buffer.slice(corrupted.byteOffset, corrupted.byteOffset + corrupted.byteLength))
    ).rejects.toThrow();
  });

  it("respects cancel", () => {
    const cancelled = generateMapSafe(
      { ...baseParams },
      {
        shouldCancel: () => true
      }
    );
    expect(cancelled).toBeNull();
  });
});
