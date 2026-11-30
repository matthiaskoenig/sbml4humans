import type { HighlighterCore, LanguageRegistration } from "shiki/core";
import type { ThemedTokenWithVariants } from "shiki/types";

import type { OdeFormat } from "@/api/client";

/** The length above which a code is shown plain, in characters: highlighting it would block the
 * page for seconds. */
export const HIGHLIGHT_LIMIT = 200_000;

/** The grammar of Shiki of each format of sbmlsim-core. */
const LANGUAGES = {
  antimony: "antimony",
  python: "python",
  diffrax: "python",
  julia: "julia",
  r: "r",
  latex: "latex",
  typst: "typst",
  markdown: "markdown",
} as const satisfies Record<OdeFormat, string>;
type Language = (typeof LANGUAGES)[OdeFormat];

let highlighter: Promise<HighlighterCore> | null = null;

/** A grammar of `tm-grammars` (the grammars of Shiki as plain JSON) as a language of Shiki. The
 * languages of Shiki itself import every language they embed, a julia string of C++ or a raw block
 * of typst in any language, which would load megabytes the code of sbmlsim-core never uses: the
 * grammars are loaded alone, an embedded block is not highlighted. */
async function grammar(json: Promise<{ default: object }>): Promise<LanguageRegistration> {
  return { ...((await json).default as LanguageRegistration), embeddedLangs: [] };
}

const grammars: Record<Language, () => Promise<LanguageRegistration[]>> = {
  antimony: async () => [
    {
      name: "antimony",
      scopeName: "source.antimony",
      repository: {},
      patterns: [
        { name: "comment.line.double-slash.antimony", begin: "//", end: "$" },
        { name: "comment.block.antimony", begin: "/\\*", end: "\\*/" },
        {
          name: "string.quoted.double.antimony",
          begin: '"',
          end: '"',
          patterns: [{ match: "\\\\.", name: "constant.character.escape.antimony" }],
        },
        {
          name: "keyword.control.antimony",
          match:
            "\\b(model|end|function|species|compartment|const|var|unit|in|is|has|at|after|priority|import|delete|substanceOnly|timeconv|extentconv)\\b",
        },
        { name: "constant.language.antimony", match: "\\b(true|false|time|avogadro|inf|nan)\\b" },
        {
          name: "constant.numeric.antimony",
          match: "\\b[0-9]+(?:\\.[0-9]*)?(?:[eE][+-]?[0-9]+)?\\b",
        },
        { name: "keyword.operator.antimony", match: "<?[-=]?>|:=|[+*/^=<>!-]" },
      ],
    },
  ],
  python: () => Promise.all([grammar(import("tm-grammars/grammars/python.json"))]),
  julia: () => Promise.all([grammar(import("tm-grammars/grammars/julia.json"))]),
  r: () => Promise.all([grammar(import("tm-grammars/grammars/r.json"))]),
  latex: () =>
    Promise.all([
      grammar(import("tm-grammars/grammars/tex.json")),
      grammar(import("tm-grammars/grammars/latex.json")),
    ]),
  typst: () => Promise.all([grammar(import("tm-grammars/grammars/typst.json"))]),
  markdown: () => Promise.all([grammar(import("tm-grammars/grammars/markdown.json"))]),
};

/** The shared highlighter loads on demand. Its regular expressions use the JavaScript engine. */
function load(): Promise<HighlighterCore> {
  highlighter ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import("shiki/core"),
      import("shiki/engine/javascript"),
    ]);
    return createHighlighterCore({
      themes: [import("shiki/themes/github-light.mjs"), import("shiki/themes/github-dark.mjs")],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    });
  })();
  // a highlighter which cannot be created is created again by the next code
  highlighter.catch(() => {
    highlighter = null;
  });
  return highlighter;
}

const loadedLanguages = new Map<Language, Promise<void>>();

function loadLanguage(engine: HighlighterCore, language: Language): Promise<void> {
  let pending = loadedLanguages.get(language);
  if (!pending) {
    pending = grammars[language]().then((languages) => engine.loadLanguage(...languages));
    loadedLanguages.set(language, pending);
    pending.catch(() => loadedLanguages.delete(language));
  }
  return pending;
}

/** Theme-independent rows with both palettes, or plain text above the highlighting budget. */
export async function highlight(
  code: string,
  format: OdeFormat,
): Promise<ThemedTokenWithVariants[][] | null> {
  if (code.length > HIGHLIGHT_LIMIT) return null;
  const engine = await load();
  const language = LANGUAGES[format];
  await loadLanguage(engine, language);
  return engine.codeToTokensWithThemes(code, {
    lang: language,
    themes: { light: "github-light", dark: "github-dark" },
  });
}
