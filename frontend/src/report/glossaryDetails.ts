/** The long description and the technical detail of every entry of the glossary, kept apart from
 * `glossary.json` (`glossary.ts`) because a dialog needs it only once a reader opens one, while
 * the label and the summary every tooltip shows have to be there from the first render. */

import { publicJson } from "@/api/publicJson";
import DETAILS_URL from "@/data/glossary-details.json?url&no-inline";

/** The kind of thing an entry explains, the same four the eager glossary groups entries into,
 * plus the data types of the specification, which only the details carry. */
export type HelpKind = "type" | "attribute" | "link" | "concept" | "datatype";

/** One validation rule of the SBML specification a type or an attribute is held to. */
export interface HelpRule {
  id: number;
  severity: "error" | "warning";
  message: string;
  section?: string;
}

/** The full explanation of one entry of the glossary, keyed by `GlossaryDetails.entries`. Every
 * entry carries `kind`, `label`, `summary`, `description` (markdown whose links to another entry
 * are `glossary:<key>`), `package` and `docs`; the rest applies where the kind of the entry has
 * it, for example an attribute alone carries `owner`, `type`, `required` and `default`. */
export interface HelpEntry {
  kind: HelpKind;
  label: string;
  summary: string;
  description: string;
  package: string;
  docs: string;
  owner?: string;
  type?: { label: string; key: string };
  spec?: { label: string; section?: string; url: string };
  required?: boolean;
  default?: string;
  values?: string[];
  rules?: HelpRule[];
  related?: string[];
  attributes?: string[];
}

/** The whole details file, `{"entries": {key: entry}}`, keys sorted. */
export interface GlossaryDetails {
  entries: Record<string, HelpEntry>;
}

/** The cached promise of the loaded details, so that every dialog which opens after the first
 * shares one fetch instead of asking for the file again; reset when the fetch rejects, so that a
 * reader who opens a dialog after a failed load (for example while offline) gets a fresh attempt
 * rather than a promise stuck forever in its rejected state. */
let cachedDetails: Promise<GlossaryDetails> | undefined;

const KINDS = new Set<HelpKind>(["type", "attribute", "link", "concept", "datatype"]);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const optionalString = (value: unknown) => value === undefined || typeof value === "string";
const optionalStrings = (value: unknown) =>
  value === undefined || (Array.isArray(value) && value.every((item) => typeof item === "string"));

/** Validate the boundary once so a stale deployment or foreign JSON falls back safely. */
function isEntry(value: unknown): value is HelpEntry {
  if (!record(value) || !KINDS.has(value.kind as HelpKind)) return false;
  if (
    !["label", "summary", "description", "package", "docs"].every(
      (key) => typeof value[key] === "string",
    )
  )
    return false;
  if (!optionalString(value.owner) || !optionalString(value.default)) return false;
  if (value.required !== undefined && typeof value.required !== "boolean") return false;
  if (![value.values, value.related, value.attributes].every(optionalStrings)) return false;
  if (
    value.type !== undefined &&
    (!record(value.type) ||
      typeof value.type.label !== "string" ||
      typeof value.type.key !== "string")
  )
    return false;
  if (
    value.spec !== undefined &&
    (!record(value.spec) ||
      typeof value.spec.label !== "string" ||
      typeof value.spec.url !== "string" ||
      !optionalString(value.spec.section))
  )
    return false;
  return (
    value.rules === undefined ||
    (Array.isArray(value.rules) &&
      value.rules.every(
        (rule) =>
          record(rule) &&
          Number.isInteger(rule.id) &&
          (rule.severity === "error" || rule.severity === "warning") &&
          typeof rule.message === "string" &&
          optionalString(rule.section),
      ))
  );
}

async function fetchDetails(): Promise<GlossaryDetails> {
  const loaded = await publicJson(DETAILS_URL);
  if (
    !record(loaded) ||
    !record(loaded.entries) ||
    !Object.keys(loaded.entries).length ||
    !Object.values(loaded.entries).every(isEntry)
  ) {
    throw new Error("The glossary details have an invalid format.");
  }
  return loaded as unknown as GlossaryDetails;
}

/** Loads `glossary-details.json`, which the build emits as a file of its own (`?url`) and which
 * nothing of the application imports, so that its half megabyte is no part of any chunk a page
 * loads. Call it when a dialog is about to open, never at module load. */
export function loadGlossaryDetails(): Promise<GlossaryDetails> {
  if (!cachedDetails) {
    cachedDetails = fetchDetails();
    cachedDetails.catch(() => {
      cachedDetails = undefined;
    });
  }
  return cachedDetails;
}
