import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  });
  it("keeps the panel available if pop-ups are blocked", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const panel = mountPanel();
    await panel.get('[data-testid="workspace-popout-network"]').trigger("click");
    expect(open).toHaveBeenCalledOnce();
    expect(panel.get('[role="alert"]').text()).toContain("Allow pop-ups");
    expect(host.querySelector("canvas")).not.toBeNull();
  });
  it("moves and restores the same content and cleans up its window", async () => {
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
    const panel = mountPanel();
    const canvas = panel.get('[data-testid="graph-content"]').element;
    await panel.get('[data-testid="workspace-popout-network"]').trigger("click");
    await flushPromises();
    expect(doc.querySelector("canvas")).toBe(canvas);
    expect(popup.opener).toBeNull();
    expect(doc.title).toBe("Network · SBML4Humans");
    expect(host.querySelector('[data-testid="workspace-detached-network"]')).not.toBeNull();
    popup.dispatchEvent(new Event("pagehide"));
    await panel.vm.$nextTick();
    expect(host.querySelector("canvas")).toBe(canvas);
    expect(doc.querySelector("canvas")).toBeNull();
  });
});
