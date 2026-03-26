/// <reference lib="webworker" />
import { generateMapSafe } from "../engine/generator";
import type { GenerationParams, MapData } from "../shared/types";

interface GenerateMessage {
  type: "generate";
  params: GenerationParams;
}

interface CancelMessage {
  type: "cancel";
}

type WorkerMessage = GenerateMessage | CancelMessage;

let cancelled = false;

self.onmessage = (event: MessageEvent<WorkerMessage>) => {
  const message = event.data;
  if (message.type === "cancel") {
    cancelled = true;
    return;
  }

  if (message.type === "generate") {
    cancelled = false;
    try {
      const map = generateMapSafe(message.params, {
        onProgress: (stage, percent) => {
          self.postMessage({ type: "progress", stage, percent });
        },
        onStage: (stage, durationMs) => {
          self.postMessage({ type: "stage", stage, durationMs });
        },
        shouldCancel: () => cancelled
      });

      if (!map) {
        self.postMessage({ type: "cancelled" });
        return;
      }

      const { payload, transfer } = serializeMap(map);
      (self as DedicatedWorkerGlobalScope).postMessage({ type: "complete", payload }, transfer);
    } catch (error) {
      const messageText = error instanceof Error ? error.message : "Unknown error";
      self.postMessage({ type: "error", message: messageText });
    }
  }
};

function serializeMap(map: MapData) {
  const payload = {
    meta: {
      size: map.size,
      chunkSize: map.chunkSize,
      seed: map.seed,
      worldType: map.worldType,
      createdAt: map.createdAt,
      params: map.params
    },
    terrain: map.terrain,
    hydro: map.hydro,
    overlay: map.overlay,
    height: map.height
  };

  const transfer: Transferable[] = [
    map.terrain.buffer,
    map.hydro.buffer,
    map.overlay.buffer,
    map.height.buffer
  ];

  return { payload, transfer };
}
