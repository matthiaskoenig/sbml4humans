import type { BioModelsDetail, BioModelsResults } from "./types";
import { publicJson } from "./publicJson";
import { staticUrl } from "@/hosting";

export interface CatalogBioModel extends BioModelsDetail {
  asset?: string;
  sha256?: string;
  filename?: string;
}
interface Catalog {
  updated: string;
  models: CatalogBioModel[];
}
let catalog: Promise<Catalog> | undefined;

/** Load the complete, separately cached ODE snapshot only when BioModels is used. */
export function bioModelsCatalog(): Promise<Catalog> {
  return (catalog ??= publicJson(staticUrl("data/biomodels.json"))
    .then((value) => value as Catalog)
    .catch((error: unknown) => {
      catalog = undefined;
      throw error;
    }));
}

export async function searchBioModelsCatalog(
  query: string,
  offset: number,
): Promise<BioModelsResults> {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const { models } = await bioModelsCatalog();
  const matches = models.filter((model) => {
    const text = JSON.stringify([
      model.id,
      model.name,
      model.description,
      model.publication,
      model.annotations,
    ]).toLowerCase();
    return terms.every((term) => text.includes(term));
  });
  return {
    total: matches.length,
    offset,
    pageSize: 20,
    models: matches.slice(offset, offset + 20),
    catalog: true,
  };
}
