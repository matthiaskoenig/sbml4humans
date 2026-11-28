import type { Model } from "@/api/types";

/** Models without kinetic laws use their declared FBC constraints, not zero-rate ODEs. */
export function isConstraintModel(model: Model | null | undefined): boolean {
  if (!model) return false;
  return (
    !!(
      model.listOfObjectives?.length ||
      model.listOfFluxBounds?.length ||
      model.listOfUserDefinedConstraints?.length ||
      model.listOfReactions?.some(({ fbc }) => fbc?.lowerFluxBound || fbc?.upperFluxBound)
    ) && !model.listOfReactions?.some((reaction) => reaction.kineticLaw?.math)
  );
}
