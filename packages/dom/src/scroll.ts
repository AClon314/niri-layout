/**
 * Edge auto-scroll for drag / resize.
 *
 * Native wheel and trackpad scrolling is never intercepted. This helper only
 * nudges the scroll offset while a pointer gesture holds near the container
 * edge; it runs on rAF and stops as soon as the pointer leaves the edge zone.
 */
export interface AutoScrollConfig {
  /** Distance from the edge where auto-scroll starts, in px. */
  edge?: number;
  /** Maximum speed in px per frame at the very edge. */
  maxSpeed?: number;
}

export interface AutoScroller {
  /** Point the scroller at the current pointer position (client coords). */
  update(clientX: number, clientY: number): void;
  /** Stop and release the frame loop. */
  stop(): void;
  /** Whether a frame loop is currently running. */
  readonly active: boolean;
}

export function createAutoScroller(target: HTMLElement, config: AutoScrollConfig = {}): AutoScroller {
  const edge = Math.max(1, config.edge ?? 56);
  const maxSpeed = Math.max(1, config.maxSpeed ?? 26);
  let velocityX = 0;
  let velocityY = 0;
  let frame = 0;

  const tick = (): void => {
    frame = 0;
    if (velocityX !== 0) target.scrollLeft += velocityX;
    if (velocityY !== 0) target.scrollTop += velocityY;
    if (velocityX !== 0 || velocityY !== 0) frame = requestAnimationFrame(tick);
  };

  const ensureFrame = (): void => {
    if (frame === 0 && (velocityX !== 0 || velocityY !== 0)) frame = requestAnimationFrame(tick);
  };

  return {
    get active() {
      return frame !== 0;
    },
    update(clientX: number, clientY: number) {
      const rect = target.getBoundingClientRect();
      const canScrollX = target.scrollWidth - target.clientWidth > 1;
      const canScrollY = target.scrollHeight - target.clientHeight > 1;
      velocityX = canScrollX ? edgeSpeed(clientX, rect.left, rect.right, target.scrollLeft, edge, maxSpeed) : 0;
      velocityY = canScrollY ? edgeSpeed(clientY, rect.top, rect.bottom, target.scrollTop, edge, maxSpeed) : 0;
      ensureFrame();
    },
    stop() {
      velocityX = 0;
      velocityY = 0;
      if (frame !== 0) cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}

/**
 * Signed px/frame from how deep the pointer is inside an edge zone.
 * `offset` is the current scroll offset, used to stop at the content edges.
 */
function edgeSpeed(
  position: number,
  start: number,
  end: number,
  offset: number,
  edge: number,
  maxSpeed: number,
): number {
  const zone = Math.min(edge, Math.max(1, (end - start) / 3));
  const fromStart = position - start;
  const fromEnd = end - position;
  if (fromStart < zone) {
    const depth = (zone - Math.max(0, fromStart)) / zone;
    if (offset <= 0) return 0;
    return -Math.ceil(maxSpeed * depth * depth);
  }
  if (fromEnd < zone) {
    const depth = (zone - Math.max(0, fromEnd)) / zone;
    return Math.ceil(maxSpeed * depth * depth);
  }
  return 0;
}
