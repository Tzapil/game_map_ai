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

const TERRAIN_COLORS: Record<Terrain, number> = {
  [Terrain.DeepOcean]: 0x0b2a4a,
  [Terrain.ShallowWater]: 0x1e5a7a,
  [Terrain.Coast]: 0x3c8fa0,
  [Terrain.Plains]: 0x4f8a4f,
  [Terrain.Forest]: 0x2d5a36,
  [Terrain.Swamp]: 0x335e50,
  [Terrain.Hills]: 0x6f7b4a,
  [Terrain.Mountains]: 0x6b6f78,
  [Terrain.Desert]: 0xb79c54,
  [Terrain.Tundra]: 0x7f8c85,
  [Terrain.Snowfield]: 0xdde6f0
};

const LAKE_COLOR = 0x1d5e9a;
const RIVER_COLOR = 0x2f7ab5;
const ROAD_COLOR = 0xb4b9c1;
const BRIDGE_COLOR = 0xf2d67a;
const SETTLEMENT_COLORS: Record<string, number> = {
  village: 0xe3d37a,
  town: 0xe0a44a,
  city: 0xd86a6a,
  ruins: 0x9aa2ad
};

type TileTextureKey = Terrain | "lake";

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
  private transitionLayer: PIXI.Graphics;
  private overlayLayer: PIXI.Graphics;
  private selectionLayer: PIXI.Graphics;
  private tileTextures: Map<TileTextureKey, PIXI.Texture>;
  private map: MapData | null = null;
  private selection: { x: number; y: number } | null = null;

  constructor(app: PIXI.Application) {
    this.app = app;
    this.container = new PIXI.Container();
    this.baseLayer = new PIXI.Graphics();
    this.transitionLayer = new PIXI.Graphics();
    this.overlayLayer = new PIXI.Graphics();
    this.selectionLayer = new PIXI.Graphics();
    this.container.addChild(this.baseLayer, this.transitionLayer, this.overlayLayer, this.selectionLayer);
    this.app.stage.addChild(this.container);
    this.tileTextures = buildTileTextures();
  }

  setMap(map: MapData | null) {
    this.map = map;
    this.clear();
  }

  setSelection(tile: { x: number; y: number } | null) {
    this.selection = tile;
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

    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const index = tileIndex(this.map.size, x, y);
        const terrain = this.map.terrain[index] as Terrain;
        const hydro = this.map.hydro[index] as Hydro;
        const overlay = this.map.overlay[index];

        const screen = tileToScreen(x, y);
        const texture = this.getTileTexture(terrain, hydro);
        if (texture) {
          this.drawTexturedDiamond(this.baseLayer, screen.x, screen.y, texture);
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
          this.drawMarker(this.overlayLayer, screen.x, screen.y, SETTLEMENT_COLORS.city, 6);
        } else if (hasOverlay(overlay, Overlay.Town)) {
          this.drawMarker(this.overlayLayer, screen.x, screen.y, SETTLEMENT_COLORS.town, 5);
        } else if (hasOverlay(overlay, Overlay.Village)) {
          this.drawMarker(this.overlayLayer, screen.x, screen.y, SETTLEMENT_COLORS.village, 4);
        }

        if (hasOverlay(overlay, Overlay.Ruins)) {
          this.drawMarker(this.overlayLayer, screen.x, screen.y, SETTLEMENT_COLORS.ruins, 3);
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
  }

  clear() {
    this.baseLayer.clear();
    this.transitionLayer.clear();
    this.overlayLayer.clear();
    this.selectionLayer.clear();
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

  private drawMarker(graphics: PIXI.Graphics, x: number, y: number, color: number, radius: number) {
    const centerX = x + TILE_WIDTH / 2;
    const centerY = y + TILE_HEIGHT / 2;
    graphics.beginFill(color);
    graphics.drawCircle(centerX, centerY, radius);
    graphics.endFill();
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

  private getTileTexture(terrain: Terrain, hydro: Hydro): PIXI.Texture {
    if (hydro === Hydro.Lake) {
      return this.tileTextures.get("lake") as PIXI.Texture;
    }
    return this.tileTextures.get(terrain) as PIXI.Texture;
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

function buildTileTextures(): Map<TileTextureKey, PIXI.Texture> {
  const textures = new Map<TileTextureKey, PIXI.Texture>();
  const entries: Array<[TileTextureKey, number]> = [
    [Terrain.DeepOcean, 0x0b2a4a],
    [Terrain.ShallowWater, 0x1e5a7a],
    [Terrain.Coast, 0x3c8fa0],
    [Terrain.Plains, 0x4f8a4f],
    [Terrain.Forest, 0x2d5a36],
    [Terrain.Swamp, 0x335e50],
    [Terrain.Hills, 0x6f7b4a],
    [Terrain.Mountains, 0x6b6f78],
    [Terrain.Desert, 0xb79c54],
    [Terrain.Tundra, 0x7f8c85],
    [Terrain.Snowfield, 0xdde6f0],
    ["lake", 0x1d5e9a]
  ];

  entries.forEach(([key, color], index) => {
    textures.set(key, createTileTexture(color, index + 1));
  });

  return textures;
}

function createTileTexture(baseColor: number, seed: number): PIXI.Texture {
  const canvas = document.createElement("canvas");
  canvas.width = TILE_WIDTH;
  canvas.height = TILE_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return PIXI.Texture.WHITE;
  }

  const rng = createRng(seed);
  const { r, g, b } = rgbFromHex(baseColor);

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.beginPath();
  ctx.moveTo(TILE_WIDTH / 2, 0);
  ctx.lineTo(TILE_WIDTH, TILE_HEIGHT / 2);
  ctx.lineTo(TILE_WIDTH / 2, TILE_HEIGHT);
  ctx.lineTo(0, TILE_HEIGHT / 2);
  ctx.closePath();
  ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
  ctx.fill();

  const gradient = ctx.createLinearGradient(0, 0, TILE_WIDTH, TILE_HEIGHT);
  const light = adjustColor(baseColor, 0.25);
  const dark = adjustColor(baseColor, -0.25);
  gradient.addColorStop(0, light);
  gradient.addColorStop(1, dark);
  ctx.globalAlpha = 0.35;
  ctx.fillStyle = gradient;
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.strokeStyle = adjustColor(baseColor, -0.35);
  ctx.lineWidth = 1;
  ctx.stroke();

  const speckCount = 28;
  for (let i = 0; i < speckCount; i += 1) {
    const point = randomPointInDiamond(rng);
    ctx.fillStyle = i % 2 === 0 ? adjustColor(baseColor, 0.18) : adjustColor(baseColor, -0.18);
    ctx.globalAlpha = 0.45;
    ctx.fillRect(point.x, point.y, 1.2, 1.2);
  }
  ctx.globalAlpha = 1;

  return PIXI.Texture.from(canvas);
}

function rgbFromHex(color: number): { r: number; g: number; b: number } {
  return {
    r: (color >> 16) & 0xff,
    g: (color >> 8) & 0xff,
    b: color & 0xff
  };
}

function adjustColor(color: number, amount: number): string {
  const { r, g, b } = rgbFromHex(color);
  const adjust = (value: number) =>
    amount >= 0
      ? Math.round(value + (255 - value) * amount)
      : Math.round(value * (1 + amount));
  return `rgb(${adjust(r)}, ${adjust(g)}, ${adjust(b)})`;
}

function createRng(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0xffffffff;
  };
}

function randomPointInDiamond(rng: () => number): { x: number; y: number } {
  for (let i = 0; i < 24; i += 1) {
    const x = rng() * TILE_WIDTH;
    const y = rng() * TILE_HEIGHT;
    const dx = Math.abs(x - TILE_WIDTH / 2) / (TILE_WIDTH / 2);
    const dy = Math.abs(y - TILE_HEIGHT / 2) / (TILE_HEIGHT / 2);
    if (dx + dy <= 1) {
      return { x, y };
    }
  }
  return { x: TILE_WIDTH / 2, y: TILE_HEIGHT / 2 };
}
