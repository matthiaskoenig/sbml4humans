import { DOMParser, XMLSerializer, type Document, type Element } from "@xmldom/xmldom";
import { MAX_SIMULATION_SOURCE_BYTES, type LocalValue } from "./protocol";
import type { SimulationScope } from "./types";

const COMP_NS = "http://www.sbml.org/sbml/level3/version1/comp/version1";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";

interface SourceBundle {
  location: string;
  modelId: string | null;
  documents: { location: string; xml: string }[];
}

export interface AuthoredModel {
  root: Element;
  model: Element;
  levelOne: boolean;
}

function elements(parent: Element, namespace: string | null, localName: string): Element[] {
  const found: Element[] = [];
  for (let child = parent.firstChild; child; child = child.nextSibling) {
    if (child.nodeType !== 1) continue;
    const element = child as Element;
    if (element.namespaceURI === namespace && element.localName === localName) found.push(element);
  }
  return found;
}

function oneElement(found: Element[]): Element | undefined {
  return found.length === 1 ? found[0] : undefined;
}

export function authoredId(element: Element, levelOne: boolean): string | null {
  return element.getAttribute(levelOne ? "name" : "id");
}

function parse(xml: string): Document {
  const doc = new DOMParser({
    onError(level) {
      if (level !== "warning") throw new Error("The selected SBML document is not valid XML.");
    },
  }).parseFromString(xml, "application/xml");
  if (doc.doctype) throw new Error("The SBML document contains a document type declaration.");
  if (doc.documentElement?.localName !== "sbml")
    throw new Error("The selected entry does not contain SBML.");
  return doc;
}

/** Lift the exact authored definition to the document root without changing its laws and rules. */
export function selectedSource(
  bundleText: string,
  modelKind?: SimulationScope["modelKind"],
): { xml: string; authored: AuthoredModel } {
  const bundle = JSON.parse(bundleText) as SourceBundle;
  const selected = bundle.documents.find((document) => document.location === bundle.location);
  if (!selected) throw new Error("The selected SBML entry is unavailable.");
  if (new TextEncoder().encode(selected.xml).byteLength > MAX_SIMULATION_SOURCE_BYTES)
    throw new Error("The selected SBML document exceeds the 32 MiB browser simulation limit.");
  const document = parse(selected.xml);
  const root = document.documentElement!;
  const levelOne = root.getAttribute("level") === "1";
  const mainModels = elements(root, root.namespaceURI, "model");
  const main = oneElement(mainModels);
  if (mainModels.length > 1) throw new Error("The selected SBML entry has multiple main models.");
  const definitions = elements(root, COMP_NS, "listOfModelDefinitions").flatMap((list) =>
    elements(list, COMP_NS, "modelDefinition"),
  );
  const matches = definitions.filter(
    (item) => bundle.modelId && authoredId(item, levelOne) === bundle.modelId,
  );
  const mainMatches =
    main && (bundle.modelId === null || authoredId(main, levelOne) === bundle.modelId);
  if (
    mainMatches &&
    modelKind !== "modelDefinition" &&
    (modelKind === "model" || matches.length === 0)
  ) {
    return { xml: selected.xml, authored: { root, model: main, levelOne } };
  }
  const definition = oneElement(matches);
  if (!definition || modelKind === "model" || (mainMatches && modelKind === undefined))
    throw new Error("The simulator could not identify the selected model definition.");
  const model = document.createElementNS(
    root.namespaceURI,
    root.prefix ? `${root.prefix}:model` : "model",
  );
  for (let index = 0; index < definition.attributes.length; index += 1) {
    const attribute = definition.attributes.item(index)!;
    // Namespace declarations of the comp wrapper cannot change the core model's namespace.
    if (attribute.namespaceURI === XMLNS_NS) continue;
    model.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
  }
  while (definition.firstChild) model.appendChild(definition.firstChild);
  definition.parentNode!.removeChild(definition);
  if (main) root.replaceChild(model, main);
  else root.appendChild(model);
  return {
    xml: new XMLSerializer().serializeToString(document),
    authored: { root, model, levelOne },
  };
}

const ENTITY_LISTS = {
  species: ["listOfSpecies", "species"],
  reaction: ["listOfReactions", "reaction"],
  compartment: ["listOfCompartments", "compartment"],
  parameter: ["listOfParameters", "parameter"],
} as const;

export function authoredEntities(
  authored: AuthoredModel,
  kind: keyof typeof ENTITY_LISTS,
): Map<string, Element> {
  const [list, child] = ENTITY_LISTS[kind];
  const namespace = authored.root.namespaceURI;
  const entities = elements(authored.model, namespace, list).flatMap((parent) =>
    elements(parent, namespace, authored.levelOne && kind === "species" ? "specie" : child),
  );
  return uniqueIds(entities, authored.levelOne);
}

function uniqueIds(entities: Element[], levelOne: boolean): Map<string, Element> {
  const byId = new Map<string, Element>();
  const duplicates = new Set<string>();
  for (const entity of entities) {
    const id = authoredId(entity, levelOne);
    if (!id) continue;
    if (byId.has(id)) duplicates.add(id);
    byId.set(id, entity);
  }
  for (const id of duplicates) byId.delete(id);
  return byId;
}

export function localParameters(reaction: Element, levelOne: boolean): Map<string, Element> {
  const namespace = reaction.namespaceURI;
  const law = oneElement(elements(reaction, namespace, "kineticLaw"));
  if (!law) return new Map();
  const locals = elements(law, namespace, "listOfLocalParameters").flatMap((list) =>
    elements(list, namespace, "localParameter"),
  );
  const legacy = elements(law, namespace, "listOfParameters").flatMap((list) =>
    elements(list, namespace, "parameter"),
  );
  return uniqueIds([...locals, ...legacy], levelOne);
}

export function initialAssignments({ model, root }: AuthoredModel): Set<string> {
  return new Set(
    elements(model, root.namespaceURI, "listOfInitialAssignments")
      .flatMap((list) => elements(list, root.namespaceURI, "initialAssignment"))
      .map((assignment) => assignment.getAttribute("symbol"))
      .filter((symbol): symbol is string => !!symbol),
  );
}

export function declaredNumber(element: Element | undefined, attribute: string): number | null {
  const text = element?.getAttribute(attribute)?.trim();
  if (!text || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** Local parameters are compiled constants. Edit only a private copy of the exact kinetic law. */
export function applyLocalValues(xml: string, localValues: readonly LocalValue[]): string {
  const document = parse(xml);
  const root = document.documentElement!;
  const model = oneElement(elements(root, root.namespaceURI, "model"));
  if (!model) throw new Error("The selected simulation model is unavailable.");
  const levelOne = root.getAttribute("level") === "1";
  const reactions = authoredEntities({ root, model, levelOne }, "reaction");
  for (const { id, reactionId, value } of localValues) {
    const reaction = reactions.get(reactionId);
    const parameter = reaction && localParameters(reaction, levelOne).get(id);
    if (!parameter) throw new Error("A local parameter no longer identifies a unique kinetic law.");
    parameter.setAttribute("value", String(value));
  }
  return new XMLSerializer().serializeToString(document);
}
