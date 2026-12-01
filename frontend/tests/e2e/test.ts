/** All browser tests exercise the same static hash routes and reject application API calls. */
import { test as base, expect } from "@playwright/test";
export { expect };
export type * from "@playwright/test";
export const test = base.extend({
  page: async ({ page, context }, use) => {
    const navigate = page.goto.bind(page);
    page.goto = (url, options) =>
      navigate(url.startsWith("/") && !url.startsWith("/#") ? `/#${url}` : url, options);
    const api: string[] = [];
    await context.route(/https?:\/\/[^/]+\/api(?:\/|\?)/, (route) => {
      const url = new URL(route.request().url());
      if (["localhost", "127.0.0.1"].includes(url.hostname)) {
        api.push(url.pathname);
        return route.abort();
      }
      return route.continue();
    });
    await use(page);
    expect(api, "The static application must never contact an application API").toEqual([]);
  },
});
