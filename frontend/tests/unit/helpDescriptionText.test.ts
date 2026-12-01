import { mount } from "@vue/test-utils";
import { expect, it } from "vitest";
import HelpDescriptionText from "@/components/help/HelpDescriptionText.vue";

it("declares an async rendering error without reflecting it into the DOM", () => {
  const wrapper = mount(HelpDescriptionText, {
    props: { markdown: "Source description.", error: new Error("private error details") },
  });
  expect(wrapper.text()).toContain("Source description.");
  expect(wrapper.text()).toContain("Reload");
  expect(wrapper.attributes("error")).toBeUndefined();
  expect(wrapper.html()).not.toContain("private error details");
});
