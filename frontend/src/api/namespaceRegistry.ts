import type { AnnotationResource } from "@/types/annotation";
interface Namespace {
  name: string | null;
  embedded: boolean;
  luiPrefix: string;
  providers: {
    name: string | null;
    pattern: string | null;
    homepage: string | null;
    official: boolean;
  }[];
}
let snapshot: Promise<Record<string, Namespace>> | undefined;
function http(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
/** Collection metadata is a pinned public dataset, so identifiers and providers work offline. */
export async function enrichNamespace(
  result: AnnotationResource,
  prefix: string,
  id: string,
): Promise<void> {
  snapshot ??= import("@/data/identifiers.json").then(
    (module) => module.default.namespaces as Record<string, Namespace>,
  );
  const rows = await snapshot;
  if (!Object.hasOwn(rows, prefix)) return;
  const namespace = rows[prefix]!;
  const identifier = namespace.embedded && !id.includes(":") ? `${namespace.luiPrefix}:${id}` : id;
  result.identifier = identifier;
  const providers = namespace.providers.flatMap((provider) => {
    if (!provider.pattern) return [];
    let value = identifier;
    if (namespace.embedded && identifier.includes(":")) {
      const stem = identifier.slice(0, identifier.indexOf(":"));
      if (
        provider.pattern.toLowerCase().includes(stem.toLowerCase() + ":") ||
        provider.pattern.toLowerCase().includes(stem.toLowerCase() + "_")
      )
        value = identifier.slice(identifier.indexOf(":") + 1);
    }
    const url = http(provider.pattern.replace(/\{\$id\}/gi, encodeURIComponent(value)));
    return url ? [{ name: provider.name ?? prefix, url, official: provider.official }] : [];
  });
  result.collection = {
    prefix,
    name: namespace.name,
    homepage: http(
      (namespace.providers.find((provider) => provider.official) ?? namespace.providers[0])
        ?.homepage,
    ),
  };
  result.providers = providers;
}
