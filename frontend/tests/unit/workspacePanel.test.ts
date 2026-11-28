import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import WorkspacePanel from "@/components/layout/WorkspacePanel.vue";

let host: HTMLDivElement;
let target: HTMLDivElement;
let wrapper: ReturnType<typeof mount> | null = null;

function mountPanel() {
  wrapper = mount(WorkspacePanel, {
    attachTo: host,
    props: { name: "network", title: "Network", target },
    slots: { default: '<canvas data-testid="graph-content" />' },
  });
  return wrapper;
}

beforeEach(() => {
  host = document.createElement("div");
  target = document.createElement("div");
  document.body.append(host, target);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  host.remove();
  target.remove();
});

describe("WorkspacePanel", () => {
  it("labels the collapse control and keeps its body mounted while collapsed", async () => {
    const panel = mountPanel();
    const toggle = panel.get('[data-testid="workspace-collapse-network"]');
    const content = panel.get('[data-testid="graph-content"]');
    const canvas = content.element;
    expect(toggle.attributes("aria-label")).toBe("Collapse Network");
    expect(toggle.attributes("aria-expanded")).toBe("true");
    expect(toggle.attributes("aria-controls")).toBe("workspace-panel-network-body");
    expect(panel.get(`#${toggle.attributes("aria-controls")}`).element.contains(canvas)).toBe(true);

    await toggle.trigger("click");
    expect(panel.emitted("collapse")).toHaveLength(1);
    await panel.setProps({ collapsed: true });
    expect(toggle.attributes("aria-label")).toBe("Expand Network");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(panel.get('[data-testid="graph-content"]').element).toBe(canvas);
    expect(content.isVisible()).toBe(false);

    await toggle.trigger("click");
    expect(panel.emitted("collapse")).toHaveLength(2);
    await panel.setProps({ collapsed: false });
    expect(content.isVisible()).toBe(true);
  });

  it("maximizes and restores the same panel and content in the supplied target", async () => {
    const wrapper = mountPanel();
    const panel = wrapper.get('[data-testid="workspace-panel-network"]').element;
    const canvas = wrapper.get('[data-testid="graph-content"]').element;
    const toggle = wrapper.get<HTMLButtonElement>('[data-testid="workspace-maximize-network"]');
    expect(toggle.attributes("aria-label")).toBe("Maximize Network");
    expect(toggle.attributes("aria-pressed")).toBe("false");
    expect(host.contains(panel)).toBe(true);

    await toggle.trigger("click");
    expect(wrapper.emitted("maximize")).toHaveLength(1);
    await wrapper.setProps({ maximized: true });
    expect(target.contains(panel)).toBe(true);
    expect(panel.querySelector("canvas")).toBe(canvas);
    expect(toggle.attributes("aria-label")).toBe("Restore Network");
    expect(toggle.attributes("aria-pressed")).toBe("true");

    await toggle.trigger("click");
    expect(wrapper.emitted("maximize")).toHaveLength(2);
    await wrapper.setProps({ maximized: false });
    expect(host.contains(panel)).toBe(true);
    expect(target.contains(panel)).toBe(false);
    expect(panel.querySelector("canvas")).toBe(canvas);
  });

  it("marks an inactive panel and its controls as inert until it is active again", async () => {
    const wrapper = mountPanel();
    const panel = wrapper.get('[data-testid="workspace-panel-network"]').element;
    expect(panel.hasAttribute("inert")).toBe(false);
    await wrapper.setProps({ inactive: true });
    expect(panel.hasAttribute("inert")).toBe(true);
    expect(panel.querySelector('[data-testid="workspace-collapse-network"]')).not.toBeNull();
    await wrapper.setProps({ inactive: false });
    expect(panel.hasAttribute("inert")).toBe(false);
  });
});
