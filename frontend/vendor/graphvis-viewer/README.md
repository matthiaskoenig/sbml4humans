# Graphvis viewer

A domain-neutral Cosmos viewer for fixed-coordinate graphs and point clouds. SBML parsing, expression matrices, metadata, and inspectors belong to the host application. The renderer consumes packed scene buffers and reports controlled entity selection.

`packScene(nodes, edges)` preserves visual instance IDs independently of entity IDs. An entity can have several graphical instances. Coordinates stay fixed, and edges are optional. Selection, color and metadata text updates do not upload topology or restart layout. Set `fadeUnselected: false` to keep the colors of unselected objects while outlining selected points and widening their incident links or a selected link.

With `draggable: true`, drag a node to move it in the current scene and drag the background to pan. Pressing a node selects it immediately, before any position changes. Escape or a cancelled pointer gesture restores the original coordinates. Node moves update scene positions without a new layout, including during resize or selection changes.

Endpoint triangles, inhibition bars, modifier circles and activation diamonds use shared native GPU atlas sprites. Their tips follow the visible glyph boundary while zooming and rotate with either endpoint throughout a node drag. The viewer prepares the incident marker styles once and switches cached angular sprites during movement, avoiding repeated atlas generation or topology uploads. Render-only points resolve to their owning edge, and domain glyphs take precedence over transparent sprite padding when picking.

Labels use a bounded SVG layer sharing the Cosmos camera. A spatial index checks labels against all domain glyphs, and a grid prevents label overlap. Selected and hovered objects have priority. Text measurement and label placement are limited to 2,000 candidates and 160 labels per frame; the measurement cache is bounded. Label placement uses supplied fixed coordinates and performs no GPU position readback.

The optional `@graphvis/viewer/layout` module computes static force layouts in a host worker. It accepts numeric size, distance, strength and group hints without SBML semantics. It packs disconnected components, handles collisions, coalesces duplicate layout springs, and bounds force iterations by graph size. Supplied scientific coordinates bypass computed layout.

The Cosmos dependency is bundled by the host. The viewer does not download executable modules from a CDN. `loadGraph` can supply another compatible Cosmos constructor for tests or a host-managed loader. The host must provide a container with nonzero dimensions and call `destroy()` on unmount.

Enable `curvedEdges` for deterministic parallel lanes and self-loops. The viewer draws each path with a bounded number of GPU link segments, uses the endpoint tangent for each marker, and resolves segment clicks to the visual edge and its source identity. `selectLink()` emphasizes an exact edge, and `updateStyles()` changes color and size encodings while retaining camera and coordinates. `dashedStroke` gives a repeated glyph a dashed outline. Authored SBML Layout/Render paths require additional scene support. The host retains full metadata and controls selection; the viewer does not resolve identifiers itself.

Hosts can pass `selectionStyle: { accent, background }` and update it with `setSelectionStyle()`. The accent uses six-digit hexadecimal color and is shared by node halos, label badges and explicit edge selections. Related edges keep their mapped colors; clearing selection restores exact edge colors. Selection adds no topology or position uploads, and SVG halos remain bounded to 200 visible instances.
