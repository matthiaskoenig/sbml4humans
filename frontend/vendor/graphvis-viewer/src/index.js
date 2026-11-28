import {
  scenePacket,
  refreshPalette,
  updateEdgeGeometry,
  renderLinkValues,
  renderLinkIndices,
  edgeDependencies,
  prepareTerminalRotation,
  placeLabels,
  visibleCandidates,
  boundaryDistance,
} from "./decorations.js";
import { quadtree } from "d3-quadtree";

function normalizeSelectionStyle(style) {
  if (!style) return null;
  if (!/^#[\da-f]{6}$/i.test(style.accent) || typeof style.background !== "string")
    throw new TypeError(
      "Selection style requires a six-digit hexadecimal accent and a background color.",
    );
  return { accent: style.accent, background: style.background };
}

/** Pack visual instances without interpreting their domain objects. Colors use RGBA in 0..1. */
export function packScene(
  nodes,
  edges,
  { key = "", background = "#ffffff", foreground = "#222222" } = {},
) {
  const indices = new Map();
  const scene = {
    key,
    background,
    foreground,
    ids: [],
    entityIds: [],
    labels: [],
    labelPriorities: new Float32Array(nodes.length),
    positions: new Float32Array(nodes.length * 2),
    sizes: new Float32Array(nodes.length),
    shapes: new Float32Array(nodes.length),
    colors: new Float32Array(nodes.length * 4),
    strokeColors: new Float32Array(nodes.length * 4),
    strokeWidths: new Float32Array(nodes.length),
    dashedStrokes: [],
    links: new Float32Array(edges.length * 2),
    linkIds: [],
    linkVisualIds: [],
    linkColors: new Float32Array(edges.length * 4),
    linkWidths: new Float32Array(edges.length),
    linkStyles: new Float32Array(edges.length),
    linkArrows: [],
    startMarkers: [],
    endMarkers: [],
    linkLabels: [],
  };
  nodes.forEach((node, i) => {
    if (!node.id || indices.has(node.id))
      throw new Error(`Duplicate or empty visual id: ${node.id}`);
    if (![node.x, node.y].every(Number.isFinite))
      throw new Error(`Invalid coordinates: ${node.id}`);
    indices.set(node.id, i);
    scene.ids.push(node.id);
    scene.entityIds.push(node.entityId ?? node.id);
    scene.labels.push(node.label ?? node.id);
    scene.dashedStrokes.push(node.dashedStroke ?? false);
    scene.labelPriorities[i] = node.labelPriority ?? 1;
    scene.positions.set([node.x, node.y], i * 2);
    scene.sizes[i] = node.size ?? 14;
    scene.shapes[i] = node.shape ?? 0;
    scene.colors.set(node.color ?? [0.94, 0.94, 0.94, 1], i * 4);
    scene.strokeColors.set(node.strokeColor ?? [0.2, 0.2, 0.2, 1], i * 4);
    scene.strokeWidths[i] = node.strokeWidth ?? 1;
  });
  edges.forEach((edge, i) => {
    const source = indices.get(edge.source),
      target = indices.get(edge.target);
    if (source === undefined || target === undefined)
      throw new Error(`Unknown endpoint: ${edge.id}`);
    scene.links.set([source, target], i * 2);
    scene.linkIds.push(edge.entityId ?? edge.id);
    scene.linkVisualIds.push(edge.id);
    scene.linkColors.set(edge.color ?? [0.3, 0.3, 0.3, 1], i * 4);
    scene.linkWidths[i] = edge.width ?? 1;
    scene.linkStyles[i] = edge.style ?? 0;
    scene.linkArrows.push(edge.arrow ?? false);
    scene.startMarkers.push(edge.startMarker ?? "none");
    scene.endMarkers.push(edge.endMarker ?? (edge.arrow ? "triangle" : "none"));
    scene.linkLabels.push(edge.label ?? edge.id);
  });
  return scene;
}

/** Linear-time component layout for an initial view. Supplied scientific coordinates bypass it. */
export function layoutGraph(count, links, spacing = 100) {
  const adjacent = Array.from({ length: count }, () => []);
  for (let i = 0; i < links.length; i += 2) {
    const a = links[i],
      b = links[i + 1];
    adjacent[a].push(b);
    adjacent[b].push(a);
  }
  const positions = new Float32Array(count * 2),
    seen = new Uint8Array(count);
  let offsetX = 0,
    offsetY = 0,
    rowHeight = 0;
  const rowWidth = Math.max(800, Math.sqrt(count) * spacing * 1.8);
  for (let root = 0; root < count; root++) {
    if (seen[root]) continue;
    const queue = [root],
      depths = [0],
      levels = [];
    seen[root] = 1;
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const node = queue[cursor],
        depth = depths[cursor];
      (levels[depth] ??= []).push(node);
      for (const neighbor of adjacent[node])
        if (!seen[neighbor]) {
          seen[neighbor] = 1;
          queue.push(neighbor);
          depths.push(depth + 1);
        }
    }
    const height = levels.reduce((largest, level) => Math.max(largest, level.length), 0) * spacing;
    const width = levels.length * spacing * 1.6;
    if (offsetX && offsetX + width > rowWidth) {
      offsetX = 0;
      offsetY += rowHeight + spacing;
      rowHeight = 0;
    }
    levels.forEach((level, depth) =>
      level.forEach((node, i) => {
        positions[node * 2] = offsetX + depth * spacing * 1.6;
        positions[node * 2 + 1] = offsetY + i * spacing + (height - level.length * spacing) / 2;
      }),
    );
    offsetX += width + spacing;
    rowHeight = Math.max(rowHeight, height);
  }
  return positions;
}

/** A controlled Cosmos view. Selection and color updates never rebuild topology or positions. */
export class CosmosViewer {
  constructor(
    container,
    {
      loadGraph,
      onSelect,
      onHover,
      onStatus,
      onVisible,
      fadeUnselected = true,
      draggable = false,
      glyphWorldScale,
      labelFontSize = 13,
      curvedEdges = false,
      selectionStyle = null,
    } = {},
  ) {
    this.container = container;
    this.loadGraph = loadGraph ?? (async () => (await import("@cosmos.gl/graph")).Graph);
    this.onSelect = onSelect;
    this.onHover = onHover;
    this.onStatus = onStatus;
    this.onVisible = onVisible;
    this.fadeUnselected = fadeUnselected;
    this.draggable = draggable;
    this.curvedEdges = curvedEdges;
    this.selectionStyle = normalizeSelectionStyle(selectionStyle);
    this.selectedIndices = new Set();
    this.selectedEdges = [];
    this.selectionColors = null;
    this.selectionColorsBase = null;
    this.selectionColorsApplied = [];
    this.glyphWorldScale =
      Number.isFinite(glyphWorldScale) && glyphWorldScale > 0 ? glyphWorldScale : null;
    this.glyphScale = 1;
    this.pointSizeScale = 1;
    this.linkWidthScale = 1;
    this.generation = 0;
    this.destroyed = false;
    this.scene = null;
    this.selected = null;
    this.selectedLink = null;
    this.filter = null;
    this.labelLimit = 160;
    this.labelFontSize = labelFontSize;
    this.showLabels = true;
    this.svg =
      container.ownerDocument?.createElementNS?.("http://www.w3.org/2000/svg", "svg") ?? null;
    if (this.svg) {
      this.svg.setAttribute("aria-hidden", "true");
      this.svg.setAttribute("data-testid", "viewer-labels");
      Object.assign(this.svg.style, {
        position: "absolute",
        inset: "0",
        width: "100%",
        height: "100%",
        pointerEvents: "none",
        zIndex: "1",
      });
      container.appendChild(this.svg);
    }
    this.measure = container.ownerDocument?.createElement?.("canvas").getContext("2d") ?? null;
    this.widths = new Map();
    this.observer = new ResizeObserver(() => {
      if (this.uploaded) {
        this.engine?.render(undefined, 0);
        this.scheduleDecorations();
      }
    });
    this.observer.observe(container);
    if (draggable) this.listenForDragging();
  }

  async initialize() {
    if (this.initializing) return this.initializing;
    this.onStatus?.("loading");
    this.initializing = (async () => {
      const Graph = await this.loadGraph();
      if (this.destroyed) return null;
      const engine = new Graph(this.container, {
        enableSimulation: false,
        enableDrag: false,
        ...(this.draggable ? { hoveredPointCursor: "grab" } : {}),
        rescalePositions: false,
        fitViewOnInit: false,
        transitionDuration: 0,
        showFPSMonitor: false,
        backgroundColor: "#ffffff",
        pointDefaultSize: 14,
        pointSizeScale: this.pointSizeScale,
        linkWidthScale: this.linkWidthScale,
        scalePointsOnZoom: this.glyphWorldScale !== null,
        scaleLinksOnZoom: false,
        curvedLinks: false,
        pointGreyoutOpacity: 0.45,
        linkGreyoutOpacity: 0.25,
        pointDefaultStrokeColor: "#333333",
        pointDefaultStrokeWidth: 1,
        outlinedPointRingColor: this.selectionStyle?.accent ?? "#008b8b",
        hoveredPointRingColor: this.selectionStyle?.accent ?? "#008b8b",
        renderHoveredPointRing: true,
        hoveredLinkWidthIncrease: 1.5,
        linkDefaultArrows: false,
        linkVisibilityMinTransparency: 1,
        onPointClick: (i, _position, event) => {
          if (this.uploaded) this.selectPoint(i, event);
        },
        onLinkClick: (i) => {
          if (this.uploaded) this.emitLink(this.packet.linkOwners?.[i] ?? i);
        },
        onBackgroundClick: () => {
          if (this.uploaded) this.onSelect?.(null);
        },
        onPointMouseOver: (i) => {
          if (!this.uploaded || this.owners[i] === null) return;
          const owner = this.owners?.[i] ?? i;
          this.hovered = this.pointEntity(i);
          this.scheduleDecorations();
          this.onHover?.(
            owner >= 0
              ? (this.scene?.labels[owner] ?? "")
              : (this.scene?.linkLabels[-1 - owner] ?? ""),
            this.hovered,
          );
        },
        onPointMouseOut: () => {
          this.hovered = null;
          this.scheduleDecorations();
          this.onHover?.("");
        },
        onLinkMouseOver: (i) => {
          if (!this.uploaded) return;
          const edge = this.packet.linkOwners?.[i] ?? i;
          this.onHover?.(this.scene.linkLabels[edge] ?? "", this.scene.linkIds[edge]);
        },
        onLinkMouseOut: () => this.onHover?.(""),
        onZoom: () => this.scheduleDecorations(),
        onZoomEnd: () => this.scheduleDecorations(),
      });
      this.engine = engine;
      await engine.ready;
      if (this.destroyed) return null;
      if (this.svg && this.svg.parentNode !== this.container) this.container.appendChild(this.svg);
      return engine;
    })();
    return this.initializing;
  }

  async setScene(scene, { labels = true, fit = true } = {}) {
    if (this.destroyed) return;
    const generation = ++this.generation;
    try {
      const engine = await this.initialize();
      if (!engine || this.destroyed || generation !== this.generation) return;
      engine.setConfigPartial({ backgroundColor: scene.background });
      const packet = scenePacket(scene, this.container.ownerDocument, this.curvedEdges);
      this.packet = packet;
      if (this.draggable) {
        this.incidentEdges = new Map();
        for (const edge of packet.decoratedEdges) {
          for (const index of edgeDependencies(scene, packet, edge)) {
            if (!this.incidentEdges.has(index)) this.incidentEdges.set(index, []);
            this.incidentEdges.get(index).push(edge);
          }
        }
      }
      this.endDrag({ discard: true });
      this.showLabels = labels;
      this.markerScale = null;
      this.markerWorldScale = null;
      this.radiusScale = null;
      this.radii = new Float32Array(scene.ids.length);
      this.scene = scene;
      this.selectedIndices = new Set();
      this.selectedEdges = [];
      this.selectionColorsBase = null;
      this.selectionColorsApplied = [];
      this.emphasizedLinks = [];
      this.emphasizedWidths = null;
      this.spatial = quadtree()
        .x((i) => scene.positions[i * 2])
        .y((i) => scene.positions[i * 2 + 1])
        .addAll(scene.ids.map((_, i) => i));
      this.owners = packet.owners;
      engine.setPointPositions(packet.positions, true);
      engine.setPointShapes(packet.shapes);
      engine.setPointSizes(packet.sizes);
      engine.setPointColors(packet.colors);
      engine.setPointStrokeColors(packet.strokeColors);
      engine.setPointStrokeWidths(packet.strokeWidths);
      engine.setImageData(packet.images);
      engine.setPointImageIndices(packet.imageIndices);
      engine.setPointImageSizes(packet.imageSizes);
      engine.setPointRenderOrder?.(
        Uint32Array.from({ length: packet.owners.length }, (_, i) =>
          i < packet.terminals.length ? scene.ids.length + i : i - packet.terminals.length,
        ),
      );
      engine.setLinks(packet.links);
      engine.setLinkColors(renderLinkValues(packet, scene.linkColors, 4));
      engine.setLinkWidths(renderLinkValues(packet, scene.linkWidths));
      engine.setLinkStyles(renderLinkValues(packet, scene.linkStyles));
      engine.setLinkArrows(Array(packet.links.length / 2).fill(false));
      this.uploaded = true;
      this.setVisible(true);
      this.select(this.selected);
      engine.render(0, 0);
      if (fit) this.fit();
      this.scheduleDecorations();
      this.onStatus?.("ready");
    } catch (error) {
      if (!this.destroyed && generation === this.generation) {
        this.onStatus?.("failed", error);
        this.clear();
        this.engine?.destroy();
        this.engine = null;
        this.initializing = null;
      }
    }
  }

  emitLink(edge) {
    this.onSelect?.(this.scene.linkIds[edge] ?? null, {
      edgeId: this.scene.linkVisualIds?.[edge],
    });
  }

  selectPoint(index, event) {
    const owner = this.owners?.[index];
    if (owner === null || owner === undefined) return;
    // Terminal sprite padding must never intercept a click inside a domain glyph.
    const hit = owner < 0 ? this.pointAt(event?.clientX, event?.clientY) : owner;
    if (hit >= 0)
      this.onSelect?.(this.scene.entityIds[hit], {
        nodeId: this.scene.ids[hit],
      });
    else this.emitLink(-1 - owner);
  }

  pointEntity(index, event) {
    if (this.owners?.[index] === null) return null;
    const owner = this.owners?.[index] ?? index;
    // Terminal sprite padding must never intercept a click inside a domain glyph.
    const hit = owner < 0 ? this.pointAt(event?.clientX, event?.clientY) : -1;
    if (hit >= 0) return this.scene.entityIds[hit];
    return (owner >= 0 ? this.scene?.entityIds[owner] : this.scene?.linkIds[-1 - owner]) ?? null;
  }

  pointAt(clientX, clientY) {
    if (
      !Number.isFinite(clientX) ||
      !Number.isFinite(clientY) ||
      !this.spatial ||
      !this.radii ||
      !Number.isFinite(this.maxRadius) ||
      !this.engine?.spaceToScreenPosition
    )
      return -1;
    const rect = this.container.getBoundingClientRect();
    const x = clientX - rect.left,
      y = clientY - rect.top;
    const origin = this.engine.spaceToScreenPosition([0, 0]);
    const axis = this.engine.spaceToScreenPosition([1, 1]);
    const sx = axis[0] - origin[0],
      sy = axis[1] - origin[1];
    if (Math.abs(sx) < 1e-9 || Math.abs(sy) < 1e-9) return -1;
    const wx = (x - origin[0]) / sx,
      wy = (y - origin[1]) / sy;
    const range = (this.maxRadius * Math.SQRT2) / Math.min(Math.abs(sx), Math.abs(sy));
    let hit = -1;
    this.spatial.visit((node, x0, y0, x1, y1) => {
      if (x0 > wx + range || x1 < wx - range || y0 > wy + range || y1 < wy - range) return true;
      if (!node.length) {
        let leaf = node;
        do {
          const i = leaf.data;
          const dx = x - origin[0] - this.scene.positions[i * 2] * sx;
          const dy = y - origin[1] - this.scene.positions[i * 2 + 1] * sy;
          if (
            this.scene.colors[i * 4 + 3] > 0 &&
            Math.hypot(dx, dy) <= boundaryDistance(this.scene.shapes[i], this.radii[i], dx, dy)
          )
            hit = Math.max(hit, i);
        } while ((leaf = leaf.next));
      }
      return false;
    });
    return hit;
  }

  pointerPosition(event) {
    const { left, top } = this.container.getBoundingClientRect();
    return this.engine.screenToSpacePosition([event.clientX - left, event.clientY - top]);
  }

  listenForDragging() {
    const owner = this.container.ownerDocument;
    this.dragListeners = new (owner?.defaultView?.AbortController ?? AbortController)();
    const options = { capture: true, signal: this.dragListeners.signal };
    // Cosmos uses mouse and touch gestures for panning. Only consume starts owned by a node.
    const stopPan = (event) => {
      if (this.drag) event.stopPropagation();
    };
    this.container.addEventListener(
      "pointerdown",
      (event) => {
        if (this.drag && event.pointerId !== this.drag.pointerId) this.endDrag({ cancel: true });
        if (
          !this.uploaded ||
          !event.isPrimary ||
          event.button !== 0 ||
          event.target.tagName !== "CANVAS"
        )
          return;
        this.skipClick = false;
        const index = this.pointAt(event.clientX, event.clientY);
        if (index < 0 || !this.engine.screenToSpacePosition) return;
        const origin = Array.from(this.scene.positions.subarray(index * 2, index * 2 + 2));
        const [x, y] = this.pointerPosition(event);
        this.prepareNodeDrag(index);
        this.drag = {
          index,
          pointerId: event.pointerId,
          target: event.target,
          origin,
          start: [event.clientX, event.clientY],
          offset: [origin[0] - x, origin[1] - y],
          moved: false,
          position: null,
        };
        event.target.setPointerCapture(event.pointerId);
        event.preventDefault();
        this.onSelect?.(this.scene.entityIds[index], {
          nodeId: this.scene.ids[index],
        });
      },
      options,
    );
    this.container.addEventListener("mousedown", stopPan, options);
    this.container.addEventListener("touchstart", stopPan, options);
    this.container.addEventListener(
      "pointermove",
      (event) => {
        const drag = this.drag;
        if (!drag || drag.pointerId !== event.pointerId) return;
        if (
          !drag.moved &&
          Math.hypot(event.clientX - drag.start[0], event.clientY - drag.start[1]) < 4
        )
          return;
        drag.moved = true;
        const [x, y] = this.pointerPosition(event);
        drag.position = [x + drag.offset[0], y + drag.offset[1]];
        this.scheduleDecorations();
      },
      options,
    );
    this.container.addEventListener(
      "pointerup",
      (event) => {
        const drag = this.drag;
        if (!drag || drag.pointerId !== event.pointerId) return;
        if (drag.moved) {
          const [x, y] = this.pointerPosition(event);
          drag.position = [x + drag.offset[0], y + drag.offset[1]];
        }
        this.endDrag();
      },
      options,
    );
    for (const type of ["pointercancel", "lostpointercapture"]) {
      this.container.addEventListener(
        type,
        (event) => {
          if (this.drag?.pointerId === event.pointerId) this.endDrag({ cancel: true });
        },
        options,
      );
    }
    this.container.addEventListener(
      "click",
      (event) => {
        if (this.skipClick && (event.detail || event.pointerType)) {
          this.skipClick = false;
          event.stopPropagation();
        }
      },
      options,
    );
    owner?.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape" && this.drag) {
          event.preventDefault();
          event.stopPropagation();
          this.endDrag({ cancel: true });
        }
      },
      options,
    );
  }

  endDrag({ cancel = false, discard = false } = {}) {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    this.skipClick = true;
    if (drag.target.hasPointerCapture(drag.pointerId))
      drag.target.releasePointerCapture(drag.pointerId);
    if (drag.moved && !discard) {
      const [x, y] = cancel ? drag.origin : (drag.position ?? drag.origin);
      this.moveNode(drag.index, x, y);
      this.scheduleDecorations();
    }
  }

  prepareNodeDrag(index) {
    let changed = false;
    for (const edge of this.incidentEdges?.get(index) ?? [])
      for (const marker of this.packet.edgeTerminals[edge])
        changed =
          prepareTerminalRotation(
            this.packet,
            this.packet.terminals[marker],
            this.container.ownerDocument,
          ) || changed;
    if (changed) this.engine.setImageData(this.packet.images);
  }

  moveNode(index, x, y) {
    const { engine, scene, packet, spatial } = this;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.prepareNodeDrag(index);
    spatial.remove(index);
    scene.positions.set([x, y], index * 2);
    spatial.add(index);
    const position = scene.positions.subarray(index * 2, index * 2 + 2);
    packet.positions.set(position, index * 2);
    const edges = this.incidentEdges?.get(index) ?? [];
    const update = updateEdgeGeometry(
      scene,
      packet,
      edges,
      this.markerScale ?? 1,
      this.radii,
      this.glyphScale,
    );
    engine.setPointPositionsByIndices(
      [index, ...update.indices],
      [...position, ...update.positions],
    );
    if (update.anglesChanged) engine.setPointImageIndices(packet.imageIndices);
    if (update.sizesChanged) engine.setPointImageSizes(packet.imageSizes);
    if (update.anglesChanged || update.sizesChanged) engine.render(undefined, 0);
  }

  /** Emphasize a specific display edge even when several edges share an SBML identity. */
  selectLink(id) {
    this.selectedLink = id;
    this.select(this.selected);
  }

  /** Share a host's selection accent without changing biological colors or geometry. */
  setSelectionStyle(style) {
    style = normalizeSelectionStyle(style);
    if (
      this.selectionStyle?.accent === style?.accent &&
      this.selectionStyle?.background === style?.background
    )
      return;
    this.selectionStyle = style;
    this.engine?.setConfigPartial({
      outlinedPointRingColor: style?.accent ?? "#008b8b",
      hoveredPointRingColor: style?.accent ?? "#008b8b",
    });
    if (this.uploaded) {
      this.uploadPalette();
      this.scheduleDecorations();
    }
  }

  /** Reuse one overlay buffer; restoring a selection never changes authored edge colors. */
  selectionPalette() {
    const base = this.scene.linkColors;
    if (!this.selectionStyle || !this.selectedEdges.length) return base;
    if (this.selectionColorsBase !== base) {
      this.selectionColors = new Float32Array(base);
      this.selectionColorsBase = base;
      this.selectionColorsApplied = [];
    }
    const result = this.selectionColors;
    for (const edge of this.selectionColorsApplied)
      result.set(base.subarray(edge * 4, edge * 4 + 4), edge * 4);
    const hex = this.selectionStyle.accent;
    const rgb = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);
    for (const edge of this.selectedEdges) result.set([...rgb, base[edge * 4 + 3]], edge * 4);
    this.selectionColorsApplied = this.selectedEdges;
    return result;
  }

  select(entityId) {
    this.selected = entityId;
    const engine = this.engine,
      scene = this.scene;
    if (!engine || !scene || !this.uploaded) return;
    const selected = new Set();
    const links = [];
    const explicit = [];
    const related = new Set();
    if (entityId !== null || this.selectedLink !== null) {
      scene.entityIds.forEach((id, i) => {
        if (id === entityId) {
          selected.add(i);
          related.add(i);
        }
      });
      for (let i = 0; i < scene.linkIds.length; i++) {
        const a = scene.links[i * 2],
          b = scene.links[i * 2 + 1];
        const active =
          this.selectedLink !== null
            ? scene.linkVisualIds?.[i] === this.selectedLink
            : selected.has(a) || selected.has(b) || scene.linkIds[i] === entityId;
        if (
          this.selectedLink !== null
            ? scene.linkVisualIds?.[i] === this.selectedLink
            : scene.linkIds[i] === entityId
        )
          explicit.push(i);
        if (active) {
          links.push(i);
          related.add(a);
          related.add(b);
        }
      }
    }
    this.selectedIndices = selected;
    const changedEdges =
      explicit.length !== this.selectedEdges.length ||
      explicit.some((edge, i) => edge !== this.selectedEdges[i]);
    this.selectedEdges = explicit;
    if (this.selectionStyle && changedEdges) this.uploadPalette();
    let points;
    if (this.filter === null && this.fadeUnselected && related.size) {
      points = [];
      const relatedLinks = new Set(links);
      this.owners.forEach((owner, i) => {
        if (owner !== null && (owner >= 0 ? related.has(owner) : relatedLinks.has(-1 - owner)))
          points.push(i);
      });
    }
    if (!this.fadeUnselected && (links.length || this.emphasizedLinks.length)) {
      const widths = (this.emphasizedWidths ??= new Float32Array(scene.linkWidths));
      for (const index of this.emphasizedLinks) widths[index] = scene.linkWidths[index];
      for (const index of links) {
        const base = scene.linkWidths[index];
        widths[index] = (Number.isFinite(base) ? base : 1) + 1.5;
      }
      this.emphasizedLinks = links;
      engine.setLinkWidths(renderLinkValues(this.packet, widths));
    }
    engine.setConfigPartial({
      ...(this.filter === null
        ? {
            highlightedPointIndices: points,
            highlightedLinkIndices: points ? renderLinkIndices(this.packet, links) : undefined,
          }
        : this.filterHighlights()),
      outlinedPointIndices: selected.size ? [...selected] : undefined,
    });
    engine.render(undefined, 0);
    this.scheduleDecorations();
  }

  /** Dim context for an independent search without changing scene colors or selection. */
  setFilter(ids) {
    if (this.filter === ids) return;
    this.filter = ids;
    if (!this.uploaded) return;
    if (ids === null && this.fadeUnselected) {
      this.select(this.selected);
      return;
    }
    this.engine.setConfigPartial(this.filterHighlights());
    this.engine.render(undefined, 0);
    this.scheduleDecorations();
  }

  filterHighlights() {
    const { scene, filter, selected, packet } = this;
    const points = [];
    const links = [];
    if (filter !== null) {
      const matchingPoints = new Uint8Array(scene.ids.length);
      const matchingLinks = new Uint8Array(scene.linkIds.length);
      const matches = (id) => id === selected || filter.has(id);
      scene.entityIds.forEach((id, i) => {
        if (matches(id)) {
          matchingPoints[i] = 1;
          points.push(i);
        }
      });
      scene.linkIds.forEach((id, i) => {
        if (
          matches(id) ||
          scene.linkVisualIds?.[i] === this.selectedLink ||
          matchingPoints[scene.links[i * 2]] ||
          matchingPoints[scene.links[i * 2 + 1]]
        ) {
          matchingLinks[i] = 1;
          links.push(i);
        }
      });
      packet.terminals.forEach(({ edge }, i) => {
        if (matchingLinks[edge]) points.push(scene.ids.length + i);
      });
    }
    return {
      highlightedPointIndices:
        filter !== null && points.length < packet.owners.length ? points : undefined,
      highlightedLinkIndices:
        filter !== null && links.length < scene.linkIds.length
          ? renderLinkIndices(packet, links)
          : undefined,
    };
  }

  /** Update a palette without changing geometry, spatial lookup, selection or camera. */
  updatePalette({ colors, strokeColors, linkColors, background, foreground }) {
    const scene = this.scene;
    if (!scene || !this.uploaded) return;
    for (const [name, values] of Object.entries({
      colors,
      strokeColors,
      linkColors,
    })) {
      if (!(values instanceof Float32Array) || values.length !== scene[name].length)
        throw new Error(`Palette ${name} count does not match the scene`);
    }
    Object.assign(scene, {
      colors,
      strokeColors,
      linkColors,
      background,
      foreground,
    });
    this.uploadPalette();
  }

  /** Change graph encodings while retaining its viewport, topology and dragged coordinates. */
  updateStyles(styles) {
    const { scene, packet, engine } = this;
    if (!scene || !this.uploaded) return;
    for (const [name, values] of Object.entries(styles)) {
      if (!(values instanceof Float32Array) || values.length !== scene[name]?.length)
        throw new Error(`Style ${name} count does not match the scene`);
    }
    Object.assign(scene, styles);
    if (styles.sizes) {
      packet.sizes.set(styles.sizes);
      engine.setPointSizes(packet.sizes);
      this.radiusScale = null;
      this.markerScale = null;
    }
    if (styles.colors || styles.linkColors || styles.sizes) this.uploadPalette();
    if (styles.linkWidths) {
      this.emphasizedWidths = null;
      this.emphasizedLinks = [];
      engine.setLinkWidths(renderLinkValues(packet, styles.linkWidths));
      this.select(this.selected);
    }
    engine.render(undefined, 0);
    this.scheduleDecorations();
  }

  uploadPalette() {
    const { scene, packet, engine } = this;
    const linkColors = this.selectionPalette();
    refreshPalette({ ...scene, linkColors }, packet, this.container.ownerDocument);
    engine.setConfigPartial({ backgroundColor: scene.background });
    engine.setPointColors(packet.colors);
    engine.setPointStrokeColors(packet.strokeColors);
    engine.setLinkColors(renderLinkValues(packet, linkColors, 4));
    engine.setImageData(packet.images);
    engine.setPointImageIndices(packet.imageIndices);
    engine.setPointImageSizes(packet.imageSizes);
    engine.render(undefined, 0);
    this.scheduleDecorations();
  }

  uploadEdgePositions({ indices, positions }) {
    if (indices.length <= 2048) this.engine.setPointPositionsByIndices(indices, positions);
    else this.engine.setPointPositions(this.packet.positions, true);
  }

  /** Metadata changes only text. It does not upload graph geometry or restart layout. */
  updateLabels(labels, visible = this.showLabels) {
    if (!this.scene || labels.length !== this.scene.ids.length) return;
    this.scene.labels = labels;
    this.showLabels = visible;
    this.scheduleDecorations();
  }

  scheduleDecorations() {
    if (
      this.frame ||
      this.destroyed ||
      !this.uploaded ||
      typeof requestAnimationFrame === "undefined"
    )
      return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      if (this.drag?.position) {
        this.moveNode(this.drag.index, ...this.drag.position);
        this.drag.position = null;
      }
      this.refreshDecorations();
    });
  }

  refreshDecorations() {
    const scene = this.scene,
      engine = this.engine;
    if (!this.uploaded || !scene || !engine?.spaceToScreenPosition) return;
    const origin = engine.spaceToScreenPosition([0, 0]),
      xAxis = engine.spaceToScreenPosition([1, 0]),
      yAxis = engine.spaceToScreenPosition([0, 1]);
    const sx = xAxis[0] - origin[0],
      sy = yAxis[1] - origin[1],
      scale = Math.abs(sx);
    if (!Number.isFinite(scale) || scale < 1e-9) return;
    if (
      this.radiusScale === null ||
      Math.abs(this.radiusScale - scale) > Math.max(1e-8, scale * 1e-6)
    ) {
      if (this.glyphWorldScale !== null) {
        this.glyphScale = Math.min(1, scale * this.glyphWorldScale);
        const pointSizeScale = this.glyphScale / scale;
        const linkWidthScale = Math.max(0.45, this.glyphScale);
        if (
          Math.abs(pointSizeScale - this.pointSizeScale) > 1e-8 ||
          Math.abs(linkWidthScale - this.linkWidthScale) > 1e-8
        ) {
          this.pointSizeScale = pointSizeScale;
          this.linkWidthScale = linkWidthScale;
          engine.setConfigPartial({ pointSizeScale, linkWidthScale });
        }
      }
      this.maxRadius = 0;
      this.clampedRadii = false;
      for (let i = 0; i < scene.ids.length; i++) {
        const diameter = engine.getPointRadiusByIndex?.(i) ?? scene.sizes[i];
        const radius = (diameter * this.pointSizeScale) / 2;
        const projected = this.glyphWorldScale !== null ? (diameter * this.glyphScale) / 2 : radius;
        const actual = engine.spaceToScreenRadius?.(radius) ?? projected;
        this.radii[i] = actual;
        if (Math.abs(actual - projected) > 1e-5) this.clampedRadii = true;
        this.maxRadius = Math.max(this.maxRadius, this.radii[i]);
      }
      this.radiusScale = scale;
    }
    // When glyphs and the camera scale together, terminal positions in world units stay fixed.
    const markerWorldScale = this.clampedRadii ? null : this.glyphScale / scale;
    const markerScaleChanged =
      markerWorldScale === null || this.markerWorldScale === null
        ? Math.abs(this.markerScale - scale) > Math.max(1e-8, scale * 1e-6)
        : Math.abs(this.markerWorldScale - markerWorldScale) >
          Math.max(1e-8, markerWorldScale * 1e-6);
    if (this.packet?.decoratedEdges.length && (this.markerScale === null || markerScaleChanged)) {
      const updated = updateEdgeGeometry(
        scene,
        this.packet,
        this.packet.decoratedEdges,
        scale,
        this.radii,
        this.glyphScale,
      );
      this.uploadEdgePositions(updated);
      if (updated.sizesChanged) engine.setPointImageSizes(this.packet.imageSizes);
      if (updated.anglesChanged) engine.setPointImageIndices(this.packet.imageIndices);
      engine.render(undefined, 0);
      this.markerWorldScale = markerWorldScale;
    }
    this.markerScale = scale;
    if (!this.svg) return;
    this.svg.replaceChildren();
    if (this.selectionStyle) {
      let count = 0;
      for (const i of this.selectedIndices) {
        const x = origin[0] + scene.positions[i * 2] * sx;
        const y = origin[1] + scene.positions[i * 2 + 1] * sy;
        const radius = this.radii[i] + 4;
        if (
          x + radius < 0 ||
          y + radius < 0 ||
          x - radius > this.container.clientWidth ||
          y - radius > this.container.clientHeight
        )
          continue;
        const halo = this.container.ownerDocument.createElementNS(
          "http://www.w3.org/2000/svg",
          "circle",
        );
        for (const [name, value] of Object.entries({
          cx: x,
          cy: y,
          r: radius,
          fill: "none",
          stroke: this.selectionStyle.accent,
          "stroke-width": 2.5,
          "data-selection-node": scene.ids[i],
        }))
          halo.setAttribute(name, value);
        this.svg.appendChild(halo);
        if (++count >= 200) break;
      }
    }
    if (!this.showLabels) {
      if (this.visibleKey) {
        this.visibleKey = "";
        this.onVisible?.([]);
      }
      return;
    }
    const width = this.container.clientWidth,
      height = this.container.clientHeight,
      candidates = visibleCandidates(
        scene,
        { x: origin[0], y: origin[1], sx, sy },
        width,
        height,
        this.selected,
        this.hovered,
        2000,
        this.glyphWorldScale !== null ? this.radii : undefined,
        this.filter,
      );
    if (this.widths.size > 4096) this.widths.clear();
    if (this.measure) this.measure.font = `${this.labelFontSize}px sans-serif`;
    for (const candidate of candidates) {
      const i = candidate.index;
      let text = scene.labels[i];
      if (text.length > 36) text = `${text.slice(0, 35)}…`;
      if (!this.widths.has(text))
        this.widths.set(text, this.measure?.measureText(text).width ?? text.length * 7);
      candidate.text = text;
      candidate.width = this.widths.get(text);
    }
    const collides = (box, owner) => {
      if (!this.spatial) return false;
      const xa = (box.x - this.maxRadius - origin[0]) / sx,
        xb = (box.x + box.width + this.maxRadius - origin[0]) / sx;
      const ya = (box.y - this.maxRadius - origin[1]) / sy,
        yb = (box.y + box.height + this.maxRadius - origin[1]) / sy;
      const minX = Math.min(xa, xb),
        maxX = Math.max(xa, xb),
        minY = Math.min(ya, yb),
        maxY = Math.max(ya, yb);
      let found = false;
      this.spatial.visit((node, x0, y0, x1, y1) => {
        if (found || x0 > maxX || y0 > maxY || x1 < minX || y1 < minY) return true;
        if (!node.length) {
          let leaf = node;
          do {
            const i = leaf.data;
            if (i !== owner) {
              const x = origin[0] + scene.positions[i * 2] * sx,
                y = origin[1] + scene.positions[i * 2 + 1] * sy,
                r = this.radii[i] + 1;
              if (
                x + r > box.x &&
                x - r < box.x + box.width &&
                y + r > box.y &&
                y - r < box.y + box.height
              ) {
                found = true;
                break;
              }
            }
          } while ((leaf = leaf.next));
        }
        return found;
      });
      return found;
    };
    const labelLimit = Math.min(
      this.labelLimit,
      Math.max(2, Math.ceil(this.labelLimit * this.glyphScale)),
    );
    const labels = placeLabels(
      candidates,
      width,
      height,
      labelLimit,
      collides,
      (16 / 13) * this.labelFontSize,
    );
    const visible = labels.map((label) => scene.entityIds[label.index]);
    const visibleKey = visible.join("\0");
    if (this.visibleKey !== visibleKey) {
      this.visibleKey = visibleKey;
      this.onVisible?.(visible);
    }
    for (const label of labels) {
      const selected = this.selectionStyle && scene.entityIds[label.index] === this.selected;
      if (selected) {
        const height = (16 / 13) * this.labelFontSize;
        const badge = this.container.ownerDocument.createElementNS(
          "http://www.w3.org/2000/svg",
          "rect",
        );
        for (const [name, value] of Object.entries({
          x: label.x - 3,
          y: label.y - height * 0.75 - 1,
          width: label.width + 6,
          height: height + 2,
          rx: 2,
          fill: this.selectionStyle.background,
          stroke: this.selectionStyle.accent,
          "stroke-width": 1.5,
          "data-selection-label": scene.ids[label.index],
        }))
          badge.setAttribute(name, value);
        this.svg.appendChild(badge);
      }
      const text = this.container.ownerDocument.createElementNS(
        "http://www.w3.org/2000/svg",
        "text",
      );
      text.setAttribute("x", label.x);
      text.setAttribute("y", label.y);
      text.setAttribute("font-size", this.labelFontSize);
      text.setAttribute("font-family", "sans-serif");
      text.setAttribute("fill", scene.foreground);
      text.setAttribute("stroke", selected ? this.selectionStyle.background : scene.background);
      text.setAttribute("stroke-width", "3");
      text.setAttribute("paint-order", "stroke");
      text.setAttribute("data-entity", scene.entityIds[label.index]);
      text.textContent = label.text;
      this.svg.appendChild(text);
    }
  }

  updateColors(colors) {
    if (!this.scene || colors.length !== this.scene.colors.length)
      throw new Error("Point color count does not match the scene.");
    this.scene.colors = colors;
    const expanded = new Float32Array((this.owners?.length ?? this.scene.ids.length) * 4).fill(1);
    expanded.set(colors);
    this.engine?.setPointColors(expanded);
    this.engine?.render(undefined, 0);
  }

  setVisible(visible) {
    for (const canvas of this.container.querySelectorAll?.("canvas") ?? [])
      canvas.style.visibility = visible ? "visible" : "hidden";
  }

  /** Invalidate pending uploads and picking before changing a document or projection. */
  clear() {
    this.endDrag({ discard: true });
    this.generation++;
    this.scene = null;
    this.selectedIndices = new Set();
    this.selectedEdges = [];
    this.selectionColors = null;
    this.selectionColorsBase = null;
    this.selectionColorsApplied = [];
    this.incidentEdges = null;
    this.owners = null;
    this.uploaded = false;
    this.packet = null;
    this.hovered = null;
    this.spatial = null;
    this.radii = null;
    this.emphasizedLinks = [];
    this.emphasizedWidths = null;
    this.svg?.replaceChildren();
    this.visibleKey = "";
    this.onVisible?.([]);
    this.setVisible(false);
    this.onHover?.("");
  }

  fit() {
    if (this.engine?.fitViewByPointPositions && this.scene)
      this.engine.fitViewByPointPositions(this.scene.positions, 0, 0.12, false);
    else if (this.engine?.fitViewByPointIndices && this.scene)
      this.engine.fitViewByPointIndices(
        this.scene.ids.map((_, i) => i),
        0,
        0.12,
        false,
      );
    else this.engine?.fitView(0, 0.12, false);
  }
  /** Pan in CSS pixels while retaining the current zoom. */
  pan(dx, dy) {
    const { engine, container } = this;
    if (
      !this.uploaded ||
      !engine?.screenToSpacePosition ||
      !engine.setZoomTransformByPointPositions
    )
      return;
    const position = engine.screenToSpacePosition([
      container.clientWidth / 2 - dx,
      container.clientHeight / 2 - dy,
    ]);
    engine.setZoomTransformByPointPositions(
      Float32Array.from(position),
      0,
      engine.getZoomLevel(),
      0,
      false,
    );
    this.scheduleDecorations();
  }

  /** Move a rendered glyph by an on-screen distance without rebuilding its layout. */
  move(entityId, dx, dy) {
    const { engine, scene } = this;
    if (!this.draggable || !this.uploaded || !scene || !engine?.screenToSpacePosition) return;
    const index = this.pointIndex(entityId);
    if (index < 0) return;
    const [x, y] = engine.spaceToScreenPosition(scene.positions.subarray(index * 2, index * 2 + 2));
    const [wx, wy] = engine.screenToSpacePosition([x + dx, y + dy]);
    this.moveNode(index, wx, wy, true);
    this.scheduleDecorations();
  }

  setLabelFontSize(size) {
    if (!Number.isFinite(size) || size <= 0 || this.labelFontSize === size) return;
    this.labelFontSize = size;
    this.widths.clear();
    this.scheduleDecorations();
  }

  zoom(factor) {
    if (this.engine) this.engine.setZoomLevel(this.engine.getZoomLevel() * factor, 0, false);
  }
  pointIndex(id) {
    const visual = this.scene?.ids.indexOf(id) ?? -1;
    return visual >= 0 ? visual : (this.scene?.entityIds.indexOf(id) ?? -1);
  }

  center(entityId) {
    const index = this.pointIndex(entityId);
    if (index >= 0)
      this.engine?.zoomToPointByIndex(
        index,
        0,
        Math.max(1, this.engine.getZoomLevel()),
        false,
        false,
      );
  }
  destroy() {
    this.clear();
    this.destroyed = true;
    this.observer.disconnect();
    this.dragListeners?.abort();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.svg?.remove();
    this.widths.clear();
    this.engine?.destroy();
    this.engine = null;
    this.scene = null;
  }
}
