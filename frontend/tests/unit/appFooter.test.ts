import { mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";

import AppFooter from "@/components/layout/AppFooter.vue";
import { DOCS_URL } from "@/docs";

// the version and the commit are injected at build time, the tests set them instead
const build = vi.hoisted(() => ({
  APP_VERSION: "1.2.3",
  APP_COMMIT: "",
  SBML4HUMANS_CORE_VERSION: "4.5.6",
  SBMLSIM_CORE_VERSION: "7.8.9",
}));
vi.mock("@/build", () => build);

const COMMIT = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c";

describe("AppFooter", () => {
  beforeEach(() => {
    build.APP_VERSION = "1.2.3";
    build.APP_COMMIT = COMMIT;
  });

  it("names the version and links the commit the build was made from", () => {
    const wrapper = mount(AppFooter);
    expect(wrapper.get("[data-testid=app-footer]").text()).toContain("SBML4Humans 1.2.3");
    // the version is the link to its release, whose body are the release notes
    const release = wrapper.get("[data-testid=footer-release]");
    expect(release.text()).toBe("1.2.3");
    expect(release.attributes("href")).toBe(
      "https://github.com/matthiaskoenig/sbml4humans/releases/tag/1.2.3",
    );
    const commit = wrapper.get("[data-testid=footer-commit]");
    expect(commit.text()).toBe("0f1e2d3");
    expect(commit.attributes("href")).toBe(
      `https://github.com/matthiaskoenig/sbml4humans/commit/${COMMIT}`,
    );
  });

  it("shows the version alone when the build knows no commit", () => {
    build.APP_COMMIT = "";
    const wrapper = mount(AppFooter);
    expect(wrapper.get("[data-testid=app-footer]").text()).toContain("SBML4Humans 1.2.3");
    expect(wrapper.find("[data-testid=footer-commit]").exists()).toBe(false);
    expect(wrapper.get("[data-testid=footer-privacy]").attributes("href")).toBe(
      "https://github.com/matthiaskoenig/sbml4humans/blob/1.2.3/frontend/privacy_notice.md",
    );
  });

  it.each([
    [
      "full",
      {},
      "SBML4Humans 1.2.3 (0f1e2d3), built with sbml4humans-core 4.5.6 and sbmlsim-core 7.8.9, is developed on GitHub",
    ],
    [
      "compact",
      { dense: true, compact: true },
      "SBML4Humans 1.2.3 · 0f1e2d3 · built with sbml4humans-core 4.5.6, sbmlsim-core 7.8.9",
    ],
  ])("links the libraries the %s footer is built with and their releases", (_, props, text) => {
    const wrapper = mount(AppFooter, { props });
    expect(wrapper.get("[data-testid=app-footer]").text()).toContain(text);
    // sbml4humans-core has no documentation of its own, so its name links the repository
    const core = wrapper.get("[data-testid=footer-sbml4humans-core]");
    expect(core.text()).toBe("sbml4humans-core");
    expect(core.attributes("href")).toBe("https://github.com/matthiaskoenig/sbml4humans-core");
    // its releases are tagged without a `v`
    const coreRelease = wrapper.get("[data-testid=footer-sbml4humans-core-release]");
    expect(coreRelease.text()).toBe("4.5.6");
    expect(coreRelease.attributes("href")).toBe(
      "https://github.com/matthiaskoenig/sbml4humans-core/releases/tag/4.5.6",
    );
    const sim = wrapper.get("[data-testid=footer-sbmlsim-core]");
    expect(sim.text()).toBe("sbmlsim-core");
    expect(sim.attributes("href")).toBe("https://matthiaskoenig.github.io/sbmlsim-core/");
    const simRelease = wrapper.get("[data-testid=footer-sbmlsim-core-release]");
    expect(simRelease.text()).toBe("7.8.9");
    expect(simRelease.attributes("href")).toBe(
      "https://github.com/matthiaskoenig/sbmlsim-core/releases/tag/v7.8.9",
    );
  });

  it("cites the concept DOI and the citation of the documentation", () => {
    const wrapper = mount(AppFooter);
    expect(wrapper.get("[data-testid=footer-doi]").attributes("href")).toBe(
      "https://doi.org/10.5281/zenodo.22827237",
    );
    expect(wrapper.get("[data-testid=footer-cite]").attributes("href")).toBe(
      `${DOCS_URL}#how-to-cite`,
    );
  });

  it("links the repository, the documentation, the lab and the privacy notice", () => {
    const wrapper = mount(AppFooter);
    expect(wrapper.get("[data-testid=footer-github]").attributes("href")).toBe(
      "https://github.com/matthiaskoenig/sbml4humans",
    );
    expect(wrapper.get("[data-testid=footer-docs]").attributes("href")).toBe(DOCS_URL);
    expect(wrapper.get("[data-testid=footer-lab]").attributes("href")).toBe(
      "https://livermetabolism.com",
    );
    expect(wrapper.get("[data-testid=footer-privacy]").attributes("href")).toBe(
      `https://github.com/matthiaskoenig/sbml4humans/blob/${COMMIT}/frontend/privacy_notice.md`,
    );
    expect(wrapper.get("[data-testid=app-footer]").text()).toContain("© 2021-2026 Matthias König");
  });
});
