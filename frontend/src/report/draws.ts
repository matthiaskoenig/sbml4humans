import type { OdeUnsupported } from "@/api/types";

/** The kind sbml4humans-core gives a function of distrib which the Math of a model does not hold. */
export const DISTRIB_FUNCTION = "distrib function";

/**
 * The unsupported constructs of a model without the draws of distrib which the simulation engine
 * draws: the initial values of the elements in `drawn`, which the compiled model draws with its
 * seed. Every other use of distrib stays unsupported, and so does every draw of a model the engine
 * refuses, since the engine then draws nothing.
 */
export function withoutDrawn<T extends OdeUnsupported>(
  entries: readonly T[],
  drawn: ReadonlySet<string>,
): T[] {
  return entries.filter(
    ({ kind, element }) => !(kind === DISTRIB_FUNCTION && element && drawn.has(element)),
  );
}
