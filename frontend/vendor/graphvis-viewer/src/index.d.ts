export type Color = readonly [number, number, number, number];
export type Marker = "none" | "triangle" | "bar" | "circle" | "diamond";
export interface VisualNode {
  id: string;
  entityId?: string;
  label?: string;
  labelPriority?: number;
  x: number;
  y: number;
  size?: number;
  shape?: number;
  color?: Color;
  strokeColor?: Color;
  strokeWidth?: number;
  dashedStroke?: boolean;
}
export interface VisualEdge {
  id: string;
  entityId?: string;
  source: string;
  target: string;
  color?: Color;
  width?: number;
  style?: number;
  arrow?: boolean;
  label?: string;
  startMarker?: Marker;
  endMarker?: Marker;
}
export interface Scene {
  key: string;
  background: string;
  foreground: string;
  ids: string[];
  entityIds: string[];
  labels: string[];
  labelPriorities: Float32Array;
  positions: Float32Array;
  sizes: Float32Array;
  shapes: Float32Array;
  colors: Float32Array;
  strokeColors: Float32Array;
  strokeWidths: Float32Array;
  dashedStrokes?: boolean[];
  links: Float32Array;
  linkIds: string[];
  linkVisualIds?: string[];
  linkColors: Float32Array;
  linkWidths: Float32Array;
  linkStyles: Float32Array;
  linkArrows: boolean[];
  startMarkers: Marker[];
  endMarkers: Marker[];
  linkLabels: string[];
}
export interface SelectionStyle {
  /** Six-digit hexadecimal accent shared by node rings, labels and selected edges. */
  accent: string;
  background: string;
}
export interface ViewerOptions {
  selectionStyle?: SelectionStyle | null;
  /** Allow moving a glyph while preserving the camera and mutating its scene coordinates. */
  draggable?: boolean;
  curvedEdges?: boolean;
  /** World units per styled glyph pixel. Points and markers shrink with zoom and cap at styled sizes. */
  glyphWorldScale?: number;
  labelFontSize?: number;
  /** Set to false to retain all graph colors and emphasize selected links by width. */
  fadeUnselected?: boolean;
  loadGraph?: () => Promise<unknown>;
  onSelect?: (entityId: string | null, visual?: { nodeId?: string; edgeId?: string }) => void;
  onHover?: (label: string, entityId?: string | null) => void;
  onStatus?: (status: "loading" | "ready" | "failed", error?: unknown) => void;
  onVisible?: (entityIds: string[]) => void;
}
export function packScene(
  nodes: readonly VisualNode[],
  edges: readonly VisualEdge[],
  options?: { key?: string; background?: string; foreground?: string },
): Scene;
export function layoutGraph(count: number, links: Float32Array, spacing?: number): Float32Array;
export class CosmosViewer {
  constructor(container: HTMLElement, options?: ViewerOptions);
  setScene(scene: Scene, options?: { labels?: boolean; fit?: boolean }): Promise<void>;
  clear(): void;
  select(entityId: string | null): void;
  setSelectionStyle(style: SelectionStyle | null): void;
  selectLink(visualId: string | null): void;
  updateStyles(
    styles: Partial<Pick<Scene, "colors" | "sizes" | "linkColors" | "linkWidths">>,
  ): void;
  /** Dim entities outside the result set. An empty set dims all unselected entities. */
  setFilter(ids: ReadonlySet<string> | null): void;
  updateColors(colors: Float32Array): void;
  updatePalette(
    palette: Pick<Scene, "colors" | "strokeColors" | "linkColors" | "background" | "foreground">,
  ): void;
  updateLabels(labels: string[], visible?: boolean): void;
  setLabelFontSize(size: number): void;
  fit(): void;
  pan(dx: number, dy: number): void;
  move(entityId: string, dx: number, dy: number): void;
  zoom(factor: number): void;
  center(entityId: string): void;
  destroy(): void;
}
