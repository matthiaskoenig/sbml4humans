import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";

import SimulationPanel from "@/components/simulation/SimulationPanel.vue";
import {
  fraction,
  interpolate,
  logTicks,
  nearestSample,
  plotBounds,
  tickLabels,
  visitTraceSamples,
} from "@/components/simulation/timecourse";
import type { SimulationScanRun } from "@/simulation/types";

const times = new Float64Array([0, 0.1, 10, 20]);
const series = {
  key: "substrate",
  label: "Substrate",
  unit: "mM",
  values: new Float64Array([0, -0.5, 0.25, 4]),
};
const result = {
  times,
  series: [series],
  elapsedMs: 1250,
  compileMs: 400,
  simulationMs: 850,
  timeUnit: "s",
};

function panelProps() {
  return {
    start: 0,
    end: 20,
    status: "idle" as const,
    result: null,
    visibleKeys: new Set(["substrate"]),
    currentIndex: 0,
    playing: false,
    loop: true,
    speed: 1,
  };
}

describe("time course", () => {
  it("uses physical output times even when intervals are uneven", () => {
    expect(nearestSample(times, 0.06)).toBe(1);
    expect(nearestSample(times, 5)).toBe(1);
    expect(nearestSample(times, 5.2)).toBe(2);
    expect(nearestSample(times, 18)).toBe(3);
    expect(nearestSample([0, 5, 5, 10], 5)).toBe(2);
    const domain = [-Number.MAX_VALUE, Number.MAX_VALUE] as const;
    expect(fraction(0, domain)).toBe(0.5);
    expect(interpolate(domain, 0.5)).toBe(0);
  });

  it("uses base-10 values and breaks lines at invalid logarithmic samples", () => {
    const bounds = plotBounds([{ index: 0, series }], "log");
    expect(bounds.nonPositive).toBe(2);
    expect(bounds.y[0]).toBeLessThan(Math.log10(0.25));
    expect(bounds.y[1]).toBeGreaterThan(Math.log10(4));
    expect(tickLabels(logTicks([-3, 0], 4), "log")).toEqual(["1e-3", "1e-2", "1e-1", "1e0"]);
    const indices: [number, boolean][] = [];
    visitTraceSamples([10, 0, -1, 100, NaN, 1000], 6, 6, "log", (...point) => indices.push(point));
    expect(indices).toEqual([
      [0, true],
      [3, true],
      [5, true],
    ]);
  });

  it("keeps extrema and a bounded draw budget for dense traces", () => {
    const values = new Float64Array(1000).fill(1);
    values[37] = 100;
    values[427] = -100;
    const indices: number[] = [];
    visitTraceSamples(values, values.length, 20, "linear", (index) => indices.push(index));
    expect(indices).toContain(37);
    expect(indices).toContain(427);
    expect(indices.at(0)).toBe(0);
    expect(indices.at(-1)).toBe(999);
    expect(indices.length).toBeLessThanOrEqual(20);
  });
});

describe("SimulationPanel", () => {
  it("validates the run window and lets the user cancel a pending run", async () => {
    const wrapper = mount(SimulationPanel, { props: panelProps() });
    await wrapper.get('[data-testid="simulation-end"]').setValue("0");
    await wrapper.get("form").trigger("submit");
    expect(wrapper.emitted("run")).toBeUndefined();
    expect(wrapper.text()).toContain("Enter an end time after the start.");
    await wrapper.get('[data-testid="simulation-end"]').setValue("5.5");
    await wrapper.get("form").trigger("submit");
    expect(wrapper.emitted("run")).toEqual([[{ start: 0, end: 5.5 }]]);
    await wrapper.setProps({ status: "running" });
    expect(wrapper.get('[data-testid="simulation-cancel"]').attributes("aria-label")).toBe(
      "Cancel simulation",
    );
    expect(wrapper.get('[data-testid="simulation-status"]').text()).toContain("Integrating");
    await wrapper.get('[data-testid="simulation-cancel"]').trigger("click");
    expect(wrapper.emitted("cancel")).toHaveLength(1);
    wrapper.unmount();
  });

  it("shares visible series and playback, and keeps logarithmic exclusions explicit", async () => {
    const wrapper = mount(SimulationPanel, {
      props: { ...panelProps(), result, status: "complete", mapNodeSizes: false },
    });
    const info = wrapper.get('[data-testid="simulation-info-popover"]');
    const sync = wrapper.get('[data-testid="simulation-run"]');
    expect(sync.text()).toBe("");
    expect(sync.attributes("aria-label")).toBe("Simulation synchronized");
    await wrapper.setProps({ dirty: true });
    expect(sync.attributes("aria-label")).toBe("Synchronize simulation");
    await wrapper.setProps({ dirty: false, error: "Integration failed.", status: "error" });
    expect(sync.attributes("aria-label")).toBe("Retry simulation");
    await wrapper.setProps({ error: null, status: "complete" });
    expect(info.attributes("popover")).toBe("auto");
    expect(wrapper.get('[data-testid="simulation-info"]').attributes("popovertarget")).toBe(
      info.attributes("id"),
    );
    expect(info.get('[data-testid="simulation-model-time"]').text()).toContain("0 to 20 s");
    expect(info.get('[data-testid="simulation-wall-time"]').text()).toContain("1.25 s");
    expect(wrapper.find('[data-testid="simulation-map-edge-widths"]').exists()).toBe(false);
    await wrapper.get('[data-testid="simulation-map-node-sizes"]').setValue(true);
    expect(wrapper.emitted("update:mapNodeSizes")).toEqual([[true]]);
    await wrapper.get('[data-testid="simulation-scale-log"]').trigger("click");
    expect(wrapper.get('[data-testid="simulation-scale-note"]').text()).toContain(
      "2 non-positive samples",
    );
    await wrapper.get('[data-testid="simulation-series-toggle"]').setValue(false);
    expect(wrapper.emitted("toggle-series")).toEqual([["substrate", false]]);
    await wrapper.setProps({ visibleKeys: new Set() });
    expect(wrapper.text()).toContain("Select variables to display their time courses.");
    expect(wrapper.find('[data-testid="simulation-scale-note"]').exists()).toBe(false);
    await wrapper.get('[data-testid="simulation-play"]').trigger("click");
    expect(wrapper.emitted("update:playing")).toEqual([[true]]);
    await wrapper.get('[data-testid="simulation-speed"]').setValue("2");
    expect(wrapper.emitted("update:speed")).toEqual([[2]]);
    await wrapper.setProps({ playing: true });
    await wrapper.get('[data-testid="simulation-time-slider"]').setValue("10");
    expect(wrapper.emitted("seek")).toEqual([[2]]);
    expect(wrapper.emitted("update:playing")).toEqual([[true], [false]]);
    await wrapper.setProps({ currentIndex: 2 });
    expect(wrapper.get('[data-testid="simulation-current-time"]').text()).toContain("t = 10.00 s");
    expect(wrapper.text()).toContain("0.25 mM");
    wrapper.unmount();
  });

  it("rounds playback readouts in stable slots and keeps exact values available", async () => {
    const wrapper = mount(SimulationPanel, {
      props: {
        ...panelProps(),
        result: {
          ...result,
          times: new Float64Array([0.123456789, 123.987654321]),
          series: [{ ...series, values: new Float64Array([1.23456789e-12, -1234.56789]) }],
        },
      },
    });
    const time = wrapper.get('[data-testid="simulation-current-time"]');
    const timeSlot = time.get(".sample-value");
    const legendSlot = wrapper.get(".legend-value .sample-value");
    expect(timeSlot.text()).toBe("0.12");
    expect(legendSlot.text()).toBe("1.23e-12");
    expect(time.attributes("title")).toBe("t = 0.123456789 s");
    expect(wrapper.get(".legend-row").attributes("title")).toBe("Substrate · 1.23456789e-12 mM");

    await wrapper.setProps({ currentIndex: 1 });
    expect(time.get(".sample-value").element).toBe(timeSlot.element);
    expect(wrapper.get(".legend-value .sample-value").element).toBe(legendSlot.element);
    expect(timeSlot.text()).toBe("123.99");
    expect(legendSlot.text()).toBe("-1234.57");
    expect(wrapper.get('[data-testid="simulation-time-slider"]').attributes("aria-valuetext")).toBe(
      "123.987654321 s",
    );
    expect(wrapper.get(".legend-row").attributes("title")).toBe("Substrate · -1234.56789 mM");
    wrapper.unmount();
  });

  it("can reset inputs and select or deselect all plot variables", async () => {
    const wrapper = mount(SimulationPanel, {
      props: { ...panelProps(), result, canResetInputs: true },
    });
    const select = wrapper.get('[data-testid="simulation-select-all"]');
    const deselect = wrapper.get('[data-testid="simulation-deselect-all"]');
    expect(select.attributes("disabled")).toBe("");
    await deselect.trigger("click");
    await wrapper.setProps({ visibleKeys: new Set() });
    expect(deselect.attributes("disabled")).toBe("");
    await select.trigger("click");
    expect(wrapper.emitted("set-all-series-visible")).toEqual([[false], [true]]);
    const reset = wrapper.get('[data-testid="simulation-reset-inputs"]');
    expect(reset.attributes("aria-label")).toBe("Reset inputs");
    await reset.trigger("click");
    expect(wrapper.emitted("reset-inputs")).toHaveLength(1);
    wrapper.unmount();
  });

  it("plots scan values on their own time grids without changing the live series selection", async () => {
    function scanRun(value: number, time = times): SimulationScanRun {
      return {
        value,
        wallMs: 120,
        result: {
          time,
          compileMs: 50,
          simulationMs: 70,
          series: [
            { ...series, id: series.key, kind: "state" },
            { id: "P", kind: "state", label: "Product", values: new Float64Array([1, 2, 3, 4]) },
            { ...series, id: "reaction", kind: "reaction" },
          ],
        },
      };
    }
    const wrapper = mount(SimulationPanel, {
      props: {
        ...panelProps(),
        result,
        scanControl: {
          id: "k",
          label: "k",
          kind: "parameter",
          value: 2,
          editable: true,
          unit: "per_s",
        },
        scanProgress: { done: 1, total: 3 },
        scanResults: [scanRun(1)],
      },
    });
    expect(wrapper.get('[data-testid="simulation-scan-progress"]').text()).toContain("1 of 3");
    await wrapper.get('[data-testid="simulation-cancel"]').trigger("click");
    expect(wrapper.emitted("cancel")).toHaveLength(1);
    expect(wrapper.find('[data-testid="simulation-play"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="simulation-scan-clear"]').attributes("disabled")).toBe("");
    await wrapper.setProps({
      scanProgress: null,
      scanResults: [scanRun(1), scanRun(2), scanRun(3, new Float64Array([0, 0.1, 10, 25]))],
    });
    expect(wrapper.get('[data-testid="simulation-scan-default"]').text()).toBe("Default 2 per_s");
    const output = wrapper.get('[data-testid="simulation-scan-output"]');
    expect(output.findAll("option").map((option) => option.attributes("value"))).toEqual([
      "substrate",
      "P",
    ]);
    const plot = wrapper.get('[data-testid="simulation-plot"]');
    expect(plot.attributes("aria-label")).toBe("Parameter scan for Substrate");
    expect(plot.get("canvas").attributes("aria-label")).toContain("from 0 to 25 s");
    const toggles = wrapper.findAll('[data-testid="simulation-scan-toggle"]');
    expect(toggles.map((toggle) => toggle.attributes("aria-label"))).toEqual([
      "Show Substrate for k = 1 per_s (below default)",
      "Show Substrate for k = 2 per_s (default)",
      "Show Substrate for k = 3 per_s (above default)",
    ]);
    await toggles[0]!.setValue(false);
    await wrapper.get('[data-testid="simulation-scan-deselect-all"]').trigger("click");
    expect(toggles.every((toggle) => !(toggle.element as HTMLInputElement).checked)).toBe(true);
    await wrapper.get('[data-testid="simulation-scan-select-all"]').trigger("click");
    expect(toggles.every((toggle) => (toggle.element as HTMLInputElement).checked)).toBe(true);
    await toggles[0]!.setValue(false);
    await wrapper.get('[data-testid="simulation-scale-log"]').trigger("click");
    expect(plot.get('[data-testid="simulation-scale-note"]').text()).toContain(
      "4 non-positive samples",
    );
    await output.setValue("P");
    expect(plot.attributes("aria-label")).toBe("Parameter scan for Product");
    expect(plot.get('[data-testid="simulation-scale-note"]').text()).toContain("Units unspecified");
    expect(wrapper.emitted("toggle-series")).toBeUndefined();
    await wrapper.get('[data-testid="simulation-scan-clear"]').trigger("click");
    expect(wrapper.emitted("clear-scan")).toHaveLength(1);
    await wrapper.setProps({ scanControl: null, scanResults: [] });
    expect(wrapper.get('[data-testid="simulation-plot"]').attributes("aria-label")).toBe(
      "Time course",
    );
    expect(
      wrapper.get<HTMLInputElement>('[data-testid="simulation-series-toggle"]').element.checked,
    ).toBe(true);
    wrapper.unmount();
  });
});
