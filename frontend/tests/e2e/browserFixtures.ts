/// <reference lib="dom" />
/** UI rendering fixtures replace worker results; integration tests use the real workers. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import type { ReportResponse } from "../../src/types/report";
import type { ValidationResponse } from "../../src/types/validation";
import type { AnnotationResource } from "../../src/types/annotation";
const model = readFileSync(
  new URL("../../public/data/models/examples/BIOMD0000000012_urn.xml", import.meta.url),
);
const checksum = createHash("sha256").update(model).digest("hex");
const catalog = JSON.parse(
  readFileSync(new URL("../../public/data/examples.json", import.meta.url), "utf8"),
);
const fixtureCatalogs = new WeakMap<
  Page,
  Map<
    string,
    {
      id: string;
      name: string;
      packages: string[];
      asset: string;
      sha256: string;
      filename: string;
    }
  >
>();
export async function mockExample(
  page: Page,
  id: string,
  reportInput: unknown,
  validationInput: unknown = { entries: {}, skipped: null },
): Promise<void> {
  const report = reportInput as ReportResponse;
  let validation = validationInput as ValidationResponse;
  validation = {
    entries: Object.fromEntries(
      Object.keys(report.reports).map((location) => [
        location,
        {
          issues: validation.entries[location]?.issues ?? [],
          skipped: validation.entries[location]?.skipped ?? null,
        },
      ]),
    ),
    skipped: validation.skipped ?? null,
  };
  const filename = `fixture-${id}.xml`;
  const fixtures = fixtureCatalogs.get(page) ?? new Map();
  fixtureCatalogs.set(page, fixtures);
  fixtures.set(id, {
    id,
    name: id,
    packages: [],
    asset: `data/fixture-model-${encodeURIComponent(id)}.xml`,
    sha256: checksum,
    filename,
  });
  await page.route("**/data/examples.json", (route) =>
    route.fulfill({
      json: {
        ...catalog,
        examples: [
          ...catalog.examples.filter((item: { id: string }) => !fixtures.has(item.id)),
          ...fixtures.values(),
        ],
      },
    }),
  );
  await page.route("**/data/fixture-model-*.xml", (route) =>
    route.fulfill({ body: model, contentType: "application/xml" }),
  );
  await page.addInitScript(
    ({ filename, report, validation }) => {
      const Base = Worker;
      globalThis.Worker = class extends Base {
        private nativeValidation: boolean;
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          this.nativeValidation = String(url).includes("validation-worker");
        }
        override postMessage(
          message: unknown,
          transfer?: Transferable[] | StructuredSerializeOptions,
        ): void {
          const job = message as {
            type?: string;
            id?: number;
            options?: { location?: string; model?: string };
            input?: File;
          };
          const send = (data: unknown) =>
            queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", { data })));
          if (job.type === "source" && job.options?.location === `./${filename}`) {
            send({ type: "report", id: job.id, result: report });
            return;
          }
          if (job.type === "scopedMath" && job.options?.location === `./${filename}`) {
            send({
              type: "report",
              id: job.id,
              result: { modelPk: job.options.model, odeSystem: null, odeError: null },
            });
            return;
          }
          if (this.nativeValidation && job.input?.name === filename) {
            for (const [location, entry] of Object.entries(validation.entries))
              send({ type: "entry", location, entry });
            send({ type: "done" });
            return;
          }
          super.postMessage(
            message,
            Array.isArray(transfer) ? transfer : (transfer?.transfer ?? []),
          );
        }
      };
    },
    { filename, report, validation },
  );
}
/** Adapt UI metadata fixtures at the public OLS/UniProt boundary. */
export async function mockAnnotations(
  page: Page,
  resolve: (resource: string) => Partial<AnnotationResource>,
): Promise<void> {
  await page.route("https://www.ebi.ac.uk/ols4/api/ontologies/*/terms?*", (route) => {
    const url = new URL(route.request().url());
    const prefix = url.pathname.split("/").at(-2)!;
    const id = url.searchParams.get("obo_id")!;
    const resource = `http://identifiers.org/${prefix}/${id}`;
    const data = resolve(resource);
    const term =
      data.ontology ??
      (data.chebi ? { iri: null, label: null, description: null, synonyms: [] } : null);
    return route.fulfill({
      json: {
        _embedded: {
          terms: term
            ? [
                {
                  obo_id: id,
                  iri: term.iri ?? `http://purl.obolibrary.org/obo/${id.replace(":", "_")}`,
                  label: term.label,
                  description: term.description ? [term.description] : [],
                  synonyms: term.synonyms ?? [],
                  annotation: {
                    formula: data.chebi?.formula ? [data.chebi.formula] : [],
                    charge: data.chebi?.charge !== undefined ? [String(data.chebi.charge)] : [],
                    mass: data.chebi?.mass ? [data.chebi.mass] : [],
                  },
                },
              ]
            : [],
        },
      },
    });
  });
  await page.route("https://rest.uniprot.org/uniprotkb/*.json", (route) => {
    const accession = new URL(route.request().url()).pathname
      .split("/")
      .at(-1)!
      .replace(/\.json$/, "");
    const info = resolve(`http://identifiers.org/uniprot/${accession}`);
    const data = info.uniprot;
    return route.fulfill({
      json: {
        uniProtkbId: data?.entry,
        proteinDescription: {
          recommendedName: { fullName: { value: data?.name ?? info.ontology?.label } },
        },
        organism: { scientificName: data?.organism },
        genes: data?.genes?.map((value) => ({ geneName: { value } })),
        sequence: { length: data?.length },
        comments:
          data?.function || info.ontology?.description
            ? [
                {
                  commentType: "FUNCTION",
                  texts: [{ value: data?.function ?? info.ontology?.description }],
                },
              ]
            : [],
      },
    });
  });
}
