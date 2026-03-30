import * as PIXI from "pixi.js";
import { Terrain } from "../shared/types";

export type TileTextureKey = Terrain | "lake";

const TILE_TEXTURE_URLS: Array<[TileTextureKey, string]> = [
  [Terrain.DeepOcean, "/textures/deep-ocean.png"],
  [Terrain.ShallowWater, "/textures/shallow-water.png"],
  [Terrain.Coast, "/textures/coast.png"],
  [Terrain.Plains, "/textures/plains.png"],
  [Terrain.Forest, "/textures/forest.png"],
  [Terrain.Swamp, "/textures/swamp.png"],
  [Terrain.Hills, "/textures/hills.png"],
  [Terrain.Mountains, "/textures/mountains.png"],
  [Terrain.Desert, "/textures/desert.png"],
  [Terrain.Tundra, "/textures/tundra.png"],
  [Terrain.Snowfield, "/textures/snowfield.png"],
  ["lake", "/textures/lake.png"]
];

export async function loadTileTextures(): Promise<Map<TileTextureKey, PIXI.Texture>> {
  const entries = await Promise.all(
    TILE_TEXTURE_URLS.map(async ([key, url]) => {
      const texture = (await PIXI.Assets.load(url)) as PIXI.Texture;
      return [key, texture] as const;
    })
  );
  return new Map(entries);
}
