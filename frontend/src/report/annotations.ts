import type { AnnotationResource } from "@/types/annotation";

/** Human-readable context shared by compact cards and description-first resource ordering. */
export function annotationDescription(
  info: Readonly<AnnotationResource> | null | undefined,
): string {
  return info?.ontology?.description?.trim() || info?.uniprot?.function?.trim() || "";
}
