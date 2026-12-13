import type { WebVital } from "../monitoring";

// Буфер последних измерений, общий для модулей в одном процессе.
type StoredMetricsState = {
  items: Array<WebVital & { ts: number }>;
};

const GLOBAL_KEY = "__1SELL_WEB_VITALS__";
export const WEB_VITALS_CAPACITY = 128;

function getState(): StoredMetricsState {
  const globalScope = globalThis as typeof globalThis & {
    [GLOBAL_KEY]?: StoredMetricsState;
  };
  if (!globalScope[GLOBAL_KEY]) {
    globalScope[GLOBAL_KEY] = { items: [] };
  }
  return globalScope[GLOBAL_KEY]!;
}

export function persistWebVital(metric: WebVital & { ts: number }) {
  const { items } = getState();
  if (items.length >= WEB_VITALS_CAPACITY) {
    items.splice(0, items.length - WEB_VITALS_CAPACITY + 1);
  }
  items.push(metric);
}

export function listPersistedWebVitals() {
  return [...getState().items];
}

export function resetWebVitalsStorage() {
  getState().items.length = 0;
}

