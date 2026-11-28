import type { Model, SBase, SbmlType } from "@/api/types";
import { SBML_TYPES } from "@/data/sbmlTypes";
import { typeEntry } from "@/report/glossary";
import type { ReportIndex } from "@/report/index";
import type { SearchScope } from "@/report/search-query";

const typeNames = new Map<string, SbmlType>();
for (const type of Object.keys(SBML_TYPES) as SbmlType[]) {
  typeNames.set(type.toLowerCase(), type);
  const label = typeEntry(type)?.label;
  if (label) typeNames.set(label.toLowerCase(), type);
}

/** Authored identifiers are exact and take precedence over display names. */
function named<T extends SBase>(elements: readonly T[], value: string): T[] {
  const exact = elements.filter((element) => element.id === value);
  if (exact.length) return exact;
  const label = value.toLowerCase();
  return elements.filter((element) => element.name?.toLowerCase() === label);
}

function declaredCompartment(element: SBase): string | null | undefined {
  if (element.sbmlType === "Compartment") return element.id;
  return "compartment" in element ? element.compartment : null;
}

function participantCompartments(index: ReportIndex, element: SBase): string[] {
  if (element.sbmlType !== "Reaction") return [];
  const groups = [
    ["reactant", element.listOfReactants],
    ["product", element.listOfProducts],
    ["modifier", element.listOfModifiers],
  ] as const;
  return groups.flatMap(([kind, references]) =>
    (references ?? []).flatMap((reference) => {
      const pk = index.resolve(reference.pk, kind, reference.species);
      const species = pk ? index.get(pk) : undefined;
      return species?.sbmlType === "Species" ? [species.compartment] : [];
    }),
  );
}

export interface ReportScope {
  matches: (element: SBase) => boolean;
  matchesModel: (model: Model | null) => boolean;
}

/** Compile scope references once for an entry. Membership uses declared IDs and links within
 * the containing model, so the same SId in another model or a display prefix cannot leak. */
export function reportScope(index: ReportIndex, scopes: readonly SearchScope[]): ReportScope {
  if (!scopes.length) return { matches: () => true, matchesModel: () => true };
  const modelScopes = scopes.filter(({ kind }) => kind === "model");
  const compartmentScopes = scopes.filter(({ kind }) => kind === "compartment");
  const types = scopes
    .filter(({ kind }) => kind === "type")
    .map(({ value }) => typeNames.get(value.toLowerCase()));
  const models = new Map(
    index.models.flatMap((model) => (model.id ? [[model.id, model] as const] : [])),
  );
  const matchingModels = modelScopes.map(({ value }) => new Set(named(index.models, value)));
  const matchesModel = (model: Model | null) =>
    matchingModels.every((choices) => !!model && choices.has(model));
  const compartments = new Map(
    index.models.map((model) => [
      model,
      compartmentScopes.map(
        ({ value }) =>
          new Set(
            named(model.listOfCompartments ?? [], value).map((compartment) => compartment.id),
          ),
      ),
    ]),
  );
  const cached = new Map<string, boolean>();
  function matches(element: SBase): boolean {
    const found = cached.get(element.pk);
    if (found !== undefined) return found;
    const result = withinScope(element);
    cached.set(element.pk, result);
    return result;
  }
  function withinScope(element: SBase): boolean {
    if (!types.every((type) => type !== undefined && type === element.sbmlType)) return false;
    if (!modelScopes.length && !compartmentScopes.length) return true;
    const holderPk = index.holderOf(element.pk);
    const holder = holderPk ? index.get(holderPk) : undefined;
    const modelId = index.modelIdOf(element.pk) ?? (holder ? index.modelIdOf(holder.pk) : null);
    const model = element.sbmlType === "Model" ? element : (models.get(modelId ?? "") ?? null);
    if (!matchesModel(model)) return false;
    if (!compartmentScopes.length) return true;
    if (!model) return false;
    const choices = compartments.get(model);
    if (!choices) return false;
    const owner = holder ?? element;
    const linked = [declaredCompartment(owner), ...participantCompartments(index, owner)];
    return choices.every((group) => linked.some((id) => !!id && group.has(id)));
  }
  return { matches, matchesModel };
}
