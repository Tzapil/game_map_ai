export interface UiElements {
  root: HTMLElement;
  sidebar: HTMLElement;
  sidebarToggle: HTMLButtonElement;
  sidebarExpand: HTMLButtonElement;
  seedRandomBtn: HTMLButtonElement;
  generateBtn: HTMLButtonElement;
  cancelBtn: HTMLButtonElement;
  saveBtn: HTMLButtonElement;
  loadBtn: HTMLButtonElement;
  restoreBtn: HTMLButtonElement;
  logPanel: HTMLElement;
  minimap: HTMLCanvasElement;
  coordReadout: HTMLElement;
  tooltip: HTMLElement;
  seedInput: HTMLInputElement;
  sizeInput: HTMLInputElement;
  worldTypeSelect: HTMLSelectElement;
  waterPctInput: HTMLInputElement;
  forestPctInput: HTMLInputElement;
  mountainPctInput: HTMLInputElement;
  riverDensityInput: HTMLInputElement;
  villageDensityInput: HTMLInputElement;
  townDensityInput: HTMLInputElement;
  cityDensityInput: HTMLInputElement;
  ruinsDensityInput: HTMLInputElement;
  temperatureBiasInput: HTMLInputElement;
  humidityPctInput: HTMLInputElement;
  roadLinksInput: HTMLInputElement;
  settlementDistanceInput: HTMLInputElement;
  ruinsDistanceInput: HTMLInputElement;
}

function getRequired<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing element #${id}`);
  }
  return el as T;
}

export function getUiElements(): UiElements {
  const root = getRequired<HTMLElement>("app");
  const sidebar = document.querySelector(".sidebar") as HTMLElement | null;
  if (!sidebar) {
    throw new Error("Missing sidebar element");
  }
  const sidebarToggle = document.querySelector(".sidebar-toggle") as HTMLButtonElement | null;
  if (!sidebarToggle) {
    throw new Error("Missing sidebar toggle");
  }

  return {
    root,
    sidebar,
    sidebarToggle,
    sidebarExpand: getRequired<HTMLButtonElement>("sidebar-expand"),
    seedRandomBtn: getRequired<HTMLButtonElement>("seed-random-btn"),
    generateBtn: getRequired<HTMLButtonElement>("generate-btn"),
    cancelBtn: getRequired<HTMLButtonElement>("cancel-btn"),
    saveBtn: getRequired<HTMLButtonElement>("save-btn"),
    loadBtn: getRequired<HTMLButtonElement>("load-btn"),
    restoreBtn: getRequired<HTMLButtonElement>("restore-btn"),
    logPanel: getRequired<HTMLElement>("log-panel"),
    minimap: getRequired<HTMLCanvasElement>("minimap"),
    coordReadout: getRequired<HTMLElement>("coord-readout"),
    tooltip: getRequired<HTMLElement>("tooltip"),
    seedInput: getRequired<HTMLInputElement>("seed-input"),
    sizeInput: getRequired<HTMLInputElement>("size-input"),
    worldTypeSelect: getRequired<HTMLSelectElement>("world-type"),
    waterPctInput: getRequired<HTMLInputElement>("water-pct"),
    forestPctInput: getRequired<HTMLInputElement>("forest-pct"),
    mountainPctInput: getRequired<HTMLInputElement>("mountain-pct"),
    riverDensityInput: getRequired<HTMLInputElement>("river-density"),
    villageDensityInput: getRequired<HTMLInputElement>("village-density"),
    townDensityInput: getRequired<HTMLInputElement>("town-density"),
    cityDensityInput: getRequired<HTMLInputElement>("city-density"),
    ruinsDensityInput: getRequired<HTMLInputElement>("ruins-density"),
    temperatureBiasInput: getRequired<HTMLInputElement>("temperature-bias"),
    humidityPctInput: getRequired<HTMLInputElement>("humidity-pct"),
    roadLinksInput: getRequired<HTMLInputElement>("road-links"),
    settlementDistanceInput: getRequired<HTMLInputElement>("settlement-distance"),
    ruinsDistanceInput: getRequired<HTMLInputElement>("ruins-distance")
  };
}
