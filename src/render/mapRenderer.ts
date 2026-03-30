import * as PIXI from "pixi.js";
import {
  Hydro,
  MapData,
  Overlay,
  Terrain,
  TILE_HEIGHT,
  TILE_WIDTH,
  hasOverlay,
  tileIndex
} from "../shared/types";
import { screenToTile, tileToScreen } from "./iso";
import type { TileTextureKey } from "./tileTextures";

const TERRAIN_COLORS: Record<Terrain, number> = {
  [Terrain.DeepOcean]: 0x2b4b7c,
  [Terrain.ShallowWater]: 0x4f77a8,
  [Terrain.Coast]: 0xd1c08d,
  [Terrain.Plains]: 0xa8b87a,
  [Terrain.Forest]: 0x6f8b4d,
  [Terrain.Swamp]: 0x7a8c6b,
  [Terrain.Hills]: 0x9a8a6a,
  [Terrain.Mountains]: 0x8b8b8b,
  [Terrain.Desert]: 0xd9c07a,
  [Terrain.Tundra]: 0xc9c9b8,
  [Terrain.Snowfield]: 0xefe8d8
};

const LAKE_COLOR = 0x3c6fa1;
const RIVER_COLOR = 0x2f7ab5;
const ROAD_COLOR = 0xb4b9c1;
const BRIDGE_COLOR = 0xf2d67a;
const INK_COLOR = 0x2f2620;

const BIOME_PRIORITY: Terrain[] = [
  Terrain.DeepOcean,
  Terrain.ShallowWater,
  Terrain.Coast,
  Terrain.Mountains,
  Terrain.Hills,
  Terrain.Desert,
  Terrain.Swamp,
  Terrain.Forest,
  Terrain.Tundra,
  Terrain.Snowfield,
  Terrain.Plains
];

export class MapRenderer {
  private app: PIXI.Application;
  private container: PIXI.Container;
  private baseLayer: PIXI.Graphics;
  private tileLayer: PIXI.Container;
  private transitionLayer: PIXI.Graphics;
  private overlayLayer: PIXI.Graphics;
  private selectionLayer: PIXI.Graphics;
  private tileTextures: Map<TileTextureKey, PIXI.Texture> | null = null;
  private map: MapData | null = null;
  private selection: { x: number; y: number } | null = null;
  private tileSprites: PIXI.Sprite[] = [];
  private tileSpriteIndex = 0;

  constructor(app: PIXI.Application) {
    this.app = app;
    this.container = new PIXI.Container();
    this.baseLayer = new PIXI.Graphics();
    this.tileLayer = new PIXI.Container();
    this.transitionLayer = new PIXI.Graphics();
    this.overlayLayer = new PIXI.Graphics();
    this.selectionLayer = new PIXI.Graphics();
    this.container.addChild(
      this.baseLayer,
      this.tileLayer,
      this.transitionLayer,
      this.overlayLayer,
      this.selectionLayer
    );
    this.app.stage.addChild(this.container);
  }

  setMap(map: MapData | null) {
    this.map = map;
    this.clear();
  }

  setSelection(tile: { x: number; y: number } | null) {
    this.selection = tile;
  }

  setTileTextures(textures: Map<TileTextureKey, PIXI.Texture>) {
    this.tileTextures = textures;
  }

  setTransform(offsetX: number, offsetY: number, zoom: number) {
    this.container.position.set(offsetX, offsetY);
    this.container.scale.set(zoom);
  }

  draw(viewportWidth: number, viewportHeight: number, offsetX: number, offsetY: number, zoom: number) {
    if (!this.map) return;

    this.baseLayer.clear();
    this.transitionLayer.clear();
    this.overlayLayer.clear();
    this.selectionLayer.clear();
    this.tileSpriteIndex = 0;

    const invScale = 1 / zoom;
    const corners = [
      screenToTile((-offsetX) * invScale, (-offsetY) * invScale),
      screenToTile((viewportWidth - offsetX) * invScale, (-offsetY) * invScale),
      screenToTile((-offsetX) * invScale, (viewportHeight - offsetY) * invScale),
      screenToTile((viewportWidth - offsetX) * invScale, (viewportHeight - offsetY) * invScale)
    ];

    const xs = corners.map((c) => c.x);
    const ys = corners.map((c) => c.y);
    let minX = Math.floor(Math.min(...xs)) - 2;
    let maxX = Math.ceil(Math.max(...xs)) + 2;
    let minY = Math.floor(Math.min(...ys)) - 2;
    let maxY = Math.ceil(Math.max(...ys)) + 2;

    minX = Math.max(0, minX);
    minY = Math.max(0, minY);
    maxX = Math.min(this.map.size - 1, maxX);
    maxY = Math.min(this.map.size - 1, maxY);

    const minSum = minX + minY;
    const maxSum = maxX + maxY;

    for (let sum = minSum; sum <= maxSum; sum += 1) {
      const startX = Math.max(minX, sum - maxY);
      const endX = Math.min(maxX, sum - minY);
      for (let x = startX; x <= endX; x += 1) {
        const y = sum - x;
        const index = tileIndex(this.map.size, x, y);
        const terrain = this.map.terrain[index] as Terrain;
        const hydro = this.map.hydro[index] as Hydro;
        const overlay = this.map.overlay[index];

        const screen = tileToScreen(x, y);
        const texture = this.getTileTexture(terrain, hydro);
        if (texture) {
          this.placeTileSprite(texture, screen.x, screen.y);
        } else {
          const color = hydro === Hydro.Lake ? LAKE_COLOR : TERRAIN_COLORS[terrain];
          this.drawDiamond(this.baseLayer, screen.x, screen.y, color);
        }

        const dominant = dominantNeighborTerrain(this.map, x, y, terrain);
        if (dominant !== terrain) {
          const overlayColor = TERRAIN_COLORS[dominant];
          this.drawInsetDiamond(this.transitionLayer, screen.x, screen.y, overlayColor, 0.45);
        }

        if (hydro === Hydro.River) {
          this.drawRiverOrRoad(
            this.overlayLayer,
            x,
            y,
            this.map.hydro,
            Hydro.River,
            RIVER_COLOR,
            true,
            zoom
          );
        }

        if (hasOverlay(overlay, Overlay.Road)) {
          const colorLine = hasOverlay(overlay, Overlay.Bridge) ? BRIDGE_COLOR : ROAD_COLOR;
          this.drawRiverOrRoad(
            this.overlayLayer,
            x,
            y,
            this.map.overlay,
            Overlay.Road,
            colorLine,
            true,
            zoom
          );
          if (hasOverlay(overlay, Overlay.Bridge)) {
            this.drawBridgeMarker(this.overlayLayer, screen.x, screen.y, zoom);
          }
        }

        if (hasOverlay(overlay, Overlay.City)) {
          this.drawSettlementIcon(this.overlayLayer, screen.x, screen.y, "city");
        } else if (hasOverlay(overlay, Overlay.Town)) {
          this.drawSettlementIcon(this.overlayLayer, screen.x, screen.y, "town");
        } else if (hasOverlay(overlay, Overlay.Village)) {
          this.drawSettlementIcon(this.overlayLayer, screen.x, screen.y, "village");
        }

        if (hasOverlay(overlay, Overlay.Ruins)) {
          this.drawSettlementIcon(this.overlayLayer, screen.x, screen.y, "ruins");
        }
      }
    }

    if (this.selection) {
      const { x, y } = this.selection;
      if (x >= 0 && y >= 0 && x < this.map.size && y < this.map.size) {
        const screen = tileToScreen(x, y);
        this.drawSelectionDiamond(this.selectionLayer, screen.x, screen.y, zoom);
      }
    }

    for (let i = this.tileSpriteIndex; i < this.tileSprites.length; i += 1) {
      this.tileSprites[i].visible = false;
    }
  }

  clear() {
    this.baseLayer.clear();
    this.transitionLayer.clear();
    this.overlayLayer.clear();
    this.selectionLayer.clear();
    for (const sprite of this.tileSprites) {
      sprite.visible = false;
    }
  }

  private drawDiamond(graphics: PIXI.Graphics, x: number, y: number, color: number) {
    graphics.beginFill(color);
    graphics.moveTo(x, y + TILE_HEIGHT / 2);
    graphics.lineTo(x + TILE_WIDTH / 2, y);
    graphics.lineTo(x + TILE_WIDTH, y + TILE_HEIGHT / 2);
    graphics.lineTo(x + TILE_WIDTH / 2, y + TILE_HEIGHT);
    graphics.closePath();
    graphics.endFill();
  }

  private drawTexturedDiamond(graphics: PIXI.Graphics, x: number, y: number, texture: PIXI.Texture) {
    const matrix = new PIXI.Matrix();
    matrix.translate(x, y);
    graphics
      .poly(
        [
          x,
          y + TILE_HEIGHT / 2,
          x + TILE_WIDTH / 2,
          y,
          x + TILE_WIDTH,
          y + TILE_HEIGHT / 2,
          x + TILE_WIDTH / 2,
          y + TILE_HEIGHT
        ],
        true
      )
      .fill({ texture, matrix });
  }

  private placeTileSprite(texture: PIXI.Texture, x: number, y: number) {
    const sprite = this.getTileSprite(texture);
    sprite.position.set(x, y);
  }

  private getTileSprite(texture: PIXI.Texture): PIXI.Sprite {
    let sprite: PIXI.Sprite;
    if (this.tileSpriteIndex < this.tileSprites.length) {
      sprite = this.tileSprites[this.tileSpriteIndex];
    } else {
      sprite = new PIXI.Sprite(texture);
      sprite.anchor.set(0, 0);
      this.tileSprites.push(sprite);
      this.tileLayer.addChild(sprite);
    }
    this.tileSpriteIndex += 1;
    sprite.texture = texture;
    sprite.visible = true;
    return sprite;
  }

  private drawSelectionDiamond(graphics: PIXI.Graphics, x: number, y: number, zoom: number) {
    const lineWidth = 2 / zoom;
    graphics.lineStyle(lineWidth, 0xffd166, 0.9);
    graphics.beginFill(0xffd166, 0.12);
    graphics.moveTo(x, y + TILE_HEIGHT / 2);
    graphics.lineTo(x + TILE_WIDTH / 2, y);
    graphics.lineTo(x + TILE_WIDTH, y + TILE_HEIGHT / 2);
    graphics.lineTo(x + TILE_WIDTH / 2, y + TILE_HEIGHT);
    graphics.closePath();
    graphics.endFill();
  }

  private drawInsetDiamond(
    graphics: PIXI.Graphics,
    x: number,
    y: number,
    color: number,
    alpha: number
  ) {
    const inset = 6;
    graphics.beginFill(color, alpha);
    graphics.moveTo(x + inset, y + TILE_HEIGHT / 2);
    graphics.lineTo(x + TILE_WIDTH / 2, y + inset);
    graphics.lineTo(x + TILE_WIDTH - inset, y + TILE_HEIGHT / 2);
    graphics.lineTo(x + TILE_WIDTH / 2, y + TILE_HEIGHT - inset);
    graphics.closePath();
    graphics.endFill();
  }

  private drawSettlementIcon(
    graphics: PIXI.Graphics,
    x: number,
    y: number,
    kind: "village" | "town" | "city" | "ruins"
  ) {
    const centerX = x + TILE_WIDTH / 2;
    const centerY = y + TILE_HEIGHT / 2;
    const ink = INK_COLOR;
    const size = kind === "city" ? 6 : kind === "town" ? 5 : 4;
    const alpha = kind === "ruins" ? 0.55 : 0.9;

    graphics.lineStyle({ width: 1.2, color: ink, alpha: 0.9, cap: "round", join: "round" });
    graphics.beginFill(ink, alpha);
    graphics.drawCircle(centerX, centerY, size);
    graphics.endFill();

    if (kind === "ruins") {
      graphics.moveTo(centerX - size, centerY - size);
      graphics.lineTo(centerX + size, centerY + size);
      graphics.moveTo(centerX - size, centerY + size);
      graphics.lineTo(centerX + size, centerY - size);
    }
  }

  private drawRiverOrRoad(
    graphics: PIXI.Graphics,
    x: number,
    y: number,
    source: Uint8Array,
    type: Hydro | Overlay,
    color: number,
    includeDiagonals = false,
    zoom = 1
  ) {
    const center = tileToScreen(x, y);
    const centerX = center.x + TILE_WIDTH / 2;
    const centerY = center.y + TILE_HEIGHT / 2;
    const lineWidth = this.getStrokeWidth(zoom);
    graphics.lineStyle({
      width: lineWidth,
      color,
      alpha: 0.9,
      cap: "round",
      join: "round"
    });

    const neighbors = includeDiagonals
      ? [
          { dx: 0, dy: -1 },
          { dx: 1, dy: 0 },
          { dx: 0, dy: 1 },
          { dx: -1, dy: 0 },
          { dx: 1, dy: -1 },
          { dx: 1, dy: 1 },
          { dx: -1, dy: 1 },
          { dx: -1, dy: -1 }
        ]
      : [
          { dx: 0, dy: -1 },
          { dx: 1, dy: 0 },
          { dx: 0, dy: 1 },
          { dx: -1, dy: 0 }
        ];

    for (const dir of neighbors) {
      const nx = x + dir.dx;
      const ny = y + dir.dy;
      if (!this.map) return;
      if (nx < 0 || ny < 0 || nx >= this.map.size || ny >= this.map.size) continue;
      const nIndex = tileIndex(this.map.size, nx, ny);
      const hasType =
        type === Hydro.River
          ? source[nIndex] === Hydro.River
          : hasOverlay(source[nIndex], type as Overlay);
      if (!hasType) continue;
      const nCenter = tileToScreen(nx, ny);
      const nCenterX = nCenter.x + TILE_WIDTH / 2;
      const nCenterY = nCenter.y + TILE_HEIGHT / 2;
      graphics.moveTo(centerX, centerY);
      graphics.lineTo(nCenterX, nCenterY);
    }

    this.drawRoadNode(graphics, centerX, centerY, color, zoom);
  }

  private drawBridgeMarker(graphics: PIXI.Graphics, x: number, y: number, zoom: number) {
    const centerX = x + TILE_WIDTH / 2;
    const centerY = y + TILE_HEIGHT / 2;
    const size = this.getNodeSize(zoom) * 1.6;
    graphics.lineStyle({
      width: this.getStrokeWidth(zoom) * 0.6,
      color: BRIDGE_COLOR,
      alpha: 0.95,
      cap: "round",
      join: "round"
    });
    graphics.beginFill(BRIDGE_COLOR, 0.35);
    graphics.moveTo(centerX, centerY - size);
    graphics.lineTo(centerX + size, centerY);
    graphics.lineTo(centerX, centerY + size);
    graphics.lineTo(centerX - size, centerY);
    graphics.closePath();
    graphics.endFill();
  }

  private drawRoadNode(graphics: PIXI.Graphics, x: number, y: number, color: number, zoom: number) {
    const size = this.getNodeSize(zoom);
    graphics.lineStyle(0);
    graphics.beginFill(color, 0.9);
    graphics.moveTo(x, y - size);
    graphics.lineTo(x + size, y);
    graphics.lineTo(x, y + size);
    graphics.lineTo(x - size, y);
    graphics.closePath();
    graphics.endFill();
  }

  private getTileTexture(terrain: Terrain, hydro: Hydro): PIXI.Texture | null {
    if (!this.tileTextures) return null;
    const key: TileTextureKey = hydro === Hydro.Lake ? "lake" : terrain;
    return this.tileTextures.get(key) ?? null;
  }

  private getStrokeWidth(zoom: number): number {
    const targetScreenWidth = 2.4;
    const maxMapWidth = TILE_WIDTH * 0.8;
    return Math.min(targetScreenWidth / zoom, maxMapWidth);
  }

  private getNodeSize(zoom: number): number {
    const targetScreenSize = 3.2;
    const maxMapSize = TILE_WIDTH * 0.8;
    return Math.min(targetScreenSize / zoom, maxMapSize);
  }

}

function dominantNeighborTerrain(map: MapData, x: number, y: number, self: Terrain): Terrain {
  const counts = new Map<Terrain, number>();
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= map.size || ny >= map.size) continue;
      const neighbor = map.terrain[tileIndex(map.size, nx, ny)] as Terrain;
      counts.set(neighbor, (counts.get(neighbor) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return self;
  let best = self;
  let bestCount = -1;
  for (const terrain of BIOME_PRIORITY) {
    const count = counts.get(terrain) ?? 0;
    if (count > bestCount) {
      bestCount = count;
      best = terrain;
    }
  }
  return best;
}
