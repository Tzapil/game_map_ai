export interface LogEntry {
  message: string;
  type?: "info" | "error" | "success";
}

const MAX_LOG_LINES = 200;

export function appendLog(panel: HTMLElement, entry: LogEntry) {
  const line = document.createElement("div");
  line.textContent = entry.message;
  if (entry.type === "error") {
    line.style.color = "#f29b9b";
  } else if (entry.type === "success") {
    line.style.color = "#9be0b0";
  }
  panel.appendChild(line);
  while (panel.children.length > MAX_LOG_LINES) {
    panel.removeChild(panel.firstChild as ChildNode);
  }
  panel.scrollTop = panel.scrollHeight;
}

export function clearLogs(panel: HTMLElement) {
  panel.innerHTML = "";
}

export function showTooltip(tooltip: HTMLElement, x: number, y: number, content: string) {
  tooltip.textContent = content;
  tooltip.style.left = `${x + 12}px`;
  tooltip.style.top = `${y + 12}px`;
  tooltip.classList.remove("hidden");
}

export function hideTooltip(tooltip: HTMLElement) {
  tooltip.classList.add("hidden");
}
