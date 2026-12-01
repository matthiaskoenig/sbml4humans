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

test("loads the captioned simulation video only on play", async ({ page }) => {
  const downloads: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("repressilator-simulation.mp4"))
      downloads.push(request.url());
  });
  await page.goto("/");
  const video = page.getByTestId("simulation-demo");
  await expect(video).toHaveAttribute("preload", "none");
  await expect(video).not.toHaveAttribute("autoplay");
  await expect(video).toHaveJSProperty("paused", true);
  expect(downloads).toEqual([]);
  await video.evaluate((element) => (element as HTMLVideoElement).play());
  await expect(video).toHaveJSProperty("paused", false);
  await expect
    .poll(() => video.evaluate((element) => (element as HTMLVideoElement).currentTime))
    .toBeGreaterThan(0);
  expect(downloads.length).toBeGreaterThan(0);
  await expect
    .poll(() =>
      video.evaluate((element) => (element as HTMLVideoElement).textTracks[0]?.cues?.length ?? 0),
    )
    .toBeGreaterThan(0);
  await video.evaluate((element) => (element as HTMLVideoElement).pause());
  await expect(video).toHaveJSProperty("paused", true);
  await page.getByText("Walkthrough steps", { exact: true }).click();
  await expect(page.getByText("Select LacI protein (PX).", { exact: false })).toBeVisible();
});
