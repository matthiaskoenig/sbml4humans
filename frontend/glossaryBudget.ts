import type { Plugin } from "vite";

interface Chunk {
  fileName: string;
  modules: string[];
  imports: string[];
  isEntry: boolean;
}
const normalized = (name: string) => name.replaceAll("\\", "/");

/** Guard emitted module graphs, including static imports added beside the lazy asset loader. */
export function glossaryBudget(standalone = false): Plugin {
  return {
    name: "sbml4humans:glossary-budget",
    apply: "build",
    generateBundle(_options, bundle) {
      const chunks: Chunk[] = Object.values(bundle).flatMap((output) =>
        output.type === "chunk"
          ? [
              {
                fileName: output.fileName,
                modules: Object.keys(output.modules).map(normalized),
                imports: output.imports,
                isEntry: output.isEntry,
              },
            ]
          : [],
      );
      for (const chunk of chunks) {
        for (const module of chunk.modules) {
          const [name, query] = module.split("?");
          if (
            name?.endsWith("/src/data/glossary-details.json") &&
            (!new URLSearchParams(query).has("url") ||
              !new URLSearchParams(query).has("no-inline") ||
              new URLSearchParams(query).has("inline") ||
              new URLSearchParams(query).has("raw"))
          ) {
            this.error(
              `Glossary details must remain a JSON asset, not JavaScript in ${chunk.fileName}: ${module}`,
            );
          }
        }
      }
      // A standalone HTML intentionally bundles application code for offline use.
      if (standalone) return;
      const component = (id: string, file: string) => normalized(id).split("?")[0]?.endsWith(file);
      for (const id of this.getModuleIds()) {
        const info = this.getModuleInfo(id);
        if (!info) continue;
        for (const dependency of [...info.importedIds, ...info.dynamicallyImportedIds]) {
          // Vue compiles one SFC into script, style and template submodules.
          if (normalized(id).split("?")[0] === normalized(dependency).split("?")[0]) continue;
          const markdownComponent = component(dependency, "/src/components/help/HelpMarkdown.vue");
          const markdownHelper = component(dependency, "/src/report/helpMarkdown.ts");
          const directLibrary =
            /\/node_modules\/(?:markdown-it|linkify-it)\//.test(normalized(dependency)) &&
            normalized(id).includes("/src/") &&
            !normalized(id).includes("/node_modules/");
          if (
            (markdownComponent &&
              !(
                component(id, "/src/components/help/HelpDialog.vue") &&
                info.dynamicallyImportedIds.includes(dependency)
              )) ||
            (markdownHelper &&
              !(
                component(id, "/src/components/help/HelpMarkdown.vue") &&
                info.importedIds.includes(dependency)
              )) ||
            (directLibrary &&
              !(
                component(id, "/src/report/helpMarkdown.ts") &&
                info.importedIds.includes(dependency)
              ))
          )
            this.error(
              `Markdown rendering must load only with HelpMarkdown through the help dialog: ${id} imports ${dependency}.`,
            );
        }
      }
      const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
      const pending = chunks.filter((chunk) =>
        chunk.modules.some((name) => /\/node_modules\/(?:markdown-it|linkify-it)\//.test(name)),
      );
      const visited = new Set<string>();
      while (pending.length) {
        const chunk = pending.pop()!;
        if (visited.has(chunk.fileName)) continue;
        visited.add(chunk.fileName);
        const eagerComponent = chunk.modules.find(
          (name) =>
            /\/src\/.*\.vue(?:\?|$)/.test(name) &&
            !/\/src\/components\/help\/HelpMarkdown\.vue(?:\?|$)/.test(name),
        );
        if (chunk.isEntry || eagerComponent) {
          this.error(
            `Markdown rendering must load only with HelpMarkdown, not eagerly in ${chunk.fileName}${eagerComponent ? ` (${eagerComponent})` : ""}.`,
          );
        }
        for (const importer of byName.values())
          if (importer.imports.includes(chunk.fileName)) pending.push(importer);
      }
    },
  };
}
