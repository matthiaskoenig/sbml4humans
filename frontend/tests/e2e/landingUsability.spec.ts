import { expect, test } from "./test";

test("supports keyboard model-source tabs and names the URL input", async ({ page }) => {
  await page.goto("/");
  const upload = page.getByTestId("home-tab-upload");
  const url = page.getByTestId("home-tab-url");
  const paste = page.getByTestId("home-tab-paste");
  await upload.focus();
  await page.keyboard.press("ArrowRight");
  await expect(url).toBeFocused();
  await expect(url).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox", { name: "Model URL", exact: true })).toBeFocused();
  await url.focus();
  await page.keyboard.press("End");
  await expect(paste).toBeFocused();
  await expect(page.getByTestId("paste-input")).toBeVisible();
  await page.keyboard.press("Home");
  await expect(upload).toBeFocused();
  await expect(page.getByTestId("file-dropzone")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.getByTestId("home-repressilator-link")).toBeVisible();
});
