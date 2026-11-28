import { describe, expect, it } from "vitest";

import { ReportIndex } from "@/report/index";
import { buildNetwork, networkScene } from "@/report/network";
import { graphData } from "@/report/network-data";
import { categoryColor, gradientColor, mappedNetworkStyle } from "@/report/network-mappings";
import { emptyNetworkMappings } from "@/report/network-workspace";

import { loadReport } from "./fixtures";

function graph() {
  const index = new ReportIndex(loadReport("repressilator"));
  const projection = buildNetwork(index, index.mainModel!, "base", "dark");
  return { projection, scene: networkScene(projection, "dark") };
}

describe("network visual mappings", () => {
  it("maps actual numeric table values while retaining missing values and source geometry", () => {
    const { projection, scene } = graph();
    const data = graphData(projection);
    const original = scene.sizes.slice();
    const settings = emptyNetworkMappings();
    settings.nodeSize = { column: "initialAmount", min: 12, max: 42 };
    const result = mappedNetworkStyle(projection, scene, settings);
    expect(result.styles.sizes).not.toBe(scene.sizes);
    expect(scene.sizes).toEqual(original);
    const numbers = data.nodes
      .map((row) => row.values.initialAmount)
      .filter((value): value is number => typeof value === "number");
    const min = Math.min(...numbers),
      max = Math.max(...numbers);
    expect(max).toBeGreaterThan(min);
    data.nodes.forEach((row, i) => {
      const value = row.values.initialAmount;
      if (typeof value !== "number") expect(result.styles.sizes[i]).toBe(original[i]);
      else expect(result.styles.sizes[i]).toBeCloseTo(12 + (30 * (value - min)) / (max - min));
    });
    expect(result.legends[0]!.domain).toEqual([min, max]);
    expect(result.legends[0]!.missing).toBe(data.nodes.length - numbers.length);
    expect(result.styles.colors).toBe(scene.colors);
  });

  it("uses a finite midpoint for a constant edge field and restores the exact original style", () => {
    const { projection, scene } = graph();
    const settings = emptyNetworkMappings();
    settings.edgeWidth = { column: "stoichiometry", min: 1, max: 5 };
    const result = mappedNetworkStyle(projection, scene, settings);
    const rows = graphData(projection).edges;
    rows.forEach((row, i) => {
      expect(result.styles.linkWidths[i]).toBe(
        row.values.stoichiometry === 1 ? 3 : scene.linkWidths[i],
      );
    });
    expect(result.legends[0]!.domain).toEqual([1, 1]);
    const reset = mappedNetworkStyle(projection, scene, emptyNetworkMappings());
    expect(reset.styles.linkWidths).toBe(scene.linkWidths);
    expect(reset.legends).toEqual([]);
  });

  it("keeps category colors stable across scopes and exposes an exact categorical legend", () => {
    const { projection, scene } = graph();
    const settings = emptyNetworkMappings();
    settings.nodeColor = { column: "type", mode: "categorical", palette: "viridis" };
    const first = mappedNetworkStyle(projection, scene, settings);
    const subset = {
      ...projection,
      nodes: projection.nodes.filter((node) => node.sbmlType === "Species"),
      edges: [],
    };
    const second = mappedNetworkStyle(subset, networkScene(subset, "dark"), settings);
    const originalIndex = projection.nodes.findIndex((node) => node.id === subset.nodes[0]!.id);
    expect(first.styles.colors.slice(originalIndex * 4, originalIndex * 4 + 4)).toEqual(
      second.styles.colors.slice(0, 4),
    );
    expect(first.legends[0]!.items).toContainEqual({
      label: "Species",
      color: categoryColor("Species"),
    });
    expect(categoryColor("Species")).not.toBe(categoryColor("Reaction"));
  });

  it("leaves unavailable mappings explicit and preserves alpha and every nonmapped channel", () => {
    const { projection, scene } = graph();
    const settings = emptyNetworkMappings();
    settings.nodeSize = { column: "not-in-this-model", min: 12, max: 42 };
    const result = mappedNetworkStyle(projection, scene, settings);
    expect(result.legends[0]!.unavailable).toBe(true);
    expect(result.styles.sizes).toBe(scene.sizes);
    settings.nodeColor = { column: "initialAmount", mode: "continuous", palette: "diverging" };
    const numeric = mappedNetworkStyle(projection, scene, settings);
    const legend = numeric.legends.find((item) => item.channel === "nodeColor")!;
    expect(legend.domain![0]).toBe(-legend.domain![1]);
    expect(gradientColor(0.5, "diverging")[3]).toBe(1);
    expect(numeric.styles.linkColors).toBe(scene.linkColors);
    expect(numeric.styles.linkWidths).toBe(scene.linkWidths);
  });
});
