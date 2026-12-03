/**
 * End-to-end check of the generated viewer: open the HTML in a real headless
 * browser, drive the UI, and assert Mermaid actually renders an ERD. Exits
 * non-zero on any failure so it can gate CI / the dev loop.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { type BrowserContext, chromium, type Page } from "playwright";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const work = mkdtempSync(join(tmpdir(), "merd-e2e-"));
const dbPath = join(work, "sample.sqlite3");
const outDir = join(work, "erd");
const outHtml = join(outDir, "index.html");
const screenshot = join(root, "test", "tmp", "e2e-screenshot.png");
const hostileSql = join(root, "test", "fixtures", "hostile.sql");
const hostileHtml = join(outDir, "hostile.html");
const PAYLOAD = "</script><img src=x onerror=window.__x=1>";

const EXPECTED_TABLES = ["post_tags", "posts", "tags", "teams", "users"];

function fail(message: string): never {
  console.error(`E2E FAIL: ${message}`);
  rmSync(work, { recursive: true, force: true });
  process.exit(1);
}

function seed(): void {
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE teams (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      team_id INTEGER NOT NULL REFERENCES teams(id),
      manager_id INTEGER REFERENCES users(id),
      email TEXT NOT NULL
    );
    CREATE TABLE posts (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), title TEXT);
    CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE post_tags (
      post_id INTEGER NOT NULL REFERENCES posts(id),
      tag_id INTEGER NOT NULL REFERENCES tags(id),
      PRIMARY KEY (post_id, tag_id)
    );
    CREATE TABLE schema_migrations (version TEXT PRIMARY KEY);
  `);
  db.close();
}

// Table/column names, comments and --title come from the user's database, so a
// value that looks like markup must show up as text and never run or load.
async function checkHostileSchema(context: BrowserContext): Promise<void> {
  execFileSync(
    "node",
    [
      join(root, "dist", "cli.js"),
      "--schema",
      hostileSql,
      "--out",
      hostileHtml,
      "--title",
      PAYLOAD,
    ],
    { stdio: "inherit" },
  );

  const page = await context.newPage();
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
  page.on("request", (r) => {
    if (!/^(file|data):/.test(r.url())) problems.push(`request: ${r.url()}`);
  });
  await page.goto(pathToFileURL(hostileHtml).href);

  const checkboxes = page.locator(".model-list input[type=checkbox]");
  await checkboxes.first().waitFor({ timeout: 15_000 });
  const count = await checkboxes.count();
  if (count !== 2) fail(`hostile schema: expected 2 table checkboxes, found ${count}`);
  // Comments are only drawn when these options are on, so turn both on.
  await page.getByText("Show Column Comment", { exact: false }).first().click();
  await page.getByText("Show Relationship Comment", { exact: false }).first().click();
  for (let i = 0; i < count; i++) await checkboxes.nth(i).click();
  const svg = page.locator("#preview > svg");
  await svg.waitFor({ state: "attached", timeout: 20_000 });

  if ((await page.evaluate(() => (window as { __x?: number }).__x)) !== undefined) {
    fail("hostile schema: an injected onerror handler ran");
  }
  const injected = await page.locator("img[src=x]").count();
  if (injected) fail(`hostile schema: ${injected} injected <img> element(s) in the DOM`);
  if (!((await svg.textContent()) ?? "").includes("posts")) {
    fail("hostile schema: the diagram did not render");
  }
  if (await page.locator('[role="alert"]').count()) {
    fail("hostile schema: a render-error banner is visible");
  }
  if (problems.length) fail(`hostile schema: ${problems.join("\n")}`);
  await page.close();
}

type View = { x: number; y: number; scale: number };

// Reads the diagram's translate/scale from the transform the viewer sets on the zoomed element.
async function readView(page: Page): Promise<View> {
  return page.locator("#preview").evaluate((el) => {
    const t = (el.parentElement as HTMLElement).style.transform;
    const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(t);
    if (!m) throw new Error(`unexpected transform: ${t}`);
    return { x: Number(m[1]), y: Number(m[2]), scale: Number(m[3]) };
  });
}

// Sends a wheel event over the diagram. `legacy` overrides wheelDeltaX/Y, which a
// synthetic WheelEvent derives from delta, to the shape each browser really reports.
async function sendWheel(
  page: Page,
  init: Record<string, unknown>,
  legacy: Record<string, number> | true,
): Promise<boolean> {
  const box = await page.locator("#preview").boundingBox();
  if (!box) throw new Error("no preview box");
  return page.evaluate(
    ({ init, legacy }) => {
      const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
      const w =
        legacy === true ? { wheelDeltaX: -3 * e.deltaX, wheelDeltaY: -3 * e.deltaY } : legacy;
      for (const [k, v] of Object.entries(w)) Object.defineProperty(e, k, { value: v });
      document.querySelector("#preview")?.dispatchEvent(e);
      return e.defaultPrevented;
    },
    { init: { clientX: box.x + 50, clientY: box.y + 50, ...init }, legacy },
  );
}

// Wheel notches as each OS and browser delivers one notch forward (zoom in).
const NOTCHES: [string, Record<string, unknown>, Record<string, number>][] = [
  ["Chrome on a Mac", { deltaY: -4.000244140625 }, { wheelDeltaY: 120 }],
  ["Chrome on a Mac, spun fast", { deltaY: -40.00244140625 }, { wheelDeltaY: 120 }],
  ["Safari on a Mac", { deltaY: -4.000244140625 }, { wheelDeltaY: 12 }],
  ["Chrome on Windows", { deltaY: -100 }, { wheelDeltaY: 120 }],
  ["Firefox", { deltaY: -3, deltaMode: 1 }, {}],
];

async function checkWheelAndTrackpad(page: Page): Promise<void> {
  const reset = async () => {
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await page.locator("#preview > svg").waitFor({ state: "attached", timeout: 20_000 });
  };
  await reset();
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

  // Every kind of mouse wheel zooms by the same factor per notch, and a notch back undoes it.
  const ratios: number[] = [];
  for (const [what, init, legacy] of NOTCHES) {
    const before = await readView(page);
    if (!(await sendWheel(page, init, legacy))) fail(`${what}: a wheel notch was not handled`);
    const after = await readView(page);
    ratios.push(after.scale / before.scale);
    const back = { ...init, deltaY: -(init.deltaY as number) };
    const backLegacy = Object.fromEntries(Object.entries(legacy).map(([k, v]) => [k, -v]));
    await sendWheel(page, back, backLegacy);
    if (!near((await readView(page)).scale, before.scale))
      fail(`${what}: a notch back did not undo the zoom`);
  }
  if (!(ratios[0] > 1.05 && ratios[0] < 1.25))
    fail(`one wheel notch scaled by ${ratios[0]} (expected about 1.14)`);
  ratios.forEach((r, i) => {
    if (!near(r, ratios[0]))
      fail(`${NOTCHES[i][0]}: a notch scaled by ${r}, not the same ${ratios[0]} as the others`);
  });

  // Two-finger scroll moves the diagram by the finger distance and does not zoom.
  const a = await readView(page);
  if (!(await sendWheel(page, { deltaX: 12, deltaY: 30 }, true)))
    fail("two-finger scroll was not handled");
  const b = await readView(page);
  if (!near(b.scale, a.scale) || !near(b.x, a.x - 12) || !near(b.y, a.y - 30)) {
    fail(`two-finger scroll should move by (-12, -30) without zooming: ${JSON.stringify([a, b])}`);
  }

  // Pinch (ctrlKey wheel) zooms, in when the fingers spread; Safari's gesture events do too.
  await sendWheel(page, { deltaY: -10, ctrlKey: true }, true);
  const c = await readView(page);
  if (!(c.scale > b.scale)) fail("spreading the fingers did not zoom in");
  const box = await page.locator("#preview").boundingBox();
  if (!box) fail("no preview box");
  const gestures = await page.evaluate(
    ({ x, y }) => {
      // (no named inner function: tsx would wrap it in a helper that does not exist in the page)
      return (
        [
          ["gesturestart", 1],
          ["gesturechange", 1.25],
          ["gesturechange", 2],
        ] as [string, number][]
      ).map(([type, scale]) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        for (const [k, v] of Object.entries({ scale, clientX: x, clientY: y })) {
          Object.defineProperty(e, k, { value: v });
        }
        document.querySelector("#preview")?.dispatchEvent(e);
        return e.defaultPrevented;
      });
    },
    { x: (box?.x ?? 0) + 50, y: (box?.y ?? 0) + 50 },
  );
  if (gestures.some((p) => !p))
    fail("Safari pinch gestures were not stopped from zooming the page");
  const d = await readView(page);
  if (!near(d.scale / c.scale, 2)) fail(`a pinch to 2x scaled by ${d.scale / c.scale}`);

  // Switching two-finger scroll to zoom makes it zoom instead, and the choice survives a reload.
  await page.getByRole("button", { name: "Zoom", exact: true }).first().click();
  const e0 = await readView(page);
  await sendWheel(page, { deltaY: -30 }, true);
  const e1 = await readView(page);
  if (!(e1.scale > e0.scale)) fail("two-finger scroll did not zoom after switching to zoom");
  await page.reload();
  await page.locator("#preview > svg").waitFor({ state: "attached", timeout: 20_000 });
  const mode = await page.locator('button[aria-pressed="true"]').allTextContents();
  if (!mode.includes("Zoom"))
    fail(`the two-finger scroll choice was not remembered: ${mode.join(",")}`);
  await page.evaluate(() => window.localStorage.clear());
}

async function main(): Promise<void> {
  mkdirSync(join(root, "test", "tmp"), { recursive: true });
  seed();
  execFileSync("node", [join(root, "dist", "cli.js"), "--db", dbPath, "--out", outHtml], {
    stdio: "inherit",
  });

  const browser = await chromium.launch();
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
    acceptDownloads: true,
  });
  const page = await context.newPage();

  const consoleErrors: string[] = [];
  page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(`console.error: ${m.text()}`);
  });

  // Only the file itself and inline data: URLs may be fetched; anything else
  // means the viewer reaches out to the network.
  const outsideRequests: string[] = [];
  page.on("request", (r) => {
    if (!/^(file|data):/.test(r.url())) outsideRequests.push(r.url());
  });

  await page.goto(pathToFileURL(outHtml).href);

  // 1. Schema injected; schema_migrations excluded by the default ignore list.
  const checkboxes = page.locator(".model-list input[type=checkbox]");
  await checkboxes.first().waitFor({ timeout: 15_000 });
  const count = await checkboxes.count();
  if (count !== EXPECTED_TABLES.length) {
    fail(`expected ${EXPECTED_TABLES.length} table checkboxes, found ${count}`);
  }

  // 2. Select every table and wait for Mermaid to render an SVG.
  for (let i = 0; i < count; i++) await checkboxes.nth(i).click();
  const svg = page.locator("#preview > svg");
  await svg.waitFor({ state: "attached", timeout: 20_000 });

  const svgText = (await svg.textContent()) ?? "";
  for (const table of EXPECTED_TABLES) {
    if (!svgText.includes(table)) fail(`rendered SVG is missing entity "${table}"`);
  }

  // 3. Render error banner must not be showing.
  if (await page.locator('[role="alert"]').count()) {
    fail("a render-error banner is visible");
  }

  if (outsideRequests.length) {
    fail(`the viewer made requests outside file:/data::\n${outsideRequests.join("\n")}`);
  }

  await page.screenshot({ path: screenshot, fullPage: true });

  // 4. Copy-as-Markdown puts a fenced mermaid block on the clipboard.
  await page.getByText("Copy Markdown Code", { exact: false }).first().click();
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  if (!clip.startsWith("```mermaid") || !clip.includes("erDiagram")) {
    fail(`clipboard did not contain a mermaid markdown block:\n${clip.slice(0, 80)}`);
  }

  // 5. PNG export triggers a real download.
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 15_000 }),
    page.getByText("Download PNG File", { exact: false }).first().click(),
  ]);
  const pngPath = join(work, "erd.png");
  await download.saveAs(pngPath);
  if (statSync(pngPath).size < 100) fail("exported PNG is empty");

  // 6. Mouse wheel, two-finger scroll and pinch.
  await checkWheelAndTrackpad(page);

  if (consoleErrors.length) fail(`browser reported errors:\n${consoleErrors.join("\n")}`);

  await checkHostileSchema(context);

  await browser.close();
  rmSync(work, { recursive: true, force: true });
  console.log(
    `E2E PASS: ${count} tables rendered, markdown copy + PNG export verified, no outside requests, hostile schema inert.`,
  );
  console.log(`Screenshot: ${screenshot}`);
}

main().catch((e) => fail(e instanceof Error ? (e.stack ?? e.message) : String(e)));
