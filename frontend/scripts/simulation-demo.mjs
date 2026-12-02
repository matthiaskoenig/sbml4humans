// Record real browser interactions, then encode the simulation video and short README preview.
// Requires a running static app, Node 26 and ffmpeg. Never substitutes model or solver results.
import { chromium, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { format } from "prettier";

const root = new URL("../../", import.meta.url);
const media = new URL("frontend/public/media/", root);
const gif = new URL("docs/images/repressilator-simulation.gif", root);
const base = process.env.SIMULATION_DEMO_BASE_URL ?? "http://localhost:3456";
const temp = await mkdtemp(`${tmpdir()}/sbml4humans-demo-`);
await mkdir(media, { recursive: true });
await mkdir(new URL("docs/images/", root), { recursive: true });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const browser = await chromium.launch({
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  recordVideo: { dir: temp, size: { width: 1440, height: 900 } },
});
const pageStarted = Date.now();
const page = await context.newPage();
const recording = page.video();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
let start;
let playbackStart;
let duration;
let revision;
const steps = [];
const mark = (text) => steps.push({ start: (Date.now() - start) / 1000, text });
try {
  await page.goto(new URL("#/examples/BIOMD0000000012", base).href);
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 1", { timeout: 60_000 });
  await expect(page.getByTestId("network-status")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("simulation-error")).toHaveCount(0);
  revision = (await page.getByTestId("footer-commit").getAttribute("href"))?.split("/").at(-1);
  await page.mouse.move(0, 0);
  start = Date.now();
  mark("Open the Repressilator. Its ODE preview runs automatically in the browser.");
  await pause(1800);

  mark("Set End to 200 minutes and press Enter to inspect the oscillations.");
  const end = page.getByTestId("simulation-end");
  await end.click();
  await end.fill("200");
  await end.press("Enter");
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 2", { timeout: 60_000 });
  await pause(1800);

  mark("Select LacI protein, PX. Selection highlights its network node, table row and equations.");
  await page.getByTestId("workspace-table-type").selectOption("Species");
  const row = page.locator('tr[data-pk="BIOMD0000000012/Species:PX"]');
  await row.locator("td").first().click();
  await expect(page.getByTestId("inspector-id")).toHaveText("PX");
  await pause(1400);

  mark("Change the initial amount from 0 to 10. The experiment reruns; the source value stays 0.");
  await row.getByTestId("simulation-input").fill("10");
  await row.getByTestId("simulation-input").press("Tab");
  await expect(page.getByTestId("simulation-run-count")).toHaveText("Run 3", { timeout: 60_000 });
  await expect(page.getByTestId("simulation-run")).toHaveAccessibleName("Simulation synchronized");
  await pause(1800);

  mark("Show the three protein curves and map state values and reaction rates onto the network.");
  await page.getByTestId("simulation-deselect-all").click();
  for (const id of ["PX", "PY", "PZ"])
    await page.locator(`[data-testid="simulation-series-toggle"][data-series-key="${id}"]`).check();
  await page.getByTestId("simulation-map-node-sizes").check();
  await page.getByTestId("simulation-map-edge-widths").check();
  if ((await page.getByTestId("simulation-loop").getAttribute("aria-pressed")) === "true")
    await page.getByTestId("simulation-loop").click();
  await page.getByTestId("simulation-speed").selectOption("2");
  await page.mouse.move(0, 0);
  await pause(1600);

  mark("Play the time course. The cursor, live equations and network mappings follow model time.");
  await page.getByTestId("simulation-play").click();
  playbackStart = (Date.now() - start) / 1000;
  await pause(2400);
  await page.screenshot({ path: `${temp}/poster.png` });
  await expect(page.getByTestId("simulation-play")).toHaveAccessibleName("Play time course", {
    timeout: 15_000,
  });
  await pause(1200);
  expect(errors).toEqual([]);
  duration = (Date.now() - start) / 1000;
} finally {
  await context.close();
  await browser.close();
}
const raw = await recording.path();
const trim = (start - pageStarted) / 1000;
const mp4 = fileURLToPath(new URL("repressilator-simulation.mp4", media));
function encode(args) {
  execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    stdio: "inherit",
  });
}
encode([
  "-ss",
  String(trim),
  "-i",
  raw,
  "-t",
  String(duration),
  "-an",
  "-vf",
  "fps=20",
  "-c:v",
  "libx264",
  "-threads",
  "2",
  "-preset",
  "slow",
  "-crf",
  "24",
  "-pix_fmt",
  "yuv420p",
  "-movflags",
  "+faststart",
  mp4,
]);
encode([
  "-i",
  `${temp}/poster.png`,
  "-c:v",
  "libwebp",
  "-quality",
  "85",
  "-frames:v",
  "1",
  fileURLToPath(new URL("repressilator-simulation.webp", media)),
]);
encode([
  "-ss",
  String(playbackStart),
  "-i",
  mp4,
  "-t",
  "4.8",
  "-filter_complex",
  "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=256:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3",
  "-loop",
  "-1",
  fileURLToPath(gif),
]);
const stamp = (seconds) => {
  const ms = Math.max(0, Math.round(seconds * 1000));
  return `${String(Math.floor(ms / 3600000)).padStart(2, "0")}:${String(Math.floor(ms / 60000) % 60).padStart(2, "0")}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
};
await writeFile(
  new URL("repressilator-simulation.vtt", media),
  "WEBVTT\n\n" +
    steps
      .map(
        (step, index) =>
          `${stamp(step.start)} --> ${stamp(steps[index + 1]?.start ?? duration)}\n${step.text}\n`,
      )
      .join("\n"),
);
const model = await readFile(
  new URL("frontend/public/data/models/examples/BIOMD0000000012_urn.xml", root),
);
await writeFile(
  new URL("repressilator-simulation.json", media),
  await format(
    JSON.stringify(
      {
        model: "BIOMD0000000012",
        modelSha256: createHash("sha256").update(model).digest("hex"),
        reportedRevision: revision,
        duration,
        width: 1440,
        height: 900,
        initialPreview: [0, 10],
        experiment: { start: 0, end: 200, PX: 10 },
        gif: { duration: 4.8, framesPerSecond: 10, repeats: false },
        steps,
      },
      null,
      2,
    ),
    { parser: "json" },
  ),
);
console.log(
  `Recorded ${duration.toFixed(1)} s of real simulation, captions, poster and 4.8 s GIF preview.`,
);
