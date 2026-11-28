const MARKER_SIZE = 32;
const GLYPH_GAP = 2;
const ROTATION_STEPS = 64;
const ROTATION_STEP = (Math.PI * 2) / ROTATION_STEPS;
const TERMINALS = {
  triangle: { tip: 12, rear: -1, halfHeight: 5.5 },
  bar: { tip: 1, halfHeight: 6 },
  diamond: { tip: 12, rear: -1, halfHeight: 4.5 },
  circle: { tip: 10, center: 5, radius: 4 },
};

/** Distance along a screen-space ray to the outline used by Cosmos. */
export function boundaryDistance(shape, radius, dx, dy) {
  const length = Math.hypot(dx, dy);
  if (!length) return radius;
  const x = Math.abs(dx / length),
    y = Math.abs(dy / length);
  if (shape === 1) return (0.8 * radius) / Math.max(x, y);
  if (shape === 2) {
    const yDirection = dy / length;
    return (
      radius /
      Math.max((Math.sqrt(3) * x + yDirection) / (0.9 * Math.sqrt(3) - 0.55), -yDirection / 0.55)
    );
  }
  if (shape === 3) return (0.8 * radius) / (x + y / 1.2);
  if (shape === 5) return (0.8 * radius) / Math.max(y, (Math.sqrt(3) * x + y) / 2);
  return radius;
}

/** The anchor is both the shaft endpoint and the origin of the terminal's image. */
export function terminalPlacement(scene, edge, end, scale, radii, glyphScale = 1) {
  const a = scene.links[edge * 2],
    b = scene.links[edge * 2 + 1];
  const owner = end ? b : a,
    other = end ? a : b;
  const x = scene.positions[owner * 2],
    y = scene.positions[owner * 2 + 1];
  const dx = x - scene.positions[other * 2],
    dy = y - scene.positions[other * 2 + 1];
  const length = Math.hypot(dx, dy);
  const type = (end ? scene.endMarkers : scene.startMarkers)[edge];
  const marker = TERMINALS[type];
  if (!marker) return null;
  const opposite = TERMINALS[(end ? scene.startMarkers : scene.endMarkers)[edge]];
  const outline = (point, vx, vy) =>
    boundaryDistance(scene.shapes[point], radii?.[point] ?? scene.sizes[point] / 2, vx, vy);
  const offset = outline(owner, -dx, dy) + (GLYPH_GAP + marker.tip) * glyphScale;
  const otherOffset =
    outline(other, dx, -dy) + (opposite ? (GLYPH_GAP + opposite.tip) * glyphScale : 0);
  const fits = length * scale >= offset + otherOffset + 2 * glyphScale;
  const fraction = fits ? offset / (scale * length) : 0;
  return {
    x: x - dx * fraction,
    y: y - dy * fraction,
    angle: Math.atan2(-dy, dx),
    type,
    tip: marker.tip,
    fits,
    size: fits && scene.linkColors[edge * 4 + 3] > 0 ? MARKER_SIZE : 0,
    edge,
  };
}

function markerImage(document, marker, color) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = MARKER_SIZE * 2;
  const c = canvas.getContext("2d");
  if (!c) throw new Error("Canvas is unavailable for endpoint glyphs.");
  c.scale(2, 2);
  c.translate(MARKER_SIZE / 2, MARKER_SIZE / 2);
  c.rotate(marker.angle);
  c.lineWidth = 2;
  c.strokeStyle = color;
  c.fillStyle = color;
  const { tip, rear, halfHeight, center, radius } = TERMINALS[marker.type];
  c.beginPath();
  if (marker.type === "triangle") {
    c.moveTo(tip, 0);
    c.lineTo(rear, -halfHeight);
    c.lineTo(rear, halfHeight);
    c.closePath();
    c.fill();
  } else if (marker.type === "bar") {
    c.moveTo(0, -halfHeight);
    c.lineTo(0, halfHeight);
    c.stroke();
  } else if (marker.type === "diamond") {
    c.moveTo(tip, 0);
    c.lineTo((tip + rear) / 2, -halfHeight);
    c.lineTo(rear, 0);
    c.lineTo((tip + rear) / 2, halfHeight);
    c.closePath();
    c.fill();
  } else {
    c.arc(center, 0, radius, 0, Math.PI * 2);
    c.stroke();
  }
  return c.getImageData(0, 0, canvas.width, canvas.height);
}

/** Choose deterministic lanes from visual IDs, independent of node positions and edge order. */
export function curveLanes(scene, parallel) {
  const keys = new Map();
  for (let edge = 0; edge < scene.linkIds.length; edge++) {
    const a = scene.ids[scene.links[edge * 2]],
      b = scene.ids[scene.links[edge * 2 + 1]];
    const key = JSON.stringify(a < b ? [a, b] : [b, a]);
    if (!keys.has(key)) keys.set(key, []);
    keys.get(key).push(edge);
  }
  const lanes = new Float32Array(scene.linkIds.length);
  for (const group of keys.values()) {
    if (group.length > 1)
      group.sort((a, b) => {
        const first = scene.linkVisualIds?.[a] ?? scene.linkIds[a];
        const second = scene.linkVisualIds?.[b] ?? scene.linkIds[b];
        return first < second ? -1 : first === second ? 0 : 1;
      });
    group.forEach((edge, index) => {
      if (parallel) parallel[edge] = Number(group.length > 1);
      const a = scene.ids[scene.links[edge * 2]],
        b = scene.ids[scene.links[edge * 2 + 1]];
      const lane = group.length === 1 ? 1 : 2 * index - group.length + 1;
      lanes[edge] = a === b ? index + 1 : (lane || 0.25) * (a < b ? 1 : -1);
    });
  }
  return lanes;
}

/** Continue through simple chains and through the degree-two interior of feedback cycles. */
export function curveGuide(scene) {
  const count = scene.ids.length;
  const neighbors = Array.from({ length: count }, () => new Set());
  for (let i = 0; i < scene.links.length; i += 2) {
    const a = scene.links[i],
      b = scene.links[i + 1];
    if (a !== b) {
      neighbors[a].add(b);
      neighbors[b].add(a);
    }
  }
  // Peel terminal branches. A cyclic route remains predictable through a node with a side branch.
  const degrees = Uint32Array.from(neighbors, (items) => items.size);
  const queue = [];
  degrees.forEach((degree, i) => {
    if (degree === 1) queue.push(i);
  });
  for (let i = 0; i < queue.length; i++) {
    const point = queue[i];
    if (degrees[point] !== 1) continue;
    degrees[point] = 0;
    for (const neighbor of neighbors[point]) {
      if (degrees[neighbor] && --degrees[neighbor] === 1) queue.push(neighbor);
    }
  }
  const continuations = neighbors.map((items, point) => {
    if (degrees[point] === 2) return [...items].filter((neighbor) => degrees[neighbor]);
    return items.size === 2 ? [...items] : null;
  });

  const component = new Int32Array(count).fill(-1);
  const centers = [];
  for (let root = 0; root < count; root++) {
    if (component[root] >= 0) continue;
    const members = [root],
      id = centers.length;
    component[root] = id;
    let x = 0,
      y = 0;
    for (let i = 0; i < members.length; i++) {
      const point = members[i];
      x += scene.positions[point * 2];
      y += scene.positions[point * 2 + 1];
      for (const neighbor of neighbors[point]) {
        if (component[neighbor] >= 0) continue;
        component[neighbor] = id;
        members.push(neighbor);
      }
    }
    centers.push([x / members.length, y / members.length]);
  }
  const outward = Int8Array.from(scene.linkIds, (_, edge) => {
    const a = scene.links[edge * 2],
      b = scene.links[edge * 2 + 1];
    const x = scene.positions[a * 2],
      y = scene.positions[a * 2 + 1];
    const tx = scene.positions[b * 2],
      ty = scene.positions[b * 2 + 1];
    const [cx, cy] = centers[component[a]];
    return Math.sign((cy - y) * (x - tx) + (cx - x) * (ty - y));
  });
  return { continuations, outward };
}

function continuation(guide, point, other) {
  const pair = guide?.continuations[point];
  if (pair?.[0] === other) return pair[1];
  if (pair?.[1] === other) return pair[0];
  return undefined;
}

/** In addition to its endpoints, a route may use the position across a shared junction. */
export function edgeDependencies(scene, packet, edge) {
  const a = scene.links[edge * 2],
    b = scene.links[edge * 2 + 1];
  if (a === b) return [a];
  const result = [a, b];
  for (const point of [continuation(packet.guide, a, b), continuation(packet.guide, b, a)])
    if (point !== undefined && !result.includes(point)) result.push(point);
  return result;
}

function unit(x, y) {
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
}

function guidedTangent(scene, point, other, guide, x, y, towardX, towardY, reach) {
  const adjacent = continuation(guide, point, other);
  if (adjacent === undefined) return null;
  const [nextX, nextY] = unit(towardX, towardY);
  const [prevX, prevY] = unit(
    scene.positions[adjacent * 2] - x,
    scene.positions[adjacent * 2 + 1] - y,
  );
  const [tx, ty] = unit(nextX - prevX, nextY - prevY);
  return tx || ty ? [tx * reach, ty * reach] : null;
}

/** Cubic control points use world space. Clipping along each tangent keeps the shaft behind its marker. */
export function curveGeometry(
  scene,
  edge,
  lane,
  scale,
  radii,
  glyphScale = 1,
  guide,
  parallel = false,
) {
  const a = scene.links[edge * 2],
    b = scene.links[edge * 2 + 1];
  const x = scene.positions[a * 2],
    y = scene.positions[a * 2 + 1];
  const tx = scene.positions[b * 2],
    ty = scene.positions[b * 2 + 1];
  const dx = tx - x,
    dy = ty - y,
    length = Math.hypot(dx, dy);
  const loop = a === b;
  const bend = Math.min(180, Math.max(14, length * 0.18));
  const sign = parallel ? Math.sign(lane) : guide?.outward[edge] || Math.sign(lane);
  const spread = parallel ? Math.sqrt(Math.abs(lane)) : 1;
  const height = bend * sign * spread;
  const nx = length ? -dy / length : 0,
    ny = length ? dx / length : 1;
  const loopAngle = loop ? (lane - 1) * 0.28 : 0;
  const rotate = (u, v) => [
    u * Math.cos(loopAngle) - v * Math.sin(loopAngle),
    u * Math.sin(loopAngle) + v * Math.cos(loopAngle),
  ];
  const reach = Math.max(14, length * 0.39);
  const startTangent = guidedTangent(scene, a, b, guide, x, y, dx, dy, reach);
  const endTangent = guidedTangent(scene, b, a, guide, tx, ty, -dx, -dy, reach);
  const outgoing = loop
    ? rotate(0.68, 0.73)
    : (startTangent ?? [dx / 3 + nx * height, dy / 3 + ny * height]);
  const inward = loop
    ? rotate(-0.68, 0.73)
    : (endTangent ?? [-dx / 3 + nx * height, -dy / 3 + ny * height]);
  // Parallel links share a curve family. Leave the primary tangents intact on singleton links.
  if (parallel && startTangent) {
    outgoing[0] += nx * height * 0.58;
    outgoing[1] += ny * height * 0.58;
  }
  if (parallel && endTangent) {
    inward[0] += nx * height * 0.58;
    inward[1] += ny * height * 0.58;
  }
  const directions = [unit(...outgoing), unit(...inward)];
  const types = [scene.startMarkers[edge], scene.endMarkers[edge]];
  const markers = types.map((type) => TERMINALS[type]);
  const offsets = directions.map(([ux, uy], i) => {
    const point = i ? b : a;
    return (
      (boundaryDistance(scene.shapes[point], radii?.[point] ?? scene.sizes[point] / 2, ux, -uy) +
        (markers[i] ? (GLYPH_GAP + markers[i].tip) * glyphScale : 0)) /
      scale
    );
  });
  const fits = loop || length >= offsets[0] + offsets[1] + (2 * glyphScale) / scale;
  const poses = directions.map(([ux, uy], i) => ({
    x: (i ? tx : x) + ux * (fits ? offsets[i] : 0),
    y: (i ? ty : y) + uy * (fits ? offsets[i] : 0),
    angle: Math.atan2(uy, -ux),
    fits,
    size: markers[i] && fits && scene.linkColors[edge * 4 + 3] > 0 ? MARKER_SIZE : 0,
    type: types[i],
    edge,
    end: !!i,
  }));
  const loopReach = loop
    ? Math.max(58, offsets[0], offsets[1]) * (1.3 + 0.35 * Math.sqrt(lane))
    : 1;
  return {
    poses,
    controls: [
      [poses[0].x + outgoing[0] * loopReach, poses[0].y + outgoing[1] * loopReach],
      [poses[1].x + inward[0] * loopReach, poses[1].y + inward[1] * loopReach],
    ],
  };
}

/** Sample interiors only. Each edge retains one domain identity for all of its GPU links. */
function curvePoints(geometry, count) {
  const [{ x, y }, { x: tx, y: ty }] = geometry.poses;
  const [[cx, cy], [dx, dy]] = geometry.controls;
  const points = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1),
      s = 1 - t;
    points.push([
      s ** 3 * x + 3 * s * s * t * cx + 3 * s * t * t * dx + t ** 3 * tx,
      s ** 3 * y + 3 * s * s * t * cy + 3 * s * t * t * dy + t ** 3 * ty,
    ]);
  }
  return points;
}

/** Build one sparse update for either the whole renderer or the edges incident to a moved glyph. */
export function updateEdgeGeometry(scene, packet, edges, scale, radii, glyphScale) {
  const indices = [],
    positions = [];
  let sizesChanged = false,
    anglesChanged = false;
  const put = (point, x, y) => {
    indices.push(point);
    positions.push(x, y);
    packet.positions.set([x, y], point * 2);
  };
  for (const edge of edges) {
    const route = packet.routes[edge];
    const geometry = route
      ? curveGeometry(
          scene,
          edge,
          route.lane,
          scale,
          radii,
          glyphScale,
          packet.guide,
          route.parallel,
        )
      : null;
    if (geometry)
      curvePoints(geometry, route.points.length).forEach(([x, y], i) => put(route.points[i], x, y));
    for (const marker of packet.edgeTerminals[edge] ?? []) {
      const terminal = packet.terminals[marker];
      const pose =
        geometry?.poses[Number(terminal.end)] ??
        terminalPlacement(scene, edge, terminal.end, scale, radii, glyphScale);
      const point = scene.ids.length + marker;
      terminal.fits = pose.fits;
      if (!geometry) put(point, pose.x, pose.y);
      if (packet.imageSizes[point] !== pose.size) {
        packet.imageSizes[point] = pose.size;
        sizesChanged = true;
      }
      const image = rotateTerminal(terminal, pose.angle);
      if (image >= 0 && packet.imageIndices[point] !== image) {
        packet.imageIndices[point] = image;
        anglesChanged = true;
      }
    }
  }
  return { indices, positions, sizesChanged, anglesChanged };
}

/** Expand colors, widths, or dash styles from source edges to their rendered segments. */
export function renderLinkValues(packet, values, stride = 1) {
  if (!packet.linkOwners) return values;
  const result = new Float32Array(packet.linkOwners.length * stride);
  packet.linkOwners.forEach((edge, i) => {
    for (let j = 0; j < stride; j++) result[i * stride + j] = values[edge * stride + j];
  });
  return result;
}

export function renderLinkIndices(packet, edges) {
  if (!packet.linkOwners) return edges;
  return edges.flatMap((edge) => packet.segmentIndices[edge]);
}

/** Expand the renderer without adding graph entities to layouts, tables or export. */
export function scenePacket(scene, document, curved = false) {
  const terminals = [];
  const count = scene.ids.length;
  const edgeCount = scene.linkIds.length;
  const parallels = curved ? new Uint8Array(edgeCount) : null;
  const lanes = curved ? curveLanes(scene, parallels) : null;
  const guide = curved ? curveGuide(scene) : null;
  const routes = [];
  const edgeTerminals = [];
  const decoratedEdges = [];
  for (let edge = 0; edge < edgeCount; edge++) {
    const parallel = !!parallels?.[edge];
    const geometry = lanes
      ? curveGeometry(scene, edge, lanes[edge], 1, undefined, 1, guide, parallel)
      : null;
    const markers = [];
    for (const end of [false, true]) {
      const pose = geometry?.poses[Number(end)] ?? terminalPlacement(scene, edge, end, 1);
      if (pose && TERMINALS[pose.type]) {
        markers[Number(end)] = terminals.length;
        terminals.push({ ...pose, end });
      }
    }
    edgeTerminals[edge] = markers.filter((marker) => marker !== undefined);
    if (geometry || markers.length) decoratedEdges.push(edge);
    if (geometry) routes[edge] = { lane: lanes[edge], parallel, geometry, markers };
  }
  let total = count + terminals.length;
  const segmentIndices = [];
  const linkOwners = curved ? [] : null;
  const links = curved ? [] : new Float32Array(scene.links);
  routes.forEach((route, edge) => {
    const loops = scene.links[edge * 2] === scene.links[edge * 2 + 1];
    // Bound auxiliary geometry in large projections. Tight loops still need enough samples.
    const samples = loops
      ? 12
      : edgeCount > 18_000
        ? 4
        : edgeCount > 4_000
          ? 5
          : edgeCount > 1200
            ? 8
            : 12;
    route.points = Array.from({ length: samples }, (_, i) => {
      const endpoint =
        i === 0 ? route.markers[0] : i === samples - 1 ? route.markers[1] : undefined;
      return endpoint === undefined ? total++ : count + endpoint;
    });
    segmentIndices[edge] = [];
    for (let i = 1; i < route.points.length; i++) {
      segmentIndices[edge].push(linkOwners.length);
      linkOwners.push(edge);
      links.push(route.points[i - 1], route.points[i]);
    }
  });
  const expand = (values, stride) => {
    const array = new Float32Array(total * stride);
    array.set(values);
    return array;
  };
  const packet = {
    positions: expand(scene.positions, 2),
    shapes: expand(scene.shapes, 1),
    sizes: expand(scene.sizes, 1),
    colors: expand(scene.colors, 4),
    strokeColors: expand(scene.strokeColors, 4),
    strokeWidths: expand(scene.strokeWidths, 1),
    imageIndices: new Float32Array(total).fill(-1),
    imageSizes: new Float32Array(total),
    images: [],
    terminals,
    edgeTerminals,
    decoratedEdges,
    routes,
    guide,
    links: Float32Array.from(links),
    linkOwners,
    segmentIndices,
    owners: Array.from({ length: total }, (_, i) =>
      i < count ? i : terminals[i - count] ? -1 - terminals[i - count].edge : null,
    ),
  };
  packet.shapes.fill(8, count);
  terminals.forEach((terminal, i) => {
    const p = count + i;
    packet.positions.set([terminal.x, terminal.y], p * 2);
    if (!curved) packet.links[terminal.edge * 2 + Number(terminal.end)] = p;
    packet.imageSizes[p] = terminal.size;
  });
  routes.forEach((route) => {
    curvePoints(route.geometry, route.points.length).forEach((position, i) =>
      packet.positions.set(position, route.points[i] * 2),
    );
    delete route.geometry;
    delete route.markers;
  });
  refreshPalette(scene, packet, document);
  return packet;
}

function rotationStep(angle) {
  return ((Math.round(angle / ROTATION_STEP) % ROTATION_STEPS) + ROTATION_STEPS) % ROTATION_STEPS;
}

function rotationImage(packet, rotation, step, document) {
  if (rotation.indices[step] < 0) {
    rotation.indices[step] = packet.images.length;
    packet.images.push(
      markerImage(document, { type: rotation.type, angle: step * ROTATION_STEP }, rotation.color),
    );
  }
  return rotation.indices[step];
}

/** Prepare only incident styles once, so dragging never rebuilds the atlas per frame. */
export function prepareTerminalRotation(packet, terminal, document) {
  const rotation = terminal.rotation;
  if (rotation.prepared) return false;
  const before = packet.images.length;
  for (let step = 0; step < ROTATION_STEPS; step++) rotationImage(packet, rotation, step, document);
  rotation.prepared = true;
  return packet.images.length !== before;
}

/** The direction changes with both endpoints; its image uses the prepared angular bucket. */
export function rotateTerminal(terminal, angle) {
  terminal.angle = angle;
  return terminal.rotation.indices[rotationStep(angle)];
}

function rgba(values, index) {
  const offset = index * 4;
  const rgb = Array.from(values.subarray(offset, offset + 3), (c) => Math.round(c * 255));
  return `rgba(${rgb.join(",")},${values[offset + 3]})`;
}

function dashedGlyphImage(document, shape, width, color) {
  const canvas = document.createElement("canvas");
  const size = 64;
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable for clone outlines.");
  context.translate(size / 2, size / 2);
  context.lineWidth = width * size;
  context.strokeStyle = color;
  context.setLineDash([size * 0.12, size * 0.08]);
  context.beginPath();
  for (let i = 0; i < 72; i++) {
    const angle = (i * Math.PI) / 36;
    const x = Math.cos(angle),
      y = Math.sin(angle);
    const radius = boundaryDistance(shape, size / 2, x, y) - context.lineWidth / 2;
    if (i === 0) context.moveTo(x * radius, y * radius);
    else context.lineTo(x * radius, y * radius);
  }
  context.closePath();
  context.stroke();
  return context.getImageData(0, 0, size, size);
}

/** Reuse geometry and terminal ownership when only the palette changes. */
export function refreshPalette(scene, packet, document) {
  packet.colors.set(scene.colors);
  packet.strokeColors.set(scene.strokeColors);
  packet.images = [];
  const rotations = new Map();
  const cloneImages = new Map();
  scene.dashedStrokes?.forEach((dashed, i) => {
    if (!dashed) return;
    const shape = scene.shapes[i];
    const width = Math.min(0.08, scene.strokeWidths[i] / Math.max(1, scene.sizes[i]));
    const color = rgba(scene.strokeColors, i);
    const key = `${shape}:${width}:${color}`;
    if (!cloneImages.has(key)) {
      cloneImages.set(key, packet.images.length);
      packet.images.push(dashedGlyphImage(document, shape, width, color));
    }
    packet.strokeWidths[i] = 0;
    packet.imageSizes[i] = scene.sizes[i];
    packet.imageIndices[i] = cloneImages.get(key);
  });
  packet.terminals.forEach((terminal, i) => {
    const color = rgba(scene.linkColors, terminal.edge);
    const key = `${terminal.type}:${color}`;
    if (!rotations.has(key))
      rotations.set(key, {
        type: terminal.type,
        color,
        indices: new Int32Array(ROTATION_STEPS).fill(-1),
        prepared: false,
      });
    terminal.rotation = rotations.get(key);
    const p = scene.ids.length + i;
    packet.colors.set([1, 1, 1, 1], p * 4);
    packet.imageSizes[p] =
      terminal.fits && scene.linkColors[terminal.edge * 4 + 3] > 0 ? MARKER_SIZE : 0;
    packet.imageIndices[p] = rotationImage(
      packet,
      terminal.rotation,
      rotationStep(terminal.angle),
      document,
    );
  });
}

/** Place high-priority labels first. A spatial grid bounds collision checks. */
export function placeLabels(candidates, width, height, limit = 160, collides, lineHeight = 16) {
  const cells = new Map(),
    result = [],
    cellSize = 48;
  const keys = (box) => {
    const keys = [];
    for (let x = Math.floor(box.x / cellSize); x <= Math.floor((box.x + box.width) / cellSize); x++)
      for (
        let y = Math.floor(box.y / cellSize);
        y <= Math.floor((box.y + box.height) / cellSize);
        y++
      )
        keys.push(`${x}:${y}`);
    return keys;
  };
  const intersects = (a, b) =>
    a.x < b.x + b.width + 3 &&
    a.x + a.width + 3 > b.x &&
    a.y < b.y + b.height + 3 &&
    a.y + a.height + 3 > b.y;
  const add = (box) => {
    for (const key of keys(box)) {
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key).push(box);
    }
  };
  // Glyphs also reserve space, so text cannot conceal another object.
  for (const c of candidates)
    add({
      x: c.x - c.radius,
      y: c.y - c.radius,
      width: c.radius * 2,
      height: c.radius * 2,
      owner: c.index,
    });
  for (const c of [...candidates].sort((a, b) => b.priority - a.priority || a.index - b.index)) {
    const locations = [
      [c.x + c.radius + 5, c.y - lineHeight / 2],
      [c.x - c.radius - c.width - 5, c.y - lineHeight / 2],
      [c.x - c.width / 2, c.y + c.radius + 5],
      [c.x - c.width / 2, c.y - c.radius - lineHeight - 3],
    ];
    for (const [x, y] of locations) {
      const box = { x, y, width: c.width, height: lineHeight, owner: c.index };
      if (x < 3 || y < 3 || x + c.width > width - 3 || y + lineHeight > height - 3) continue;
      if (
        keys(box).some((key) =>
          (cells.get(key) ?? []).some((other) => other.owner !== c.index && intersects(box, other)),
        )
      )
        continue;
      if (collides?.(box, c.index)) continue;
      result.push({ ...c, x, y: y + (3 * lineHeight) / 4 });
      add(box);
      break;
    }
    if (result.length >= limit) break;
  }
  return result;
}

/** Keep viewport label work bounded, including selected objects beyond the initial label set. */
export function visibleCandidates(
  scene,
  transform,
  width,
  height,
  selected,
  hovered,
  limit = 2000,
  radii,
  filter = null,
) {
  const heap = [],
    worse = (a, b) => a.priority < b.priority || (a.priority === b.priority && a.index > b.index);
  const down = () => {
    let i = 0;
    for (;;) {
      let child = i * 2 + 1;
      if (child >= heap.length) break;
      if (child + 1 < heap.length && worse(heap[child + 1], heap[child])) child++;
      if (!worse(heap[child], heap[i])) break;
      [heap[i], heap[child]] = [heap[child], heap[i]];
      i = child;
    }
  };
  for (let i = 0; i < scene.ids.length; i++) {
    const id = scene.entityIds[i];
    if (filter !== null && id !== selected && id !== hovered && !filter.has(id)) continue;
    const x = transform.x + scene.positions[i * 2] * transform.sx,
      y = transform.y + scene.positions[i * 2 + 1] * transform.sy;
    if (x < 0 || y < 0 || x > width || y > height) continue;
    const priority = id === selected ? 1e7 : id === hovered ? 1e6 : scene.labelPriorities[i];
    if (
      heap.length >= limit &&
      (priority < heap[0].priority || (priority === heap[0].priority && i > heap[0].index))
    )
      continue;
    const item = {
      index: i,
      x,
      y,
      radius: radii?.[i] ?? scene.sizes[i] / 2,
      priority,
    };
    if (heap.length < limit) {
      heap.push(item);
      let k = heap.length - 1;
      while (k) {
        const parent = (k - 1) >> 1;
        if (!worse(heap[k], heap[parent])) break;
        [heap[k], heap[parent]] = [heap[parent], heap[k]];
        k = parent;
      }
    } else if (worse(heap[0], item)) {
      heap[0] = item;
      down();
    }
  }
  return heap;
}
