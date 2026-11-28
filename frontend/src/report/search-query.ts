export type SearchScopeKind = "type" | "compartment" | "model";

export interface SearchScope {
  kind: SearchScopeKind;
  value: string;
}

export interface ReportSearchQuery {
  terms: string[];
  scopes: SearchScope[];
}

function unquote(value: string): string {
  return value.startsWith('"') && value.endsWith('"')
    ? value.slice(1, -1).replace(/\\(["\\])/g, "$1")
    : value;
}

/** Only complete, recognized tokens are scopes. URLs, formula namespaces and quoted prose
 * remain search text. Without scopes the existing phrase search retains whitespace. */
export function parseReportSearch(value: string): ReportSearchQuery {
  const text = value.trim();
  const scopes: SearchScope[] = [];
  const terms: string[] = [];
  for (const [token] of text.matchAll(/(?:[^\s"]+|"(?:[^"\\]|\\.)*")+/g)) {
    const scope = /^(type|compartment|model):("(?:[^"\\]|\\.)*"|[^"\s]+)$/i.exec(token);
    const argument = scope ? unquote(scope[2]!).trim() : "";
    if (scope && argument)
      scopes.push({ kind: scope[1]!.toLowerCase() as SearchScopeKind, value: argument });
    else if (token) terms.push(unquote(token).toLowerCase());
  }
  return {
    scopes,
    terms: scopes.length ? terms.filter(Boolean) : text ? [text.toLowerCase()] : [],
  };
}

/** Preserve authored SId case in scopes while retaining ordinary case-insensitive search. */
export function searchQueryKey(value: string): string {
  const text = value.trim();
  return parseReportSearch(text).scopes.length ? text : text.toLowerCase();
}
