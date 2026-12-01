import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";

import TableSimulationInput from "@/components/simulation/TableSimulationInput.vue";
import { SimulationKey } from "@/report/simulation";
import type { SimulationControl } from "@/simulation/types";

const control = {
  id: "k",
  pk: "model/Parameter:k",
  label: "k",
  kind: "parameter",
  editable: true,
  value: -2,
} satisfies SimulationControl;

function mountInput(input: SimulationControl) {
  const overrides = ref<Record<string, number>>({ other: 2 });
  const simulation = {
    controlsByPk: ref(new Map([[input.pk!, input]])),
    overrides,
    valuesByPk: ref(new Map<string, { value: number; time: number }>()),
    initialValuesByPk: ref(new Map<string, number>()),
    defaultValuesByPk: ref(new Map<string, number>()),
    scanProgress: ref(null),
    setOverride: vi.fn((id: string, value: number) => {
      overrides.value[id] = value;
    }),
    clearOverride: vi.fn((id: string) => {
      delete overrides.value[id];
    }),
    scanParameter: vi.fn(),
  };
  return {
    simulation,
    wrapper: mount(TableSimulationInput, {
      props: { pk: input.pk!, source: { field: "value", value: input.value ?? undefined } },
      global: { provide: { [SimulationKey as symbol]: simulation } },
    }),
  };
}

describe("TableSimulationInput", () => {
  it("keeps a negative model default visible and only accepts nonnegative overrides", async () => {
    const { simulation, wrapper } = mountInput(control);
    const exact = wrapper.get<HTMLInputElement>('[data-testid="simulation-input"]');
    expect(wrapper.findAll('input[type="number"]')).toHaveLength(1);
    expect(exact.element.value).toBe("-2");
    expect(exact.element.min).toBe("0");
    const slider = wrapper.get<HTMLInputElement>('[data-testid="simulation-slider"]');
    expect(slider.element.min).toBe("0");
    expect(slider.element.value).toBe("0");
    expect(wrapper.attributes("title")).toContain("Model default -2");

    await exact.setValue("-3.25");
    expect(simulation.setOverride).not.toHaveBeenCalled();
    expect(exact.element.value).toBe("-2");

    await slider.setValue("1");
    expect(simulation.setOverride).toHaveBeenLastCalledWith("k", 1);
    expect(exact.element.value).toBe("1");
    expect(wrapper.attributes("data-direction")).toBe("above");

    await exact.setValue("0");
    expect(simulation.setOverride).toHaveBeenLastCalledWith("k", 0);
    expect(slider.element.value).toBe("0");

    await wrapper.get('[data-testid="simulation-input-reset"]').trigger("click");
    expect(exact.element.value).toBe("-2");
    expect(wrapper.attributes("data-direction")).toBe("default");
    expect(simulation.overrides.value).toEqual({ other: 2 });
    wrapper.unmount();
  });

  it("allows an increase from zero and treats an unspecified default as neutral", async () => {
    const zero = mountInput({ ...control, value: 0 });
    const slider = zero.wrapper.get<HTMLInputElement>('[data-testid="simulation-slider"]');
    expect(slider.element.min).toBe("0");
    expect(Number(slider.element.max)).toBeGreaterThan(0);
    await slider.setValue("1");
    expect(zero.wrapper.attributes("data-direction")).toBe("above");
    zero.wrapper.unmount();

    const unset = mountInput({ ...control, value: null });
    const exact = unset.wrapper.get<HTMLInputElement>('[data-testid="simulation-input"]');
    expect(exact.element.value).toBe("");
    await exact.setValue("1");
    expect(unset.wrapper.attributes("data-direction")).toBe("unset");
    const scan = unset.wrapper.get('[data-testid="simulation-scan-open"]');
    expect(scan.attributes("aria-disabled")).toBe("true");
    expect(scan.attributes("title")).toContain("finite model default");
    unset.wrapper.unmount();
  });

  it("shows compact editable values while retaining full precision through edits", async () => {
    const { simulation, wrapper } = mountInput({ ...control, value: 1.234567890123 });
    const exact = wrapper.get<HTMLInputElement>('[data-testid="simulation-input"]');
    expect(exact.element.value).toBe("1.235");
    await exact.trigger("focus");
    expect(exact.element.value).toBe("1.234567890123");
    await exact.trigger("blur");
    expect(exact.element.value).toBe("1.235");
    expect(simulation.setOverride).not.toHaveBeenCalled();

    await exact.trigger("focus");
    exact.element.value = "0.0001234567890123";
    await exact.trigger("keydown", { key: "Enter" });
    expect(exact.element.value).toBe("0.0001234567890123");
    await exact.trigger("blur");
    expect(exact.element.value).toBe("1.235e-4");
    expect(simulation.setOverride).toHaveBeenCalledExactlyOnceWith("k", 0.0001234567890123);

    await exact.trigger("focus");
    expect(exact.element.value).toBe("0.0001234567890123");
    await exact.trigger("blur");
    expect(simulation.overrides.value.k).toBe(0.0001234567890123);
    await wrapper.get<HTMLInputElement>('[data-testid="simulation-slider"]').setValue("1.123456");
    expect(exact.element.value).toBe("1.123");
    expect(simulation.overrides.value.k).toBe(1.123456);
    wrapper.unmount();
  });

  it("shows sampled values for calculated objects without exposing a scan", async () => {
    const { simulation, wrapper } = mountInput({
      ...control,
      editable: false,
      reason: "Defined by an assignment rule",
    });
    const value = wrapper.get('[data-testid="simulation-computed-value"]');
    expect(value.text()).toBe("–");
    expect(wrapper.attributes("title")).toContain("No simulated value available");
    expect(wrapper.find('[data-testid="simulation-scan-open"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="simulation-scan-popover"]').exists()).toBe(false);

    simulation.valuesByPk.value.set(control.pk, { value: -0.000123456789, time: 23.456789 });
    await wrapper.vm.$nextTick();
    expect(value.text()).toBe("-1.235e-4");
    expect(wrapper.attributes("title")).toContain(
      "Simulated value -0.000123456789 at t = 23.456789. Defined by an assignment rule",
    );
    for (const nonfinite of [Infinity, -Infinity, NaN]) {
      simulation.valuesByPk.value.set(control.pk, { value: nonfinite, time: 23.456789 });
      await wrapper.vm.$nextTick();
      expect(value.text()).toBe("–");
    }
    wrapper.unmount();
  });

  it("compares the current calculated initial value with the original default", async () => {
    const { simulation, wrapper } = mountInput({ ...control, kind: "initial", value: null });
    const exact = wrapper.get<HTMLInputElement>('[data-testid="simulation-input"]');
    simulation.defaultValuesByPk.value.set(control.pk, 1);
    simulation.initialValuesByPk.value.set(control.pk, 1.23456);
    await wrapper.vm.$nextTick();
    expect(exact.element.value).toBe("1.235");
    expect(wrapper.attributes("title")).toContain("Model default 1");
    expect(wrapper.attributes("data-direction")).toBe("above");
    expect(
      wrapper.get('[data-testid="simulation-scan-open"]').attributes("aria-disabled"),
    ).toBeUndefined();

    await exact.setValue("0.75");
    simulation.initialValuesByPk.value.set(control.pk, 0.75);
    await wrapper.vm.$nextTick();
    expect(wrapper.attributes("data-direction")).toBe("below");
    expect(simulation.overrides.value.k).toBe(0.75);

    simulation.initialValuesByPk.value.set(control.pk, 1.23456);
    await wrapper.get('[data-testid="simulation-input-reset"]').trigger("click");
    expect(exact.element.value).toBe("1.235");
    expect(wrapper.attributes("data-direction")).toBe("above");
    expect(simulation.overrides.value.k).toBeUndefined();
    wrapper.unmount();
  });

  it.each([0, -2])("scans nonnegative values for an initial condition of %s", async (value) => {
    const { simulation, wrapper } = mountInput({ ...control, kind: "initial", value });
    const trigger = wrapper.get('[data-testid="simulation-scan-open"]');
    const popover = wrapper.get('[data-testid="simulation-scan-popover"]');
    expect(trigger.attributes("popovertarget")).toBe(popover.attributes("id"));
    popover.element.dispatchEvent(Object.assign(new Event("beforetoggle"), { newState: "open" }));
    await wrapper.vm.$nextTick();
    const min = popover.get<HTMLInputElement>('[data-testid="simulation-scan-min"]');
    const max = popover.get<HTMLInputElement>('[data-testid="simulation-scan-max"]');
    const count = popover.get('[data-testid="simulation-scan-count"]');
    expect([min.element.min, max.element.min]).toEqual(["0", "0"]);
    expect([min.element.value, max.element.value]).toEqual(["0", "1"]);

    await min.setValue("-1");
    await popover.get("form").trigger("submit");
    expect(popover.get('[role="alert"]').text()).toContain("nonnegative");
    expect(simulation.scanParameter).not.toHaveBeenCalled();
    await min.setValue("0");

    await count.setValue("10");
    await popover.get("form").trigger("submit");
    expect(popover.get('[role="alert"]').text()).toContain("3 to 9");
    expect(simulation.scanParameter).not.toHaveBeenCalled();

    await count.setValue("3");
    await popover.get("form").trigger("submit");
    expect(simulation.scanParameter).toHaveBeenCalledExactlyOnceWith("k", [0, 0.5, 1]);
    expect(simulation.setOverride).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
