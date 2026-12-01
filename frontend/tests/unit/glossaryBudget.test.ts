// @vitest-environment node
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "vite";
import { expect, it } from "vitest";
import { glossaryBudget } from "../../glossaryBudget";

/** Actual bundling must fail even when the accidental JSON import is too small for size limits. */
it("rejects a static glossary-data import while allowing an emitted URL asset", async () => {
  const root = await mkdtemp(join(tmpdir(), "glossary-budget-"));
  try {
    await mkdir(join(root, "src/data"), { recursive: true });
    await writeFile(
      join(root, "src/data/glossary-details.json"),
      JSON.stringify({
        entries: { example: { description: "A deliberately tiny private explanation." } },
      }),
    );
    const entry = join(root, "entry.js");
    const bundle = () =>
      build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [glossaryBudget()],
        build: { write: false, assetsInlineLimit: 0, rolldownOptions: { input: entry } },
      });
    await writeFile(
      entry,
      'import details from "./src/data/glossary-details.json"; console.log(details);',
    );
    await expect(bundle()).rejects.toThrow("Glossary details must remain a JSON asset");
    await writeFile(
      entry,
      'import url from "./src/data/glossary-details.json?url&inline"; console.log(url);',
    );
    await expect(bundle()).rejects.toThrow("Glossary details must remain a JSON asset");
    await writeFile(
      entry,
      'import url from "./src/data/glossary-details.json?url&no-inline"; console.log(url);',
    );
    await expect(bundle()).resolves.toBeDefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("rejects Markdown reached statically from a page but permits its async help renderer", async () => {
  const root = await mkdtemp(join(tmpdir(), "markdown-budget-"));
  try {
    await mkdir(join(root, "node_modules/markdown-it"), { recursive: true });
    await writeFile(
      join(root, "node_modules/markdown-it/package.json"),
      JSON.stringify({ name: "markdown-it", type: "module", main: "index.js" }),
    );
    await writeFile(
      join(root, "node_modules/markdown-it/index.js"),
      "export default function render(value) { return globalThis.document?.title + value; }",
    );
    await mkdir(join(root, "src/components/help"), { recursive: true });
    await mkdir(join(root, "src/pages"), { recursive: true });
    await mkdir(join(root, "src/report"), { recursive: true });
    await writeFile(
      join(root, "src/report/helpMarkdown.ts"),
      'import render from "markdown-it"; export default render;',
    );
    await writeFile(
      join(root, "src/components/help/HelpMarkdown.vue"),
      'import render from "../../report/helpMarkdown.ts"; export default render;',
    );
    await writeFile(
      join(root, "entry.js"),
      'import("./src/pages/ReportPage.vue").then(console.log);',
    );
    const page = join(root, "src/pages/ReportPage.vue");
    const bundle = () =>
      build({
        root,
        configFile: false,
        logLevel: "silent",
        plugins: [
          {
            name: "transformed-component-fixture",
            transform(code, id) {
              if (id.endsWith(".vue")) return { code, map: null };
            },
          },
          glossaryBudget(),
        ],
        build: { write: false, rolldownOptions: { input: join(root, "entry.js") } },
      });
    await writeFile(
      page,
      'import render from "../components/help/HelpMarkdown.vue"; export default () => render("test");',
    );
    await expect(bundle()).rejects.toThrow("Markdown rendering must load only with HelpMarkdown");
    await writeFile(page, 'export default () => import("../components/help/HelpMarkdown.vue");');
    await expect(bundle()).rejects.toThrow("Markdown rendering must load only with HelpMarkdown");
    await writeFile(
      join(root, "src/components/help/HelpDialog.vue"),
      'export default () => import("./HelpMarkdown.vue");',
    );
    await writeFile(page, 'export { default } from "../components/help/HelpDialog.vue";');
    await expect(bundle()).resolves.toBeDefined();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
