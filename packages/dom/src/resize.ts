/**
 * Frame coalescing and resize observation.
 *
 * One `ResizeObserver` watches the container (and any extra element the host
 * registers); all notifications collapse into at most one recompute per frame.
 */

export interface FrameScheduler {
  schedule(task: () => void): void;
  flush(): void;
  cancel(): void;
  readonly pending: boolean;
}

export function createFrameScheduler(): FrameScheduler {
  let frame = 0;
  let queue: Array<() => void> = [];

  const run = (): void => {
    frame = 0;
    const tasks = queue;
    queue = [];
    for (const task of tasks) task();
  };

  return {
    get pending() {
      return frame !== 0;
    },
    schedule(task) {
      queue.push(task);
      if (frame === 0) frame = requestAnimationFrame(run);
    },
    flush() {
      if (frame !== 0) cancelAnimationFrame(frame);
      run();
    },
    cancel() {
      if (frame !== 0) cancelAnimationFrame(frame);
      frame = 0;
      queue = [];
    },
  };
}

export interface SizeWatcher {
  observe(target: Element, callback: () => void): void;
  unobserve(target: Element): void;
  disconnect(): void;
}

/** A single ResizeObserver shared by every observed element. */
export function createSizeWatcher(scheduler: FrameScheduler): SizeWatcher {
  const callbacks = new Map<Element, () => void>();
  const observer =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver((entries) => {
          const seen = new Set<Element>();
          for (const entry of entries) {
            const callback = callbacks.get(entry.target);
            if (!callback || seen.has(entry.target)) continue;
            seen.add(entry.target);
            scheduler.schedule(callback);
          }
        });

  return {
    observe(target, callback) {
      callbacks.set(target, callback);
      observer?.observe(target);
    },
    unobserve(target) {
      callbacks.delete(target);
      observer?.unobserve(target);
    },
    disconnect() {
      callbacks.clear();
      observer?.disconnect();
    },
  };
}
