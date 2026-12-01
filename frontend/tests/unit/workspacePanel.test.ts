import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h } from "vue";
import WorkspacePanel from "@/components/layout/WorkspacePanel.vue";

let host: HTMLDivElement;
let wrapper: ReturnType<typeof mount> | null = null;
function mountPanel() {
  return (wrapper = mount(WorkspacePanel, {
    attachTo: host,
    props: { name: "network", title: "Network" },
    slots: { default: '<canvas data-testid="graph-content" />' },
  }));
}
beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  host.remove();
  localStorage.clear();
  vi.restoreAllMocks();
});
describe("WorkspacePanel", () => {
  it("keeps collapsed content mounted", async () => {
    const panel = mountPanel();
    const toggle = panel.get('[data-testid="workspace-collapse-network"]');
    const content = panel.get('[data-testid="graph-content"]');
    const canvas = content.element;
    await toggle.trigger("click");
    expect(panel.emitted("collapse")).toHaveLength(1);
    await panel.setProps({ collapsed: true });
    expect(toggle.attributes("aria-label")).toBe("Expand Network");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(content.element).toBe(canvas);
    expect(content.isVisible()).toBe(false);
    expect(panel.find('[data-testid="workspace-zoom-network"]').exists()).toBe(false);
  });

  it("bounds and remembers each panel's content zoom independently of the heading and other panels", async () => {
    wrapper = mount(
      {
        render: () => [
          h(WorkspacePanel, { name: "details", title: "Details" }, () => h("p", "Details")),
          h(WorkspacePanel, { name: "tables", title: "Tables" }, () => h("p", "Tables")),
        ],
      },
      { attachTo: host },
    );
    const details = wrapper.get('[aria-label="Details panel"]');
    const tables = wrapper.get('[aria-label="Tables panel"]');
    const plus = details.get('[aria-label="Zoom in Details"]');
    const minus = details.get('[aria-label="Zoom out Details"]');
    for (let step = 0; step < 10; step++) await plus.trigger("click");
    expect(details.get("output").text()).toBe("200%");
    expect(plus.attributes("disabled")).toBeDefined();
    expect(details.get("p").element.parentElement?.style.zoom).toBe("2");
    expect(details.get("header").element.style.zoom).toBe("");
    expect(tables.get("output").text()).toBe("100%");

    for (let step = 0; step < 15; step++) await minus.trigger("click");
    expect(details.get("output").text()).toBe("50%");
    expect(minus.attributes("disabled")).toBeDefined();
    wrapper.unmount();
    wrapper = mount(WorkspacePanel, { props: { name: "details", title: "Details" } });
    expect(wrapper.get("output").text()).toBe("50%");
    await wrapper.get('[aria-label="Reset Details zoom"]').trigger("click");
    expect(wrapper.get("output").text()).toBe("100%");
  });

  it("uses only modified wheel events and zoom shortcuts on panel content", async () => {
    wrapper = mount(WorkspacePanel, {
      props: { name: "equations", title: "Equations" },
      slots: { default: '<input aria-label="Equation filter" />' },
    });
    const body = wrapper.get("#workspace-panel-equations-body");
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -10 });
    expect(body.element.dispatchEvent(wheel)).toBe(true);
    const pinch = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -10,
    });
    expect(body.element.dispatchEvent(pinch)).toBe(false);
    await wrapper.vm.$nextTick();
    expect(wrapper.get("output").text()).toBe("110%");

    await wrapper.get("input").trigger("keydown", { ctrlKey: true, key: "0" });
    expect(wrapper.get("output").text()).toBe("110%");
    await body.trigger("keydown", { metaKey: true, key: "-" });
    expect(wrapper.get("output").text()).toBe("100%");
    await body.trigger("keydown", { ctrlKey: true, key: "=" });
    await body.trigger("keydown", { ctrlKey: true, key: "0" });
    expect(wrapper.get("output").text()).toBe("100%");
  });

  it("keeps the panel available if pop-ups are blocked", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const panel = mountPanel();
    await panel.get('[data-testid="workspace-popout-network"]').trigger("click");
    expect(open).toHaveBeenCalledOnce();
    expect(panel.get('[role="alert"]').text()).toContain("Allow pop-ups");
    expect(host.querySelector("canvas")).not.toBeNull();
  });
  it("moves and restores the same zoomed content and cleans up its window", async () => {
    const doc = document.implementation.createHTMLDocument();
    const popup = Object.assign(new EventTarget(), {
      document: doc,
      closed: false,
      focus: vi.fn(),
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        callback(0);
        return 0;
      },
      opener: window,
      close: vi.fn(() => {
        popup.closed = true;
      }),
    });
    vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
    const panel = (wrapper = mount(WorkspacePanel, {
      attachTo: host,
      props: { name: "tables", title: "Tables" },
      slots: { default: "<p>Tables content</p>" },
    }));
    const content = panel.get("p").element;
    await panel.get('[aria-label="Zoom in Tables"]').trigger("click");
    await panel.get('[data-testid="workspace-popout-tables"]').trigger("click");
    await flushPromises();
    expect(doc.querySelector("p")).toBe(content);
    expect(content.parentElement?.style.zoom).toBe("1.1");
    expect(popup.opener).toBeNull();
    expect(doc.title).toBe("Tables · SBML4Humans");
    expect(host.querySelector('[data-testid="workspace-detached-tables"]')).not.toBeNull();
    popup.dispatchEvent(new Event("pagehide"));
    await panel.vm.$nextTick();
    expect(host.querySelector("p")).toBe(content);
    expect(content.parentElement?.style.zoom).toBe("1.1");
    expect(doc.querySelector("p")).toBeNull();
  });
});
