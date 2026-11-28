import { describe, expect, it } from "vitest";

import { parseQuery, toQuery } from "@/report/query";

describe("view state query", () => {
  it("round trips an opt-in filter without enabling it for ordinary search", () => {
    const active = parseQuery({ q: "PX", filter: "1" });
    expect(active.filter).toBe(true);
    expect(toQuery(active)).toEqual({ q: "PX", filter: "1" });
    expect(parseQuery({ q: "PX" }).filter).toBeUndefined();
    expect(parseQuery({ filter: "0" }).filter).toBeUndefined();
  });
  it("round trips network view and selection without an equations code tab", () => {
    const state = parseQuery({ view: "network", pk: "model/Species:S", entry: "model.xml" });
    expect(state.view).toBe("network");
    expect(toQuery(state)).toMatchObject({
      view: "network",
      pk: "model/Species:S",
      entry: "model.xml",
    });
    expect(toQuery({ ...state, code: "python" })).not.toHaveProperty("code");
  });
  it("keeps the network projection when switching report views", () => {
    const state = parseQuery({ view: "network", network: "all", pk: "p" });
    expect(state.network).toBe("all");
    expect(
      parseQuery(toQuery({ ...state, view: "dashboard" }) as Record<string, string>).network,
    ).toBe("all");
    expect(parseQuery({ view: "network", network: "invalid" }).network).toBeUndefined();
  });
  it("parses an empty query into the defaults", () => {
    expect(parseQuery({})).toEqual({
      entry: null,
      model: null,
      pk: null,
      q: "",
      types: null,
      help: null,
      view: "dashboard",
      code: null,
    });
  });

  it("parses every parameter", () => {
    expect(
      parseQuery({
        entry: "./model.xml",
        model: "m1",
        pk: "m1/Species:s1",
        q: "laci",
        types: "Species,Reaction",
        help: "types/Species",
        view: "equations",
        code: "julia",
      }),
    ).toEqual({
      entry: "./model.xml",
      model: "m1",
      pk: "m1/Species:s1",
      q: "laci",
      types: ["Species", "Reaction"],
      help: "types/Species",
      view: "equations",
      code: "julia",
    });
  });

  it("drops unknown types and takes the first of repeated parameters", () => {
    expect(parseQuery({ types: "Species,Nope", pk: ["a", "b"] })).toMatchObject({
      types: ["Species"],
      pk: "a",
    });
    expect(parseQuery({ types: "Nope" }).types).toEqual([]);
  });

  it("treats an empty help like a missing one", () => {
    expect(parseQuery({ help: "" }).help).toBeNull();
  });

  it("falls back to the dashboard for an unrecognized view and keeps explicit tables", () => {
    expect(parseQuery({ view: "nope" }).view).toBe("dashboard");
    const tables = parseQuery({ view: "tables" });
    expect(tables.view).toBe("tables");
    expect(toQuery(tables)).toEqual({ view: "tables" });
  });

  it("writes only the non default values", () => {
    expect(
      toQuery({
        entry: null,
        model: null,
        pk: null,
        q: "",
        types: null,
        help: null,
        view: "dashboard",
        code: null,
      }),
    ).toEqual({});
    expect(
      toQuery({
        entry: "./m.xml",
        model: "m",
        pk: "p",
        q: "x",
        types: ["Species"],
        help: "types/Species",
        view: "equations",
        code: null,
      }),
    ).toEqual({
      entry: "./m.xml",
      model: "m",
      pk: "p",
      q: "x",
      types: "Species",
      help: "types/Species",
      view: "equations",
    });
  });

  it("round trips", () => {
    const state = {
      entry: "./a b.xml",
      model: "m",
      pk: "m/Species:s 1",
      q: "a&b",
      types: ["Species" as const],
      help: "types/Species",
      view: "equations" as const,
      code: "python" as const,
    };
    expect(parseQuery(toQuery(state) as Record<string, string>)).toEqual(state);
  });

  it("reads an unknown format of the code of the equations as the math", () => {
    expect(parseQuery({ view: "equations", code: "cobol" }).code).toBeNull();
  });

  it("keeps code tabs in the dashboard and equations views", () => {
    const dashboard = parseQuery({ code: "r", pk: "m/Species:S", network: "kinetic" });
    expect(dashboard).toMatchObject({ view: "dashboard", code: "r" });
    expect(toQuery(dashboard)).toEqual({ code: "r", pk: "m/Species:S", network: "kinetic" });
    expect(toQuery({ ...dashboard, view: "tables" })).not.toHaveProperty("code");
    expect(toQuery(parseQuery({ view: "equations", code: "r" }))).toMatchObject({
      view: "equations",
      code: "r",
    });
  });
});
