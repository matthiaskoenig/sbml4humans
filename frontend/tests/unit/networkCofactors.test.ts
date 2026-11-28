import { expect, it } from "vitest";

import { ReportIndex } from "@/report/index";
import { buildNetwork, networkScene } from "@/report/network";
import {
  cofactorDegrees,
  currencyPreset,
  isCurrency,
  splitCofactors,
} from "@/report/network-cofactors";
import { loadReport } from "./fixtures";

const index = new ReportIndex(loadReport("repressilator"));
const base = buildNetwork(index, index.mainModel!, "base", "light");
const px = base.nodes.find((node) => node.element?.id === "PX")!;

it("splits an occurrence per edge while keeping authored identity and untouched topology", () => {
  const neighbors = new Set([px.id, base.edges.find((edge) => edge.source === px.id)!.target]);
  const positions = new Map([[px.id, [900, 300] as const]]);
  const split = splitCofactors(base, neighbors, positions);
  const copies = split.nodes.filter((node) => node.entityId === px.id);
  expect(copies).toHaveLength(cofactorDegrees(base).get(px.id)!);
  for (const copy of copies) {
    expect(copy.pk).toBe(px.pk);
    expect(copy.element).toBe(px.element);
    expect(copy.dashedStroke).toBe(true);
    expect(
      split.edges.filter((edge) => edge.source === copy.id || edge.target === copy.id),
    ).toHaveLength(1);
  }
  expect(split.edges.map((edge) => edge.id)).toEqual(base.edges.map((edge) => edge.id));
  expect(new Set(split.nodes.map((node) => node.id)).size).toBe(split.nodes.length);
  expect(split.nodes.some((node) => node.id === px.id)).toBe(false);
  expect(splitCofactors(base, new Set(), positions)).toBe(base);
  expect(base.nodes.find((node) => node.id === px.id)).toBe(px);
  expect(networkScene(split, "light").entityIds.filter((id) => id === px.id)).toHaveLength(
    copies.length,
  );
});

it("matches exact SBML IDs and equivalent ChEBI identity URIs", () => {
  const annotated = {
    ...px,
    element: {
      ...px.element!,
      cvterms: [{ qualifier: "BQB_IS", resources: ["urn:miriam:chebi:CHEBI%3A15422"] }],
    },
  };
  expect(isCurrency(annotated, currencyPreset("https://identifiers.org/CHEBI:15422"))).toBe(true);
  expect(isCurrency(annotated, currencyPreset("# note\nid:PX"))).toBe(true);
  expect(isCurrency(annotated, currencyPreset("id:px\nCHEBI:15377"))).toBe(false);
  expect(isCurrency({ ...annotated, sbmlType: "Reaction" }, currencyPreset("id:PX"))).toBe(false);
});
