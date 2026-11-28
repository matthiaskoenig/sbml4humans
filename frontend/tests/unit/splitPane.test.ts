import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defineComponent, h, nextTick, ref } from "vue";

import SplitPane from "@/components/layout/SplitPane.vue";

const KEY = "sbml4humans.split.test";

const measure = Element.prototype.getBoundingClientRect;

/** jsdom measures every box as empty, so the size of the container is stated for the tests which
 * need one. */
function measureAs(width: number, height: number): void {
  Element.prototype.getBoundingClientRect = () =>
    ({ width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0 }) as DOMRect;
}

function mountPane(direction: "horizontal" | "vertical", sizedPane: "first" | "second" = "first") {
  return mount(SplitPane, {
    props: { direction, storageKey: "test", initial: 240, min: 160, sizedPane },
  });
}

describe("SplitPane", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    Element.prototype.getBoundingClientRect = measure;
  });

  it("keeps row dividers aligned when either column changes the shared height", async () => {
    measureAs(600, 600);
    const height = ref(240);
    const wrapper = mount(
      defineComponent({
        setup: () => () =>
          h(
            "div",
            ["left", "right"].map((storageKey) =>
              h(SplitPane, {
                direction: "vertical",
                storageKey,
                initial: 240,
                modelValue: height.value,
                "onUpdate:modelValue": (value: number) => {
                  height.value = value;
                },
              }),
            ),
          ),
      }),
    );
    await nextTick();
    const handles = wrapper.findAll("[data-testid=split-handle]");
    await handles[0]!.trigger("keydown", { key: "ArrowDown" });
    expect(handles.map((handle) => handle.attributes("aria-valuenow"))).toEqual(["256", "256"]);
    await handles[1]!.trigger("keydown", { key: "ArrowUp" });
    expect(handles.map((handle) => handle.attributes("aria-valuenow"))).toEqual(["240", "240"]);
    height.value = 320;
    await nextTick();
    expect(handles.map((handle) => handle.attributes("aria-valuenow"))).toEqual(["320", "320"]);
    wrapper.unmount();
  });

  it("keeps a size stored on a wider window inside the container", async () => {
    // the reader dragged the pane to 900 px on a wide screen and opens the page on a narrow one
    localStorage.setItem(KEY, "900");
    measureAs(600, 400);
    const handle = mountPane("horizontal", "second").get("[data-testid=split-handle]");
    await nextTick();
    // the other pane keeps its minimum, and the stored size survives for the wide screen
    expect(handle.attributes("aria-valuenow")).toBe("440");
    expect(localStorage.getItem(KEY)).toBe("900");
  });

  it("gives the window resize the size back which fits again", async () => {
    localStorage.setItem(KEY, "900");
    measureAs(600, 400);
    const handle = mountPane("horizontal", "second").get("[data-testid=split-handle]");
    await nextTick();
    expect(handle.attributes("aria-valuenow")).toBe("440");
    measureAs(1600, 400);
    window.dispatchEvent(new Event("resize"));
    await nextTick();
    expect(handle.attributes("aria-valuenow")).toBe("900");
  });

  it("describes the separator of a horizontal split for assistive technology", () => {
    const handle = mountPane("horizontal").get("[data-testid=split-handle]");
    expect(handle.attributes("role")).toBe("separator");
    expect(handle.attributes("tabindex")).toBe("0");
    expect(handle.attributes("aria-orientation")).toBe("vertical");
    expect(handle.attributes("aria-valuenow")).toBe("240");
  });

  it("resizes with the arrow keys along the split and remembers the size", async () => {
    const handle = mountPane("horizontal").get("[data-testid=split-handle]");
    await handle.trigger("keydown", { key: "ArrowRight" });
    expect(localStorage.getItem(KEY)).toBe("256");
    expect(handle.attributes("aria-valuenow")).toBe("256");
    await handle.trigger("keydown", { key: "ArrowLeft" });
    expect(localStorage.getItem(KEY)).toBe("240");
    await handle.trigger("keydown", { key: "ArrowUp" });
    expect(localStorage.getItem(KEY)).toBe("240");
  });

  it("grows the sized second pane upwards and keeps the minimum", async () => {
    const handle = mountPane("vertical", "second").get("[data-testid=split-handle]");
    expect(handle.attributes("aria-orientation")).toBe("horizontal");
    await handle.trigger("keydown", { key: "ArrowUp" });
    expect(localStorage.getItem(KEY)).toBe("256");
    for (let step = 0; step < 20; step += 1) {
      await handle.trigger("keydown", { key: "ArrowDown" });
    }
    expect(localStorage.getItem(KEY)).toBe("160");
  });

  it.each(["first", "second"] as const)(
    "leaves out the sized %s pane and the separator when it is collapsed",
    (sizedPane) => {
      const other = sizedPane === "first" ? "second" : "first";
      const wrapper = mount(SplitPane, {
        props: {
          direction: "horizontal",
          storageKey: "test",
          initial: 240,
          sizedPane,
          collapsed: true,
        },
        slots: { first: "<p data-testid='first' />", second: "<p data-testid='second' />" },
      });
      expect(wrapper.find(`[data-testid=${sizedPane}]`).exists()).toBe(false);
      expect(wrapper.find("[data-testid=split-handle]").exists()).toBe(false);
      expect(wrapper.get(`[data-testid=${other}]`).element.parentElement?.className).toContain(
        "flex-1",
      );
      wrapper.unmount();
    },
  );

  it.each([
    ["vertical", "first", "height"],
    ["horizontal", "second", "width"],
  ] as const)(
    "keeps the sized pane mounted when the %s split collapses the %s pane to a header",
    async (direction, sizedPane, dimension) => {
      localStorage.setItem(KEY, "312");
      const wrapper = mount(SplitPane, {
        props: { direction, storageKey: "test", initial: 240, sizedPane, collapsedSize: 28 },
        slots: {
          first: "<canvas data-testid='first' />",
          second: "<canvas data-testid='second' />",
        },
      });
      const slot = `[data-testid=${sizedPane}]`;
      const child = wrapper.get(slot).element;
      const pane = child.parentElement!;
      expect(pane.style[dimension]).toBe("312px");

      await wrapper.setProps({ collapsed: true });
      expect(wrapper.get(slot).element).toBe(child);
      expect(pane.style[dimension]).toBe("28px");
      expect(wrapper.find("[data-testid=split-handle]").exists()).toBe(false);
      expect(localStorage.getItem(KEY)).toBe("312");

      await wrapper.setProps({ collapsed: false });
      expect(wrapper.get(slot).element).toBe(child);
      expect(pane.style[dimension]).toBe("312px");
      expect(wrapper.get("[data-testid=split-handle]").attributes("aria-valuenow")).toBe("312");
      wrapper.unmount();
    },
  );
});
