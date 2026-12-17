/**
 * Isolated mock "Blender workspace" demo scenario.
 *
 * Pure data + deterministic markup: no DOM APIs, no external assets, no JS.
 * The body renderer only depends on the pane title prefix and pane id, so the
 * same pane renders identically after reorder / resize / reload.
 */
import { createLayout, type LayoutDoc, type Pane } from "@niri-layout/core";

/** Stable scenario identifier for hosts that want to select this preset. */
export const BLENDER_SCENARIO_ID = "blender" as const;

/**
 * Deterministic Blender-like seed document (v0.1.0 model):
 * root x-pipe → narrow tool rail, broad center column (viewport + timeline),
 * right column (outliner + properties). All pipe widths stay inside the demo
 * 200–1200 pipe bound.
 */
export function blenderSeedDoc(): LayoutDoc {
  return createLayout({
    activeLayerId: "workbench",
    layers: [
      {
        id: "workbench",
        activePaneId: "blender-viewport",
        root: {
          kind: "pipe",
          id: "root",
          flowAxis: "x",
          label: "Blender",
          children: [
            // Narrow left tool rail (direct pane so it can be narrower than a pipe).
            {
              kind: "pane",
              id: "blender-toolbar",
              paneType: "toolbar",
              title: "toolbar · tools",
              size: 64,
              minWidth: 48,
            },
            // Broad center column: 3D viewport above, timeline below.
            {
              kind: "pipe",
              id: "blender-center",
              flowAxis: "y",
              size: 820,
              minSize: 420,
              label: "Viewport",
              children: [
                {
                  kind: "pane",
                  id: "blender-viewport",
              paneType: "viewport",
                  title: "viewport · user perspective",
                  size: "fill",
                  minWidth: 360,
                  minHeight: 320,
                },
                {
                  kind: "pane",
                  id: "blender-timeline",
              paneType: "timeline",
                  title: "timeline · frame 1 / 250",
                  size: 150,
                  minWidth: 320,
                  minHeight: 110,
                },
              ],
            },
            // Right column: outliner on top, properties below.
            {
              kind: "pipe",
              id: "blender-right",
              flowAxis: "y",
              size: 360,
              minSize: 240,
              label: "Scene",
              children: [
                {
                  kind: "pane",
                  id: "blender-outliner",
              paneType: "outliner",
                  title: "outliner · scene collection",
                  size: 240,
                  minWidth: 220,
                  minHeight: 160,
                },
                {
                  kind: "pane",
                  id: "blender-properties",
              paneType: "properties",
                  title: "properties · object transform",
                  size: "fill",
                  minWidth: 220,
                  minHeight: 220,
                },
              ],
            },
          ],
        },
      },
    ],
  });
}

// --- deterministic pane body markup --------------------------------------

function escapeHtml(value: string): string {
  const map: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  };
  return value.replace(/[&<>"']/g, (character) => map[character] ?? character);
}

type BlenderPaneKind = "viewport" | "outliner" | "properties" | "timeline" | "toolbar";

function blenderPaneKindOf(pane: Pane): BlenderPaneKind | null {
  switch (pane.paneType) {
    case "viewport":
    case "outliner":
    case "properties":
    case "timeline":
    case "toolbar":
      return pane.paneType;
    default:
      return null;
  }
}

const round = (value: number): number => Math.round(value * 10) / 10;

function viewportGrid(): string {
  const lines: string[] = [];
  // Perspective floor lines converging toward the vanishing point.
  for (let index = -4; index <= 12; index += 1) {
    const xBottom = 40 + index * 68;
    lines.push(`<line x1="424" y1="246" x2="${xBottom}" y2="520" />`);
  }
  // Horizontal floor bars widen toward the camera.
  for (const y of [276, 304, 338, 380, 430, 492]) {
    const depth = (y - 246) / 274;
    const half = 40 + depth * 500;
    lines.push(`<line x1="${round(424 - half)}" y1="${y}" x2="${round(424 + half)}" y2="${y}" />`);
  }
  return lines.join("");
}

function viewportSvg(): string {
  const lightRays = [
    [0, -1],
    [0.72, -0.72],
    [1, 0],
    [0.72, 0.72],
    [0, 1],
    [-0.72, 0.72],
    [-1, 0],
    [-0.72, -0.72],
  ]
    .map(
      ([dx, dy]) =>
        `<line x1="${round(676 + (dx ?? 0) * 15)}" y1="${round(112 + (dy ?? 0) * 15)}" x2="${round(676 + (dx ?? 0) * 28)}" y2="${round(112 + (dy ?? 0) * 28)}" />`,
    )
    .join("");

  return (
    `<svg class="blender-vp-scene" viewBox="0 0 800 520" preserveAspectRatio="xMidYMid slice" aria-hidden="true">` +
    `<rect class="blender-vp-bg" x="0" y="0" width="800" height="520" fill="#1b1b1b" />` +
    `<rect class="blender-vp-horizon" x="0" y="0" width="800" height="246" fill="#252525" />` +
    `<g class="blender-vp-grid" stroke="#4a4a4a" stroke-width="1" opacity="0.58">${viewportGrid()}</g>` +
    `<line class="blender-axis-line is-x" x1="0" y1="326" x2="800" y2="326" stroke="#c95555" stroke-width="1.5" opacity="0.55" />` +
    `<line class="blender-axis-line is-y" x1="424" y1="246" x2="424" y2="520" stroke="#5fa866" stroke-width="1.5" opacity="0.55" />` +
    // Wireframe camera on the left, aiming at the cube.
    `<g class="blender-camera" stroke="#d6d6d6" stroke-width="1.5" fill="none" stroke-linejoin="round">` +
    `<path d="M196 274 L126 228 L126 332 Z" />` +
    `<path d="M126 228 L92 210 L92 342 L126 332" />` +
    `<path d="M92 210 L196 274 L92 342" />` +
    `<circle cx="176" cy="274" r="4" fill="#d6d6d6" stroke="none" />` +
    `<line x1="196" y1="274" x2="252" y2="292" stroke="#ff9a3c" stroke-dasharray="5 5" opacity="0.6" />` +
    `</g>` +
    `<text class="blender-object-label" x="102" y="196" fill="#d0d0d0" font-family="monospace" font-size="11">Camera</text>` +
    // Lamp / light with soft dashed influence circle.
    `<g class="blender-light">` +
    `<circle cx="676" cy="112" r="25" fill="none" stroke="#f2c94c" stroke-width="1.3" stroke-dasharray="4 5" opacity="0.75" />` +
    `<g stroke="#f2c94c" stroke-width="1.5" opacity="0.8">${lightRays}</g>` +
    `<circle cx="676" cy="112" r="7" fill="#f2c94c" />` +
    `<line x1="660" y1="133" x2="552" y2="228" stroke="#f2c94c" stroke-width="1" stroke-dasharray="4 6" opacity="0.45" />` +
    `<text class="blender-object-label" x="642" y="164" fill="#d0d0d0" font-family="monospace" font-size="11">Light</text>` +
    `</g>` +
    // Selected gray cube: shaded faces + dark edges + orange silhouette outline.
    `<g class="blender-cube">` +
    `<polygon class="blender-cube-face is-top" points="472,214 574,264 472,318 370,268" fill="#8c8c8c" />` +
    `<polygon class="blender-cube-face is-left" points="370,268 472,318 472,430 370,380" fill="#6b6b6b" />` +
    `<polygon class="blender-cube-face is-right" points="472,318 574,264 574,376 472,430" fill="#565656" />` +
    `<g class="blender-cube-edges" stroke="#333333" stroke-width="1.4" fill="none" stroke-linejoin="round">` +
    `<polyline points="370,268 472,318 574,264" />` +
    `<line x1="472" y1="318" x2="472" y2="430" />` +
    `</g>` +
    `<polygon class="blender-cube-outline" points="472,214 574,264 574,376 472,430 370,380 370,268" fill="none" stroke="#ff8f1f" stroke-width="3" stroke-linejoin="round" />` +
    `<circle class="blender-cube-origin" cx="472" cy="346" r="4" fill="#ff8f1f" stroke="#1b1b1b" stroke-width="1" />` +
    `</g>` +
    // Navigation gizmo.
    `<g class="blender-nav-gizmo" transform="translate(722 72)">` +
    `<circle cx="0" cy="0" r="3" fill="#dcdcdc" />` +
    `<line x1="0" y1="0" x2="34" y2="10" stroke="#d85a5a" stroke-width="2" />` +
    `<line x1="0" y1="0" x2="-26" y2="14" stroke="#65b86b" stroke-width="2" />` +
    `<line x1="0" y1="0" x2="0" y2="-34" stroke="#5b8fd9" stroke-width="2" />` +
    `<circle cx="34" cy="10" r="10" fill="#343434" stroke="#d85a5a" stroke-width="1.5" />` +
    `<text x="34" y="14" text-anchor="middle" fill="#f0f0f0" font-family="monospace" font-size="11">X</text>` +
    `<circle cx="-26" cy="14" r="10" fill="#343434" stroke="#65b86b" stroke-width="1.5" />` +
    `<text x="-26" y="18" text-anchor="middle" fill="#f0f0f0" font-family="monospace" font-size="11">Y</text>` +
    `<circle cx="0" cy="-34" r="10" fill="#343434" stroke="#5b8fd9" stroke-width="1.5" />` +
    `<text x="0" y="-30" text-anchor="middle" fill="#f0f0f0" font-family="monospace" font-size="11">Z</text>` +
    `</g>` +
    `</svg>`
  );
}

function viewportHtml(pane: Pane): string {
  return (
    `<div class="demo demo-blender demo-blender-viewport" data-pane="${escapeHtml(pane.id)}">` +
    viewportSvg() +
    `<div class="blender-vp-overlay">` +
    `<div class="blender-vp-header">` +
    `<span class="blender-vp-view">User Perspective</span>` +
    `<span class="blender-vp-path">(1) Collection | Cube</span>` +
    `<span class="blender-vp-mode">Object Mode</span>` +
    `<span class="blender-vp-shading">Solid · X-Ray off</span>` +
    `</div>` +
    `<div class="blender-vp-toolrail" aria-hidden="true">` +
    `<span class="blender-vp-tool" data-tool="select">▣</span>` +
    `<span class="blender-vp-tool" data-tool="cursor">⌖</span>` +
    `<span class="blender-vp-tool" data-tool="move">✥</span>` +
    `<span class="blender-vp-tool" data-tool="rotate">↻</span>` +
    `<span class="blender-vp-tool" data-tool="scale">⤢</span>` +
    `<span class="blender-vp-tool" data-tool="annotate">✎</span>` +
    `<span class="blender-vp-tool" data-tool="measure">⌁</span>` +
    `</div>` +
    `<div class="blender-vp-stats">` +
    `<span>Verts 8</span><span>Faces 6</span><span>Tris 12</span>` +
    `<span>Objects 1/3</span><span>3.1.0</span>` +
    `</div>` +
    `</div>` +
    `</div>`
  );
}

function outlinerHtml(pane: Pane): string {
  const row = (
    name: string,
    kind: string,
    depth: number,
    opts: { caret?: string; selected?: boolean; icon?: string } = {},
  ): string =>
    `<div class="blender-tree-row${opts.selected ? " is-selected" : ""}" data-kind="${kind}" data-depth="${depth}" role="treeitem">` +
    `<span class="blender-tree-caret">${opts.caret ?? ""}</span>` +
    `<span class="blender-tree-icon">${opts.icon ?? "▫"}</span>` +
    `<span class="blender-tree-name">${name}</span>` +
    `<span class="blender-tree-toggles">` +
    `<span class="blender-eye" title="Visible">◉</span>` +
    `<span class="blender-check" title="Selectable">☑</span>` +
    `</span>` +
    `</div>`;

  return (
    `<div class="demo demo-blender demo-blender-outliner" data-pane="${escapeHtml(pane.id)}">` +
    `<div class="blender-outliner-search">` +
    `<span class="blender-icon">⌕</span>` +
    `<span class="blender-outliner-placeholder">Search</span>` +
    `<span class="blender-outliner-filter">Filter</span>` +
    `</div>` +
    `<div class="blender-outliner-tree" role="tree" aria-label="Outliner">` +
    row("Scene Collection", "scene", 0, { caret: "▾", icon: "▱" }) +
    `<ul class="blender-tree-children">` +
    `<li class="blender-tree-item">` +
    row("Collection", "collection", 1, { caret: "▾", icon: "▱" }) +
    `<ul class="blender-tree-children">` +
    `<li class="blender-tree-item">${row("Camera", "camera", 2, { icon: "◈" })}</li>` +
    `<li class="blender-tree-item">${row("Cube", "cube", 2, { icon: "◆", selected: true })}</li>` +
    `<li class="blender-tree-item">${row("Light", "light", 2, { icon: "✷" })}</li>` +
    `</ul>` +
    `</li>` +
    `</ul>` +
    `</div>` +
    `<div class="demo-foot blender-outliner-foot">` +
    `<span class="blender-tag">Scene</span><span>View Layer</span>` +
    `<span class="mono">${escapeHtml(pane.id)}</span>` +
    `</div>` +
    `</div>`
  );
}

function propertiesHtml(pane: Pane): string {
  const vectorRow = (
    field: string,
    values: [string, string, string],
    labelSuffix = "",
  ): string =>
    `<div class="blender-prop-row" data-field="${field}">` +
    `<span class="blender-prop-label">${field}${labelSuffix}</span>` +
    `<div class="blender-prop-vector">` +
    `<span class="blender-field is-x"><span class="blender-axis is-x">X</span><span class="blender-field-value">${values[0]}</span></span>` +
    `<span class="blender-field is-y"><span class="blender-axis is-y">Y</span><span class="blender-field-value">${values[1]}</span></span>` +
    `<span class="blender-field is-z"><span class="blender-axis is-z">Z</span><span class="blender-field-value">${values[2]}</span></span>` +
    `</div>` +
    `</div>`;

  return (
    `<div class="demo demo-blender demo-blender-properties" data-pane="${escapeHtml(pane.id)}">` +
    `<div class="blender-prop-tabs" role="tablist" aria-label="Properties tabs">` +
    `<span class="blender-prop-tab is-active" data-tab="object">▣</span>` +
    `<span class="blender-prop-tab" data-tab="modifier">◈</span>` +
    `<span class="blender-prop-tab" data-tab="particle">✷</span>` +
    `<span class="blender-prop-tab" data-tab="physics">◎</span>` +
    `<span class="blender-prop-tab" data-tab="material">◐</span>` +
    `</div>` +
    `<div class="blender-prop-object">` +
    `<span class="blender-prop-object-icon">◆</span>` +
    `<span class="blender-prop-object-name">Cube</span>` +
    `<span class="blender-prop-object-kind">Mesh</span>` +
    `</div>` +
    `<div class="blender-prop-section is-open" data-section="transform">` +
    `<div class="blender-prop-heading">` +
    `<span class="blender-tree-caret">▾</span><span>Transform</span>` +
    `<span class="blender-prop-mode">XYZ Euler</span>` +
    `</div>` +
    vectorRow("Location", ["0 m", "0 m", "0 m"]) +
    vectorRow("Rotation", ["0°", "0°", "0°"]) +
    vectorRow("Scale", ["1.000", "1.000", "1.000"]) +
    `</div>` +
    `<div class="blender-prop-section" data-section="relations">` +
    `<div class="blender-prop-heading"><span class="blender-tree-caret">▸</span><span>Relations</span></div>` +
    `<div class="blender-prop-row"><span class="blender-prop-label">Parent</span><span class="blender-prop-value">Collection</span></div>` +
    `</div>` +
    `<div class="blender-prop-section" data-section="display">` +
    `<div class="blender-prop-heading"><span class="blender-tree-caret">▸</span><span>Display As</span></div>` +
    `<div class="blender-prop-row"><span class="blender-prop-label">Display As</span><span class="blender-prop-value">Textured</span></div>` +
    `</div>` +
    `<div class="demo-foot blender-properties-foot">` +
    `<span class="blender-tag">Object</span><span>Cube</span>` +
    `<span class="mono">${escapeHtml(pane.id)}</span>` +
    `</div>` +
    `</div>`
  );
}

function timelineSvg(): string {
  const width = 800;
  const left = 78;
  const right = 792;
  const xOf = (frame: number): number => round(left + ((frame - 1) / 249) * (right - left));
  const ticks: string[] = [];
  for (let frame = 1; frame <= 250; frame += 5) {
    const major = frame === 1 || frame % 25 === 0 || frame === 250;
    const x = xOf(frame);
    ticks.push(
      `<line class="blender-tl-tick${major ? " is-major" : ""}" x1="${x}" y1="${major ? 17 : 24}" x2="${x}" y2="38" stroke="${major ? "#8b8b8b" : "#555555"}" stroke-width="1" />`,
    );
    if (major) {
      const anchor = frame === 1 ? "start" : frame === 250 ? "end" : "middle";
      const labelX = frame === 1 ? left : frame === 250 ? right : x;
      ticks.push(
        `<text class="blender-tl-tick-label" x="${labelX}" y="13" text-anchor="${anchor}" fill="#c8c8c8" font-family="monospace" font-size="10">${frame}</text>`,
      );
    }
    if (major && frame > 1) {
      ticks.push(
        `<line class="blender-tl-gridline" x1="${x}" y1="40" x2="${x}" y2="124" stroke="#3f3f3f" stroke-width="1" opacity="0.8" />`,
      );
    }
  }

  const tracks: Array<{ name: string; color: string; frames: number[] }> = [
    { name: "Cube", color: "#f0a63a", frames: [1, 24, 48, 72, 96, 120] },
    { name: "Camera", color: "#6aa7e8", frames: [1, 60, 120, 180, 240] },
    { name: "Light", color: "#f2d06b", frames: [1, 42, 84, 126, 168, 210] },
  ];

  const trackRows = tracks
    .map((track, index) => {
      const top = 40 + index * 28;
      const centerY = top + 14;
      const keys = track.frames
        .map((frame) => {
          const x = xOf(frame);
          return `<polygon class="blender-tl-key" points="${x},${centerY - 5} ${x + 5},${centerY} ${x},${centerY + 5} ${x - 5},${centerY}" fill="${track.color}" stroke="#1b1b1b" stroke-width="1" />`;
        })
        .join("");
      return (
        `<rect class="blender-tl-track" x="0" y="${top}" width="${width}" height="28" fill="${index % 2 === 0 ? "#262626" : "#2b2b2b"}" />` +
        `<line x1="0" y1="${top}" x2="${width}" y2="${top}" stroke="#3d3d3d" stroke-width="1" />` +
        `<text class="blender-tl-track-label" x="10" y="${centerY + 4}" fill="#c8c8c8" font-family="monospace" font-size="10">${track.name}</text>` +
        keys
      );
    })
    .join("");

  const playheadX = xOf(1);
  return (
    `<svg class="blender-timeline-svg" viewBox="0 0 800 128" preserveAspectRatio="none" aria-hidden="true">` +
    `<rect class="blender-tl-bg" x="0" y="0" width="800" height="128" fill="#1f1f1f" />` +
    `<rect class="blender-tl-ruler" x="0" y="0" width="800" height="40" fill="#292929" />` +
    `<rect class="blender-tl-labels" x="0" y="40" width="76" height="88" fill="#232323" />` +
    `<line x1="77" y1="0" x2="77" y2="128" stroke="#444444" stroke-width="1" />` +
    ticks.join("") +
    trackRows +
    `<line class="blender-tl-playhead" x1="${playheadX}" y1="4" x2="${playheadX}" y2="128" stroke="#ff8f1f" stroke-width="2" />` +
    `<rect class="blender-tl-playhead-badge" x="${playheadX - 2}" y="1" width="24" height="15" rx="2" fill="#ff8f1f" />` +
    `<text class="blender-tl-playhead-label" x="${playheadX + 10}" y="12" text-anchor="middle" fill="#1b1b1b" font-family="monospace" font-size="10" font-weight="700">1</text>` +
    `</svg>`
  );
}

function timelineHtml(pane: Pane): string {
  return (
    `<div class="demo demo-blender demo-blender-timeline" data-pane="${escapeHtml(pane.id)}">` +
    `<div class="blender-timeline-controls">` +
    `<span class="blender-timeline-menu">View</span>` +
    `<span class="blender-timeline-menu">Marker</span>` +
    `<span class="blender-timeline-playback">` +
    `<span class="blender-tl-btn" data-action="first">⏮</span>` +
    `<span class="blender-tl-btn" data-action="prev">◀</span>` +
    `<span class="blender-tl-btn is-active" data-action="play">▶</span>` +
    `<span class="blender-tl-btn" data-action="next">▶|</span>` +
    `<span class="blender-tl-btn" data-action="last">⏭</span>` +
    `</span>` +
    `<span class="blender-timeline-frame">` +
    `<span class="blender-timeline-label">Frame</span>` +
    `<span class="blender-timeline-frame-value">1</span>` +
    `</span>` +
    `<span class="blender-timeline-range">Start 1 · End 250</span>` +
    `</div>` +
    timelineSvg() +
    `</div>`
  );
}

function toolbarHtml(pane: Pane): string {
  const tool = (id: string, label: string, glyph: string, active = false): string =>
    `<span class="blender-tool${active ? " is-active" : ""}" data-tool="${id}" title="${label}" aria-label="${label}">${glyph}</span>`;

  return (
    `<div class="demo demo-blender demo-blender-toolbar" data-pane="${escapeHtml(pane.id)}">` +
    `<div class="blender-toolbar-group">` +
    tool("select", "Select", "▣", true) +
    tool("cursor", "Cursor", "⌖") +
    tool("move", "Move", "✥") +
    tool("rotate", "Rotate", "↻") +
    tool("scale", "Scale", "⤢") +
    tool("transform", "Transform", "⌁") +
    `</div>` +
    `<div class="blender-toolbar-separator"></div>` +
    `<div class="blender-toolbar-group">` +
    tool("annotate", "Annotate", "✎") +
    tool("measure", "Measure", "⌁") +
    tool("add-cube", "Add Cube", "＋") +
    `</div>` +
    `</div>`
  );
}

/**
 * Deterministic pane body markup for Blender scenario panes.
 * Returns `null` when the title prefix is not one of the scenario kinds.
 */
export function blenderPaneBodyHtml(pane: Pane): string | null {
  switch (blenderPaneKindOf(pane)) {
    case "viewport":
      return viewportHtml(pane);
    case "outliner":
      return outlinerHtml(pane);
    case "properties":
      return propertiesHtml(pane);
    case "timeline":
      return timelineHtml(pane);
    case "toolbar":
      return toolbarHtml(pane);
    default:
      return null;
  }
}
