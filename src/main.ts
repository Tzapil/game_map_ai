import "./style.css";
import * as PIXI from "pixi.js";
import { MapRenderer } from "./render/mapRenderer";
import { loadTileTextures } from "./render/tileTextures";
import { screenToTile, tileToScreen, mapScreenBounds } from "./render/iso";
import { getUiElements } from "./ui/dom";
import { appendLog, clearLogs, hideTooltip, showTooltip } from "./ui/ui";
import {
  HydroNames,
  MapData,
  Overlay,
  OverlayNames,
  TerrainNames,
  TILE_HEIGHT,
  TILE_WIDTH,
  clamp,
  settlementOverlay,
  overlayList,
  tileIndex
} from "./shared/types";
import { applyWorldPreset, defaultParams, normalizeParams } from "./shared/params";
import { createClimateSampler } from "./engine/sampler";
import { loadMapFromFile, loadLastMap, saveLastMap, saveMapToFile } from "./storage/storage";

const ZOOM_LEVELS = [0.05, 0.15, 0.25, 0.5, 1, 2];

async function bootstrap() {
  const ui = getUiElements();

  const mapArea = document.querySelector(".map-area") as HTMLElement | null;
  if (!mapArea) {
    throw new Error("Missing .map-area element");
  }

  const app = new PIXI.Application();
  const deviceScale = Math.min(window.devicePixelRatio || 1, 2);
  await app.init({
    background: "#0f141a",
    resizeTo: mapArea,
    antialias: true,
    resolution: deviceScale,
    autoDensity: true
  });

  const pixiContainer = document.getElementById("pixi-container");
  if (!pixiContainer) {
    throw new Error("Missing #pixi-container element");
  }
  pixiContainer.appendChild(app.canvas);

  let tileTextures: Awaited<ReturnType<typeof loadTileTextures>> | null = null;
  try {
    tileTextures = await loadTileTextures();
  } catch (error) {
    console.warn("Failed to load tile textures:", error);
  }

  const renderer = new MapRenderer(app);
  if (tileTextures) {
    renderer.setTileTextures(tileTextures);
  }

  const worker = new Worker(new URL("./worker/generator.worker.ts", import.meta.url), {
    type: "module"
  });

  let currentMap: MapData | null = null;
  let minimapBase: ImageData | null = null;
  let minimapTransform: MinimapTransform | null = null;
  let climateSampler = currentMap ? createClimateSampler(currentMap) : null;

  const camera = {
    x: 0,
    y: 0,
    zoom: 1,
    zoomIndex: 2
  };

  let selectedTile: { x: number; y: number } | null = null;
  let selectedTooltip: string | null = null;
  let isDragging = false;
  let lastDrag = { x: 0, y: 0 };
  let pendingRender = false;

  const createSeedString = (length = 10) => {
    const alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
      const values = new Uint32Array(length);
      crypto.getRandomValues(values);
      let out = "";
      for (let i = 0; i < length; i += 1) {
        out += alphabet[values[i] % alphabet.length];
      }
      return out;
    }
    let out = "";
    for (let i = 0; i < length; i += 1) {
      out += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    return out;
  };

  const paramsDefaults = defaultParams();
  applyParamsToInputs(ui, paramsDefaults);

  const setSidebarCollapsed = (collapsed: boolean) => {
    ui.sidebar.classList.toggle("collapsed", collapsed);
    ui.root.classList.toggle("sidebar-collapsed", collapsed);
    ui.sidebarToggle.setAttribute("aria-expanded", String(!collapsed));
    ui.sidebarExpand.setAttribute("aria-expanded", String(!collapsed));
    if (currentMap) {
      clampCamera();
      requestRender();
    }
  };

  setSidebarCollapsed(false);

  ui.sidebarToggle.addEventListener("click", () => {
    setSidebarCollapsed(!ui.sidebar.classList.contains("collapsed"));
  });

  ui.sidebarExpand.addEventListener("click", () => {
    setSidebarCollapsed(false);
  });

  ui.seedRandomBtn.addEventListener("click", () => {
    ui.seedInput.value = createSeedString(10);
    ui.seedInput.focus();
    ui.seedInput.select();
  });

  ui.worldTypeSelect.addEventListener("change", () => {
    const raw = readParams(ui);
    const updated = applyWorldPreset(raw, raw.worldType);
    ui.waterPctInput.value = String(updated.waterPct);
    ui.forestPctInput.value = String(updated.forestPct);
    ui.mountainPctInput.value = String(updated.mountainPct);
  });

  ui.generateBtn.addEventListener("click", () => {
    if (currentMap) {
      appendLog(ui.logPanel, { message: "Перегенерация карты..." });
    }
    clearLogs(ui.logPanel);
    appendLog(ui.logPanel, { message: "Генерация запущена" });
    worker.postMessage({ type: "generate", params: readParams(ui) });
  });

  ui.cancelBtn.addEventListener("click", () => {
    worker.postMessage({ type: "cancel" });
    appendLog(ui.logPanel, { message: "Отмена генерации...", type: "info" });
  });

  ui.saveBtn.addEventListener("click", async () => {
    if (!currentMap) return;
    try {
      await saveMapToFile(currentMap);
      appendLog(ui.logPanel, { message: "Карта сохранена", type: "success" });
    } catch (error) {
      appendLog(ui.logPanel, { message: "Ошибка сохранения", type: "error" });
    }
  });

  ui.loadBtn.addEventListener("click", async () => {
    try {
      const map = await loadMapFromFile();
      setMap(map);
      appendLog(ui.logPanel, { message: "Карта загружена", type: "success" });
    } catch (error) {
      appendLog(ui.logPanel, { message: "Ошибка загрузки", type: "error" });
    }
  });

  ui.restoreBtn.addEventListener("click", async () => {
    try {
      const map = await loadLastMap();
      if (!map) {
        appendLog(ui.logPanel, { message: "Нет сохраненной карты" });
        return;
      }
      setMap(map);
      appendLog(ui.logPanel, { message: "Карта восстановлена", type: "success" });
    } catch (error) {
      appendLog(ui.logPanel, { message: "Ошибка восстановления", type: "error" });
    }
  });

  worker.onmessage = (event: MessageEvent) => {
    const message = event.data as Record<string, unknown>;
    switch (message.type) {
      case "progress":
        appendLog(ui.logPanel, {
          message: `Этап ${message.stage}: ${message.percent}%`
        });
        break;
      case "stage":
        appendLog(ui.logPanel, {
          message: `${message.stage}: ${(Number(message.durationMs) / 1000).toFixed(2)}s`
        });
        break;
      case "complete": {
        const payload = message.payload as {
          meta: Omit<MapData, "terrain" | "hydro" | "overlay" | "height">;
          terrain: Uint8Array;
          hydro: Uint8Array;
          overlay: Uint8Array;
          height: Float32Array;
        };
        const map: MapData = {
          ...payload.meta,
          terrain: payload.terrain,
          hydro: payload.hydro,
          overlay: payload.overlay,
          height: payload.height
        };
        setMap(map);
        appendLog(ui.logPanel, { message: "Генерация завершена", type: "success" });
        saveLastMap(map).catch(() => undefined);
        break;
      }
      case "cancelled":
        appendLog(ui.logPanel, { message: "Генерация отменена", type: "info" });
        break;
      case "error":
        appendLog(ui.logPanel, { message: String(message.message ?? "Ошибка"), type: "error" });
        break;
      default:
        break;
    }
  };

  mapArea.addEventListener("pointerdown", (event) => {
    isDragging = true;
    lastDrag = { x: event.clientX, y: event.clientY };
    mapArea.setPointerCapture(event.pointerId);
  });

  mapArea.addEventListener("pointermove", (event) => {
    if (!isDragging) return;
    const dx = event.clientX - lastDrag.x;
    const dy = event.clientY - lastDrag.y;
    lastDrag = { x: event.clientX, y: event.clientY };
    camera.x += dx;
    camera.y += dy;
    clampCamera();
    requestRender();
  });

  mapArea.addEventListener("pointerup", (event) => {
    isDragging = false;
    mapArea.releasePointerCapture(event.pointerId);
  });

  mapArea.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      if (!currentMap) return;
      const rect = mapArea.getBoundingClientRect();
      const localX = event.clientX - rect.left;
      const localY = event.clientY - rect.top;
      const direction = event.deltaY > 0 ? -1 : 1;
      camera.zoomIndex = clamp(camera.zoomIndex + direction, 0, ZOOM_LEVELS.length - 1);
      const newZoom = ZOOM_LEVELS[camera.zoomIndex];
      zoomAt(localX, localY, newZoom);
    },
    { passive: false }
  );

  mapArea.addEventListener("click", (event) => {
    if (!currentMap) return;
    const rect = mapArea.getBoundingClientRect();
    const localX = event.clientX - rect.left;
    const localY = event.clientY - rect.top;
    const worldX = (localX - camera.x) / camera.zoom;
    const worldY = (localY - camera.y) / camera.zoom;
    const picked = pickTileAt(worldX, worldY, currentMap.size);
    if (!picked) {
      hideTooltip(ui.tooltip);
      selectedTile = null;
      selectedTooltip = null;
      renderer.setSelection(null);
      requestRender();
      return;
    }
    const { x: tx, y: ty } = picked;
    selectedTile = { x: tx, y: ty };
    renderer.setSelection(selectedTile);
    const index = tileIndex(currentMap.size, tx, ty);
    const terrain = TerrainNames[currentMap.terrain[index] as keyof typeof TerrainNames];
    const hydro = HydroNames[currentMap.hydro[index] as keyof typeof HydroNames];
    const overlayMask = currentMap.overlay[index];
    const overlays = overlayList(overlayMask).join(", ") || "none";
    const settlement = settlementOverlay(overlayMask);
    const settlementLabel = settlement ? OverlayNames[settlement] : "none";
    const ruinsLabel = (overlayMask & Overlay.Ruins) !== 0 ? "yes" : "no";
    const roadLabel = (overlayMask & Overlay.Road) !== 0 ? "yes" : "no";
    const bridgeLabel = (overlayMask & Overlay.Bridge) !== 0 ? "yes" : "no";
    const height = currentMap.height[index].toFixed(3);
    const temperature = climateSampler?.temperature(tx, ty).toFixed(3) ?? "0.000";
    const moisture = climateSampler?.moisture(tx, ty).toFixed(3) ?? "0.000";

    selectedTooltip = `X: ${tx} Y: ${ty}
terrain: ${terrain}
hydro: ${hydro}
overlay: ${overlays}
settlement: ${settlementLabel}
ruins: ${ruinsLabel}
road: ${roadLabel}
bridge: ${bridgeLabel}
height: ${height}
moisture: ${moisture}
temperature: ${temperature}`
    updateTooltipPosition();
    requestRender();
  });

  window.addEventListener("keydown", (event) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d"].includes(event.key)) {
      event.preventDefault();
    }
  });

  let keyState: Record<string, boolean> = {};
  window.addEventListener("keydown", (event) => {
    keyState[event.key.toLowerCase()] = true;
  });
  window.addEventListener("keyup", (event) => {
    keyState[event.key.toLowerCase()] = false;
  });

  function tick() {
    const speed = 10;
    let moved = false;
    if (keyState["w"] || keyState["arrowup"]) {
      camera.y += speed;
      moved = true;
    }
    if (keyState["s"] || keyState["arrowdown"]) {
      camera.y -= speed;
      moved = true;
    }
    if (keyState["a"] || keyState["arrowleft"]) {
      camera.x += speed;
      moved = true;
    }
    if (keyState["d"] || keyState["arrowright"]) {
      camera.x -= speed;
      moved = true;
    }
    if (moved) {
      clampCamera();
      requestRender();
    }
    requestAnimationFrame(tick);
  }
  tick();

  window.addEventListener("resize", () => {
    clampCamera();
    requestRender();
  });

  let isMinimapDragging = false;

  ui.minimap.addEventListener("pointerdown", (event) => {
    if (!currentMap) return;
    isMinimapDragging = true;
    ui.minimap.setPointerCapture(event.pointerId);
    const rect = ui.minimap.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    centerCameraOnMinimap(mx, my);
  });

  ui.minimap.addEventListener("pointermove", (event) => {
    if (!currentMap || !isMinimapDragging) return;
    const rect = ui.minimap.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    centerCameraOnMinimap(mx, my);
  });

  ui.minimap.addEventListener("pointerup", (event) => {
    if (!isMinimapDragging) return;
    isMinimapDragging = false;
    ui.minimap.releasePointerCapture(event.pointerId);
  });

  ui.minimap.addEventListener("pointercancel", (event) => {
    if (!isMinimapDragging) return;
    isMinimapDragging = false;
    ui.minimap.releasePointerCapture(event.pointerId);
  });

  function setMap(map: MapData) {
    currentMap = map;
    climateSampler = createClimateSampler(map);
    renderer.setMap(map);
    selectedTile = null;
    selectedTooltip = null;
    hideTooltip(ui.tooltip);
    renderer.setSelection(null);
    camera.zoomIndex = 2;
    camera.zoom = ZOOM_LEVELS[camera.zoomIndex];
    applyParamsToInputs(ui, map.params);
    centerCamera();
    buildMinimap();
    requestRender();
  }

  function centerCamera() {
    if (!currentMap) return;
    const bounds = mapScreenBounds(currentMap.size);
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    camera.x = app.renderer.width / 2 - centerX * camera.zoom;
    camera.y = app.renderer.height / 2 - centerY * camera.zoom;
    clampCamera();
  }

  function clampCamera() {
    if (!currentMap) return;
    const bounds = mapScreenBounds(currentMap.size);
    const paddedX = app.renderer.width;
    const paddedY = app.renderer.height;
    const minOffsetX = -paddedX - bounds.maxX * camera.zoom;
    const maxOffsetX = app.renderer.width + paddedX - bounds.minX * camera.zoom;
    const minOffsetY = -paddedY - bounds.maxY * camera.zoom;
    const maxOffsetY = app.renderer.height + paddedY - bounds.minY * camera.zoom;
    camera.x = clamp(camera.x, minOffsetX, maxOffsetX);
    camera.y = clamp(camera.y, minOffsetY, maxOffsetY);
  }

  function requestRender() {
    if (pendingRender) return;
    pendingRender = true;
    requestAnimationFrame(() => {
      pendingRender = false;
      if (!currentMap) return;
      renderer.setTransform(camera.x, camera.y, camera.zoom);
      renderer.draw(app.renderer.width, app.renderer.height, camera.x, camera.y, camera.zoom);
      drawMinimapViewport();
      updateCoordReadout();
      updateTooltipPosition();
    });
  }

  function zoomAt(screenX: number, screenY: number, newZoom: number) {
    const worldX = (screenX - camera.x) / camera.zoom;
    const worldY = (screenY - camera.y) / camera.zoom;
    camera.zoom = newZoom;
    camera.x = screenX - worldX * camera.zoom;
    camera.y = screenY - worldY * camera.zoom;
    clampCamera();
    requestRender();
  }

  function updateCoordReadout() {
    if (!currentMap) return;
    const worldCenterX = (app.renderer.width / 2 - camera.x) / camera.zoom;
    const worldCenterY = (app.renderer.height / 2 - camera.y) / camera.zoom;
    const center = screenToTile(worldCenterX, worldCenterY);
    ui.coordReadout.textContent = `X: ${Math.round(center.x)} Y: ${Math.round(center.y)}`;
  }

  function updateTooltipPosition() {
    if (!currentMap || !selectedTile || !selectedTooltip) return;
    const { x, y } = selectedTile;
    const screen = tileToScreen(x, y);
    const anchorX = camera.x + (screen.x + TILE_WIDTH) * camera.zoom;
    const anchorY = camera.y + (screen.y + TILE_HEIGHT / 2) * camera.zoom;
    showTooltip(ui.tooltip, anchorX, anchorY, selectedTooltip);
  }

  function buildMinimap() {
    if (!currentMap) return;
    const ctx = ui.minimap.getContext("2d");
    if (!ctx) return;
    const width = ui.minimap.width;
    const height = ui.minimap.height;
    const image = ctx.createImageData(width, height);
    minimapTransform = getMinimapTransform(currentMap, ui.minimap);

    for (let py = 0; py < height; py += 1) {
      for (let px = 0; px < width; px += 1) {
        const iso = minimapTransform
          ? minimapToIso(minimapTransform, px + 0.5, py + 0.5)
          : null;
        const picked = iso ? pickTileAt(iso.x, iso.y, currentMap.size) : null;
        const offset = (py * width + px) * 4;
        if (!picked) {
          image.data[offset + 3] = 0;
          continue;
        }
        const index = tileIndex(currentMap.size, picked.x, picked.y);
        const color = minimapColor(currentMap, index);
        image.data[offset] = (color >> 16) & 0xff;
        image.data[offset + 1] = (color >> 8) & 0xff;
        image.data[offset + 2] = color & 0xff;
        image.data[offset + 3] = 255;
      }
    }
    minimapBase = image;
    ctx.putImageData(image, 0, 0);
    drawMinimapViewport();
  }

  function drawMinimapViewport() {
    if (!currentMap || !minimapBase || !minimapTransform) return;
    const ctx = ui.minimap.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(minimapBase, 0, 0);

    const invScale = 1 / camera.zoom;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.8)";
    ctx.lineWidth = 1;
    const corners = [
      { x: (-camera.x) * invScale, y: (-camera.y) * invScale },
      { x: (app.renderer.width - camera.x) * invScale, y: (-camera.y) * invScale },
      { x: (app.renderer.width - camera.x) * invScale, y: (app.renderer.height - camera.y) * invScale },
      { x: (-camera.x) * invScale, y: (app.renderer.height - camera.y) * invScale }
    ].map((corner) => isoToMinimap(minimapTransform, corner.x, corner.y));

    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    ctx.lineTo(corners[1].x, corners[1].y);
    ctx.lineTo(corners[2].x, corners[2].y);
    ctx.lineTo(corners[3].x, corners[3].y);
    ctx.closePath();
    ctx.stroke();
  }

  function centerCameraOnMinimap(px: number, py: number) {
    if (!currentMap || !minimapTransform) return;
    const iso = minimapToIso(minimapTransform, px, py);
    if (!iso) return;
    const picked = pickTileAt(iso.x, iso.y, currentMap.size);
    if (!picked) return;
    const screen = tileToScreen(picked.x, picked.y);
    camera.x = app.renderer.width / 2 - (screen.x + TILE_WIDTH / 2) * camera.zoom;
    camera.y = app.renderer.height / 2 - (screen.y + TILE_HEIGHT / 2) * camera.zoom;
    clampCamera();
    requestRender();
  }

  function minimapColor(map: MapData, index: number): number {
    if ((map.overlay[index] & Overlay.Road) !== 0) {
      return 0xf0f0f0;
    }
    const terrain = map.terrain[index];
    switch (terrain) {
      case 0:
        return 0x0b2a4a;
      case 1:
        return 0x1e5a7a;
      case 2:
        return 0x3c8fa0;
      case 3:
        return 0x4f8a4f;
      case 4:
        return 0x2d5a36;
      case 5:
        return 0x335e50;
      case 6:
        return 0x6f7b4a;
      case 7:
        return 0x6b6f78;
      case 8:
        return 0xb79c54;
      case 9:
        return 0x7f8c85;
      case 10:
        return 0xdde6f0;
      default:
        return 0x2d3238;
    }
  }
}

function readParams(ui: ReturnType<typeof getUiElements>) {
  const raw = {
    seed: ui.seedInput.value.trim(),
    mapSize: Number(ui.sizeInput.value),
    worldType: ui.worldTypeSelect.value as "archipelago" | "balanced" | "continental",
    waterPct: Number(ui.waterPctInput.value),
    forestPct: Number(ui.forestPctInput.value),
    mountainPct: Number(ui.mountainPctInput.value),
    riverDensityPer1mTiles: Number(ui.riverDensityInput.value),
    villageDensityPer1mTiles: Number(ui.villageDensityInput.value),
    townDensityPer1mTiles: Number(ui.townDensityInput.value),
    cityDensityPer1mTiles: Number(ui.cityDensityInput.value),
    ruinsDensityPer1mTiles: Number(ui.ruinsDensityInput.value),
    temperatureBias: Number(ui.temperatureBiasInput.value),
    humidityPct: Number(ui.humidityPctInput.value),
    roadLinksPerSettlement: Number(ui.roadLinksInput.value),
    settlementsMinDistance: Number(ui.settlementDistanceInput.value),
    ruinsMinDistanceToSettlement: Number(ui.ruinsDistanceInput.value)
  };
  return normalizeParams(raw);
}

function applyParamsToInputs(ui: ReturnType<typeof getUiElements>, params: ReturnType<typeof defaultParams>) {
  ui.seedInput.value = params.seed;
  ui.sizeInput.value = String(params.mapSize);
  ui.worldTypeSelect.value = params.worldType;
  ui.waterPctInput.value = String(params.waterPct);
  ui.forestPctInput.value = String(params.forestPct);
  ui.mountainPctInput.value = String(params.mountainPct);
  ui.riverDensityInput.value = String(params.riverDensityPer1mTiles);
  ui.villageDensityInput.value = String(params.villageDensityPer1mTiles);
  ui.townDensityInput.value = String(params.townDensityPer1mTiles);
  ui.cityDensityInput.value = String(params.cityDensityPer1mTiles);
  ui.ruinsDensityInput.value = String(params.ruinsDensityPer1mTiles);
  ui.temperatureBiasInput.value = String(params.temperatureBias);
  ui.humidityPctInput.value = String(params.humidityPct);
  ui.roadLinksInput.value = String(params.roadLinksPerSettlement);
  ui.settlementDistanceInput.value = String(params.settlementsMinDistance);
  ui.ruinsDistanceInput.value = String(params.ruinsMinDistanceToSettlement);
}

function pickTileAt(screenX: number, screenY: number, size: number): { x: number; y: number } | null {
  const approx = screenToTile(screenX, screenY);
  const baseX = Math.floor(approx.x);
  const baseY = Math.floor(approx.y);
  const candidates = [
    { x: baseX, y: baseY },
    { x: baseX - 1, y: baseY },
    { x: baseX + 1, y: baseY },
    { x: baseX, y: baseY - 1 },
    { x: baseX, y: baseY + 1 },
    { x: baseX - 1, y: baseY - 1 },
    { x: baseX + 1, y: baseY - 1 },
    { x: baseX - 1, y: baseY + 1 },
    { x: baseX + 1, y: baseY + 1 }
  ];

  for (const candidate of candidates) {
    if (candidate.x < 0 || candidate.y < 0 || candidate.x >= size || candidate.y >= size) {
      continue;
    }
    if (isPointInTile(screenX, screenY, candidate.x, candidate.y)) {
      return candidate;
    }
  }

  return null;
}

function isPointInTile(screenX: number, screenY: number, tx: number, ty: number): boolean {
  const topLeft = tileToScreen(tx, ty);
  const px = screenX - topLeft.x;
  const py = screenY - topLeft.y;
  if (px < 0 || px > TILE_WIDTH || py < 0 || py > TILE_HEIGHT) {
    return false;
  }
  const dx = Math.abs(px - TILE_WIDTH / 2) / (TILE_WIDTH / 2);
  const dy = Math.abs(py - TILE_HEIGHT / 2) / (TILE_HEIGHT / 2);
  return dx + dy <= 1;
}

interface MinimapTransform {
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  isoWidth: number;
  isoHeight: number;
  scale: number;
  offsetX: number;
  offsetY: number;
}

function getMinimapTransform(map: MapData, canvas: HTMLCanvasElement): MinimapTransform {
  const bounds = mapScreenBounds(map.size);
  const isoWidth = bounds.maxX - bounds.minX + TILE_WIDTH;
  const isoHeight = bounds.maxY - bounds.minY + TILE_HEIGHT;
  const scale = Math.min(canvas.width / isoWidth, canvas.height / isoHeight);
  const offsetX = (canvas.width - isoWidth * scale) / 2;
  const offsetY = (canvas.height - isoHeight * scale) / 2;
  return { bounds, isoWidth, isoHeight, scale, offsetX, offsetY };
}

function isoToMinimap(
  transform: MinimapTransform,
  screenX: number,
  screenY: number
): { x: number; y: number } {
  return {
    x: transform.offsetX + (screenX - transform.bounds.minX) * transform.scale,
    y: transform.offsetY + (screenY - transform.bounds.minY) * transform.scale
  };
}

function minimapToIso(
  transform: MinimapTransform,
  px: number,
  py: number
): { x: number; y: number } | null {
  if (transform.scale <= 0) return null;
  const x = (px - transform.offsetX) / transform.scale + transform.bounds.minX;
  const y = (py - transform.offsetY) / transform.scale + transform.bounds.minY;
  return { x, y };
}

bootstrap();
