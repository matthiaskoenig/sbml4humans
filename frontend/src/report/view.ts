import { computed, inject, type ComputedRef } from "vue";
import { useRoute, useRouter, type LocationQueryRaw, type RouteLocationRaw } from "vue-router";

import type { OdeFormat } from "@/api/client";
import { ReportIndexKey } from "@/report/context";
import type { ReportIndex } from "@/report/index";
import type { ElementType } from "@/api/types";
import {
  parseQuery,
  toQuery,
  type NetworkKind,
  type ReportViewKind,
  type ViewState,
} from "@/report/query";

type Mode = "push" | "replace";

/** The keys of the route query which say where the report came from, the url of a model, the
 * token of a local report and the id of an upload: they are not view state, and every route of
 * the report keeps them. */
const SOURCE_KEYS = ["url", "local", "upload"] as const;

/** The view state of the report page and the actions that write it back to the route. */
export function useReportView(currentIndex?: () => ReportIndex | null): {
  state: ComputedRef<ViewState>;
  select(pk: string | null, mode?: Mode): Promise<unknown>;
  setSearch(q: string): Promise<unknown>;
  setFilter(enabled: boolean, q?: string): Promise<unknown>;
  setView(view: ReportViewKind): Promise<unknown>;
  setNetwork(network: NetworkKind): Promise<unknown>;
  setCode(code: OdeFormat | null): Promise<unknown>;
  setTypes(types: ElementType[] | null): Promise<unknown>;
  setEntry(entry: string | null): Promise<unknown>;
  setModel(model: string | null): Promise<unknown>;
  routeFor(pk: string, across?: { entry: string; model: string | null }): RouteLocationRaw;
  openHelp(key: string): Promise<unknown>;
  closeHelp(mode?: Mode): Promise<unknown>;
  helpRoute(key: string): RouteLocationRaw;
} {
  const route = useRoute();
  const router = useRouter();
  const injected = inject(ReportIndexKey, null);
  function ownerPatch(pk: string | null, location?: string): Partial<ViewState> {
    const source = currentIndex?.() ?? injected?.value;
    const index = location ? source?.entry(location) : source;
    if (!pk || !index?.has(pk)) return {};
    const ownerId = index.modelIdOf(pk);
    const owner = index.models.find(
      (model) => model.pk === pk || (ownerId !== null && model.id === ownerId),
    );
    if (!owner) return {};
    const model = !location && owner.pk === index.mainModel?.pk ? null : (owner.id ?? owner.pk);
    return { model, ...(model !== state.value.model ? { types: null } : {}) };
  }
  const state = computed(() => parseQuery(route.query));

  /** The query of a view state, with the source of the report the route names. */
  function queryOf(next: ViewState): LocationQueryRaw {
    const query = { ...toQuery(next) };
    for (const key of SOURCE_KEYS) {
      const value = route.query[key];
      if (typeof value === "string") query[key] = value;
    }
    return query;
  }

  function update(patch: Partial<ViewState>, mode: Mode = "push"): Promise<unknown> {
    return router[mode]({ path: route.path, query: queryOf({ ...state.value, ...patch }) });
  }

  return {
    state,
    select: (pk, mode = "push") => update({ pk, ...ownerPatch(pk) }, mode),
    // One search serves every panel without replacing the layout being explored.
    setSearch: (q) => update({ q }, "replace"),
    setFilter: (enabled, q) =>
      update({ filter: enabled || undefined, ...(q !== undefined ? { q } : {}) }, "replace"),
    setView: (view) => update({ view }),
    setNetwork: (network) =>
      update({ network, view: state.value.view === "dashboard" ? "dashboard" : "network" }),
    setCode: (code) => update({ code }, "replace"),
    setTypes: (types) => update({ types }),
    setEntry: (entry) => update({ entry, model: null, pk: null, help: null }),
    setModel: (model) => update({ model, pk: null, help: null }),
    // an element of another entry is shown in the report of that entry and in its model, and
    // neither the search, the type filter nor an open dialog of this entry says anything about
    // that one
    routeFor: (pk, across) => {
      const next = across
        ? {
            entry: across.entry,
            model: across.model,
            ...ownerPatch(pk, across.entry),
            pk,
            q: state.value.filter ? state.value.q : "",
            filter: state.value.filter,
            types: null,
            help: null,
            view: state.value.view,
            network: state.value.network,
            code: state.value.code,
          }
        : { ...state.value, pk, ...ownerPatch(pk) };
      return { path: route.path, query: queryOf(next) };
    },
    openHelp: (key) => update({ help: key }),
    // a reader closes the dialog by pushing a route without it, so that the back button returns
    // to what they read; a key which is no entry of the glossary is closed with `replace`
    // instead, which leaves no history entry behind which would reopen nothing
    closeHelp: (mode = "push") => update({ help: null }, mode),
    // the href of a link inside the dialog itself, which points at another entry without
    // touching anything else of the route: the selection, the search and the open report survive
    helpRoute: (key) => ({ path: route.path, query: queryOf({ ...state.value, help: key }) }),
  };
}
