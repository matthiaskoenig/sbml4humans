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
  it("keeps a slider and one exact input in sync with a signed default", async () => {
    const { simulation, wrapper } = mountInput(control);
    const exact = wrapper.get<HTMLInputElement>('[data-testid="simulation-input"]');
    expect(wrapper.findAll('input[type="number"]')).toHaveLength(1);
    expect(exact.element.value).toBe("-2");
    const slider = wrapper.get<HTMLInputElement>('[data-testid="simulation-slider"]');
    await slider.setValue("-1");
    expect(simulation.setOverride).toHaveBeenLastCalledWith("k", -1);
    expect(exact.element.value).toBe("-1");
    expect(wrapper.attributes("data-direction")).toBe("above");
    expect(wrapper.attributes("title")).toContain("Above model default.");

    await exact.setValue("-3.25");
    expect(slider.element.value).toBe("-3.25");
    expect(wrapper.attributes("data-direction")).toBe("below");
    expect(wrapper.attributes("title")).toContain("Below model default.");

    await wrapper.get('[data-testid="simulation-input-reset"]').trigger("click");
    expect(exact.element.value).toBe("-2");
    expect(wrapper.attributes("data-direction")).toBe("default");
    expect(simulation.overrides.value).toEqual({ other: 2 });
    wrapper.unmount();
  });

  it("treats a zero default as a value and an unspecified default as neutral", async () => {
    const zero = mountInput({ ...control, value: 0 });
    await zero.wrapper.get('[data-testid="simulation-slider"]').setValue("-1");
    expect(zero.wrapper.attributes("data-direction")).toBe("below");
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

  it("scans distinct evenly spaced values for a finite initial condition", async () => {
    const { simulation, wrapper } = mountInput({ ...control, kind: "initial" });
    const trigger = wrapper.get('[data-testid="simulation-scan-open"]');
    const popover = wrapper.get('[data-testid="simulation-scan-popover"]');
    expect(trigger.attributes("popovertarget")).toBe(popover.attributes("id"));
    popover.element.dispatchEvent(Object.assign(new Event("beforetoggle"), { newState: "open" }));
    await wrapper.vm.$nextTick();
    const min = popover.get<HTMLInputElement>('[data-testid="simulation-scan-min"]');
    const max = popover.get<HTMLInputElement>('[data-testid="simulation-scan-max"]');
    const count = popover.get('[data-testid="simulation-scan-count"]');
    expect([min.element.value, max.element.value]).toEqual(["-3", "-1"]);

    await count.setValue("10");
    await popover.get("form").trigger("submit");
    expect(popover.get('[role="alert"]').text()).toContain("3 to 9");
    expect(simulation.scanParameter).not.toHaveBeenCalled();

    await count.setValue("3");
    await popover.get("form").trigger("submit");
    expect(simulation.scanParameter).toHaveBeenCalledExactlyOnceWith("k", [-3, -2, -1]);
    expect(simulation.setOverride).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
