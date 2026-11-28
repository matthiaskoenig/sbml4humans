import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import SearchBox from "@/components/report/SearchBox.vue";
import { router } from "@/router";
import { vTooltip } from "@/directives/tooltip";
import { ReportIndex } from "@/report/index";
import { ValidationIndex } from "@/report/validationIndex";
import { loadReport, withIssues } from "./fixtures";

const DEBOUNCE = 150;

describe("SearchBox", () => {
  // the debounce runs on fake timers, so that a loaded machine does not decide when it ends
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes the search to the route after the debounce", async () => {
    await router.push("/examples/BIOMD0000000012");
    const wrapper = mount(SearchBox, { global: { plugins: [router] } });
    await wrapper.find("[data-testid=search-input]").setValue("laci");
    await vi.advanceTimersByTimeAsync(DEBOUNCE - 1);
    expect(router.currentRoute.value.query.q).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(router.currentRoute.value.query.q).toBe("laci"));
    wrapper.unmount();
  });

  it("drops a pending search when the page is left", async () => {
    await router.push("/examples/BIOMD0000000012");
    const wrapper = mount(SearchBox, { global: { plugins: [router] } });
    await wrapper.find("[data-testid=search-input]").setValue("laci");
    wrapper.unmount();
    await router.push("/examples/CompModels");
    await vi.advanceTimersByTimeAsync(DEBOUNCE * 2);
    expect(router.currentRoute.value.path).toBe("/examples/CompModels");
    expect(router.currentRoute.value.query.q).toBeUndefined();
  });

  it("opens an exact result without losing the report source or focused layout", async () => {
    const index = new ReportIndex(loadReport("repressilator"));
    await router.push({ path: "/report", query: { upload: "source-token", view: "network" } });
    const wrapper = mount(SearchBox, {
      props: { index },
      global: { plugins: [router], directives: { tooltip: vTooltip } },
    });
    await wrapper.get("[data-testid=search-input]").setValue("PX");
    await vi.advanceTimersByTimeAsync(DEBOUNCE);
    await flushPromises();
    await wrapper
      .get('[data-testid=global-search-result][data-kind=element][data-pk$="Species:PX"]')
      .trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({
      upload: "source-token",
      view: "network",
      pk: "BIOMD0000000012/Species:PX",
    });
    expect(router.currentRoute.value.query.q).toBeUndefined();
    expect(wrapper.emitted("select")).toHaveLength(1);
    wrapper.unmount();
  });

  it("applies a pending query with the filter toggle and keeps it while selecting a result", async () => {
    const index = new ReportIndex(loadReport("repressilator"));
    await router.push("/examples/BIOMD0000000012");
    const wrapper = mount(SearchBox, {
      props: { index },
      global: { plugins: [router], directives: { tooltip: vTooltip } },
    });
    const input = wrapper.get('[data-testid="search-input"]');
    await input.setValue("PX");
    await wrapper.get('[data-testid="search-filter-toggle"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({ q: "PX", filter: "1" });
    expect(wrapper.get('[data-testid="search-filter-toggle"]').attributes("aria-pressed")).toBe(
      "true",
    );
    await input.trigger("focus");
    await wrapper.get('[data-kind="element"][data-pk$="Species:PX"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query).toMatchObject({
      q: "PX",
      filter: "1",
      pk: "BIOMD0000000012/Species:PX",
    });
    await wrapper.get('[data-testid="search-clear"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.query.q).toBeUndefined();
    expect(wrapper.get('[data-testid="search-input"]').element).toHaveProperty("value", "");
    wrapper.unmount();
  });

  it("Enter applies a filter without implicitly selecting the first suggestion", async () => {
    const index = new ReportIndex(loadReport("repressilator"));
    await router.push("/examples/BIOMD0000000012?filter=1");
    const wrapper = mount(SearchBox, {
      props: { index },
      global: { plugins: [router], directives: { tooltip: vTooltip } },
    });
    const input = wrapper.get('[data-testid="search-input"]');
    await input.setValue("PX");
    await input.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ q: "PX", filter: "1" });
    expect(wrapper.find('[data-testid="global-search-results"]').exists()).toBe(false);
    expect(wrapper.emitted("select")).toBeUndefined();
    await input.trigger("click");
    expect(wrapper.find('[data-testid="global-search-results"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it("does not publish old hits if validation arrives during the debounce", async () => {
    const index = new ReportIndex(loadReport("repressilator"));
    await router.push("/report");
    const wrapper = mount(SearchBox, {
      props: { index },
      global: { plugins: [router], directives: { tooltip: vTooltip } },
    });
    await wrapper.get("[data-testid=search-input]").setValue("PX");
    await vi.advanceTimersByTimeAsync(DEBOUNCE);
    await flushPromises();
    await wrapper.get("[data-testid=search-input]").setValue("PY");
    await wrapper.setProps({ validation: new ValidationIndex(index, withIssues([])) });
    await flushPromises();
    expect(wrapper.findAll("[data-testid=global-search-result]")).toHaveLength(0);
    expect(wrapper.get("[role=status]").text()).toContain("Searching");
    await vi.advanceTimersByTimeAsync(DEBOUNCE);
    await flushPromises();
    expect(
      wrapper
        .find('[data-testid=global-search-result][data-kind=element][data-pk$="Species:PY"]')
        .exists(),
    ).toBe(true);
    expect(
      wrapper
        .find('[data-testid=global-search-result][data-kind=element][data-pk$="Species:PX"]')
        .exists(),
    ).toBe(false);
    wrapper.unmount();
  });

  it("settles route-driven query changes and reopens from Ctrl+K without dangling ARIA references", async () => {
    const index = new ReportIndex(loadReport("repressilator"));
    await router.push("/report?q=PX");
    const wrapper = mount(SearchBox, {
      attachTo: document.body,
      props: { index },
      global: { plugins: [router], directives: { tooltip: vTooltip } },
    });
    await flushPromises();
    const input = wrapper.get("[data-testid=search-input]");
    await input.trigger("focus");
    await router.push("/report?q=PY");
    await flushPromises();
    expect(wrapper.get("[role=status]").text()).not.toContain("Searching");
    expect(
      wrapper
        .find('[data-testid=global-search-result][data-kind=element][data-pk$="Species:PY"]')
        .exists(),
    ).toBe(true);
    await input.trigger("keydown", { key: "Escape" });
    expect(input.attributes("aria-controls")).toBeUndefined();
    expect(input.attributes("aria-activedescendant")).toBeUndefined();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "k", ctrlKey: true, cancelable: true }),
    );
    await flushPromises();
    expect(input.attributes("aria-expanded")).toBe("true");
    expect(document.getElementById(input.attributes("aria-controls")!)).not.toBeNull();
    wrapper.unmount();
  });

  it("ignores IME confirmation and does not emit a selection when navigation is canceled", async () => {
    const index = new ReportIndex(loadReport("repressilator"));
    await router.push("/report");
    const wrapper = mount(SearchBox, {
      props: { index },
      global: { plugins: [router], directives: { tooltip: vTooltip } },
    });
    const input = wrapper.get("[data-testid=search-input]");
    await input.setValue("PX");
    await vi.advanceTimersByTimeAsync(DEBOUNCE);
    await flushPromises();
    await input.trigger("keydown", { key: "Enter", isComposing: true });
    expect(router.currentRoute.value.query.pk).toBeUndefined();
    const removeGuard = router.beforeEach((to) => !to.query.pk);
    await wrapper
      .get('[data-testid=global-search-result][data-kind=element][data-pk$="Species:PX"]')
      .trigger("click");
    await flushPromises();
    expect(wrapper.emitted("select")).toBeUndefined();
    expect(router.currentRoute.value.query.pk).toBeUndefined();
    removeGuard();
    wrapper.unmount();
  });
});
