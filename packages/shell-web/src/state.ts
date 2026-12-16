import type { ShellState, ShellStateStore } from "./types.ts";

export function createMemoryShellStateStore(): ShellStateStore {
  const states = new Map<string, ShellState>();
  return {
    get(paneId) {
      return states.get(paneId);
    },
    set(paneId, state) {
      states.set(paneId, state);
    },
    delete(paneId) {
      states.delete(paneId);
    },
  };
}
