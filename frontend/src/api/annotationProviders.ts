import { publicJson } from "./publicJson";
import { enrichNamespace } from "./namespaceRegistry";
import type { AnnotationResource } from "@/types/annotation";
const OLS = "https://www.ebi.ac.uk/ols4/api";
function record(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
}
function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((v): v is string => typeof v === "string") : [];
}
function text(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}
function identify(resource: string): { prefix: string; id: string } | null {
  const urn = /^urn:miriam:([^:]+):(.+)$/i.exec(resource);
  if (urn)
    return { prefix: urn[1]!.replace(/^obo\./, "").toLowerCase(), id: decodeURIComponent(urn[2]!) };
  try {
    const url = new URL(resource);
    if (url.username || url.password) return null;
    if (url.hostname === "identifiers.org") {
      const match = /^([^/:]+)[/:](.+)$/.exec(decodeURIComponent(url.pathname.slice(1)));
      if (match) return { prefix: match[1]!.replace(/^obo\./, "").toLowerCase(), id: match[2]! };
    }
    const obo = /\/([A-Z]+)_(\d+)$/.exec(url.pathname);
    if (obo && ["purl.obolibrary.org", "www.ebi.ac.uk"].includes(url.hostname))
      return { prefix: obo[1]!.toLowerCase(), id: `${obo[1]}:${obo[2]}` };
    if (url.hostname === "uniprot.org" || url.hostname.endsWith(".uniprot.org"))
      return { prefix: "uniprot", id: url.pathname.split("/").at(-1)! };
  } catch {
    const compact = /^([A-Za-z][\w.-]*):(.+)$/.exec(resource);
    if (compact) return { prefix: compact[1]!.toLowerCase(), id: compact[2]! };
  }
  return null;
}
async function json(url: string): Promise<Record<string, unknown>> {
  return record(await publicJson(url));
}
/** Resolve public labels, descriptions and synonyms without sending model data to an app API. */
export async function resolveAnnotation(resource: string): Promise<AnnotationResource> {
  const identity = identify(resource);
  const result: AnnotationResource = {
    resource,
    collection: identity ? { prefix: identity.prefix } : null,
    identifier: identity?.id ?? null,
    url: /^https?:\/\//i.test(resource)
      ? resource
      : identity
        ? `https://identifiers.org/${identity.prefix}:${encodeURIComponent(identity.id)}`
        : null,
    providers: [],
    warnings: [],
    errors: [],
  };
  if (!identity) return result;
  const registry = enrichNamespace(result, identity.prefix, identity.id).catch(() => {});
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    await registry;
    return result;
  }
  const { prefix, id } = identity;
  if (id.length > 256 || !/^[A-Za-z0-9_:.-]+$/.test(id)) {
    await registry;
    return result;
  }
  try {
    if (prefix === "uniprot") {
      result.url = `https://www.uniprot.org/uniprotkb/${encodeURIComponent(id)}`;
      const data = await json(`https://rest.uniprot.org/uniprotkb/${encodeURIComponent(id)}.json`);
      const name = record(record(record(data.proteinDescription).recommendedName).fullName);
      const genes = Array.isArray(data.genes) ? data.genes : [];
      const comments = Array.isArray(data.comments) ? data.comments : [];
      const functions = comments
        .map(record)
        .filter((item) => item.commentType === "FUNCTION")
        .flatMap((item) => (Array.isArray(item.texts) ? item.texts : []))
        .map((item) => text(record(item).value))
        .filter(Boolean);
      result.uniprot = {
        entry: text(data.uniProtkbId),
        name: text(name.value),
        organism: text(record(data.organism).scientificName),
        genes: genes
          .map((item) => text(record(record(item).geneName).value))
          .filter((item): item is string => !!item),
        length:
          typeof record(data.sequence).length === "number"
            ? (record(data.sequence).length as number)
            : null,
        function: functions.join("\n") || null,
      };
      const alternatives = record(data.proteinDescription).alternativeNames;
      const synonyms = (Array.isArray(alternatives) ? alternatives : [])
        .map((item) => text(record(record(item).fullName).value))
        .filter((item): item is string => !!item);
      result.ontology = {
        ontology: "uniprot",
        label: result.uniprot.name,
        iri: `https://www.uniprot.org/uniprotkb/${encodeURIComponent(id)}`,
        synonyms: [...new Set(synonyms)],
        xrefs: [],
      };
      return result;
    }
    const ontologies = new Set([
      "chebi",
      "go",
      "sbo",
      "pr",
      "pato",
      "cl",
      "bto",
      "fma",
      "uberon",
      "ncit",
      "ncbitaxon",
      "opb",
      "ma",
      "efo",
      "doid",
      "mod",
      "ro",
    ]);
    if (!ontologies.has(prefix)) return result;
    const oboId = id.includes(":") ? id : `${prefix.toUpperCase()}:${id}`;
    const data = await json(
      `${OLS}/ontologies/${prefix}/terms?obo_id=${encodeURIComponent(oboId)}&size=1`,
    );
    const terms = record(data._embedded).terms;
    const term = record(
      Array.isArray(terms) ? terms.find((item) => record(item).obo_id === oboId) : null,
    );
    const iri = text(term.iri);
    if (!iri) return result;
    result.ontology = {
      ontology: prefix,
      label: text(term.label),
      iri,
      olsUrl: `https://www.ebi.ac.uk/ols4/ontologies/${prefix}/classes?iri=${encodeURIComponent(iri)}`,
      description: strings(term.description).join("\n") || null,
      synonyms: strings(term.synonyms),
      xrefs: (Array.isArray(term.obo_xref) ? term.obo_xref : [])
        .map((item) => {
          const xref = record(item);
          return {
            label: [text(xref.database), text(xref.id)].filter(Boolean).join(":"),
            url: text(xref.url)?.match(/^https?:\/\//i) ? text(xref.url) : null,
          };
        })
        .filter((item) => !!item.label),
    };
    if (prefix === "chebi") {
      const annotations = record(term.annotation);
      const first = (key: string) => strings(annotations[key])[0] ?? null;
      result.chebi = {
        formula: first("formula"),
        charge: first("charge") !== null ? Number(first("charge")) : null,
        mass: first("mass"),
        structure: true,
      };
    }
  } catch (error) {
    result.errors = [
      error instanceof Error ? error.message : "The public metadata provider could not be reached.",
    ];
  } finally {
    await registry;
  }
  return result;
}
