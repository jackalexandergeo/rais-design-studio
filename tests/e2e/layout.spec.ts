import { test, expect, devices, type Page } from "@playwright/test";
import { readdirSync } from "node:fs";

// Core assertions that must hold at every viewport size.
// If any of these fail on resize, layout has regressed.

// Projects in apps/web/content/projects (local-only test fixtures are not listed on the home page).
const N = readdirSync("apps/web/content/projects").filter((f) => f.endsWith(".json") && !f.startsWith("local-")).length;
const DRAWN = ["villa-azul", "capilla-del-alba", "tres-volumenes"]; // no model yet: the page shows the drawing

async function assertNoHorizontalOverflow(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, "page should not scroll horizontally").toBeLessThanOrEqual(clientWidth + 1);
}

test.describe("home page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/");
  });

  test("renders the hero statement without overflow", async ({ page }) => {
    const hero = page.getByRole("heading", { level: 1 });
    await expect(hero).toBeVisible();
    await expect(hero).toContainText("The leader in design");
    await assertNoHorizontalOverflow(page);
  });

  test("renders every project preview", async ({ page }) => {
    // Each project row has an h2 title beside its image.
    const titles = page.locator("h2");
    await expect(titles).toHaveCount(N + 2); // projects + contact + about
    const projectLinks = page.locator('a[href^="/project/"]');
    await expect(projectLinks).toHaveCount(N);
    for (let i = 0; i < N; i++) {
      await projectLinks.nth(i).scrollIntoViewIfNeeded();
      await expect(projectLinks.nth(i)).toBeVisible();
    }
    await assertNoHorizontalOverflow(page);
  });

  test("contact + about sections render after the projects", async ({ page }) => {
    await page.locator("#contact").scrollIntoViewIfNeeded();
    await expect(page.locator("#contact")).toBeVisible();
    await expect(page.locator("#contact").getByRole("heading", { name: "Contact" })).toBeVisible();

    await page.locator("#about").scrollIntoViewIfNeeded();
    await expect(page.locator("#about")).toBeVisible();
    await expect(page.getByText("Farhan Ali Barmare").first()).toBeVisible();
    await assertNoHorizontalOverflow(page);
  });

  test("header lists Works / Contact / About in order, visible without a menu", async ({ page }) => {
    const links = page.getByRole("navigation", { name: "Site" }).getByRole("link");
    await expect(links).toHaveCount(3);
    await expect(links.nth(0)).toHaveText("Works");
    await expect(links.nth(1)).toHaveText("Contact");
    await expect(links.nth(2)).toHaveText("About");
    for (let i = 0; i < 3; i++) await expect(links.nth(i)).toBeVisible(); // incl. iPhone width: no hamburger
    await expect(links.nth(0)).toHaveAttribute("aria-current", "page");
    await assertNoHorizontalOverflow(page);
  });

  test("header aligns with page content edges", async ({ page }) => {
    // Regression: header used a narrower container, so the emblem sat inset from
    // the hero statement and the nav inset from the content's right edge.
    const emblem = await page.getByLabel("Rais Design Studio — top").boundingBox();
    const hero = await page.getByRole("heading", { level: 1 }).boundingBox();
    expect(Math.abs(emblem!.x - hero!.x)).toBeLessThanOrEqual(2);

    const about = await page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "About" }).boundingBox();
    const row = await page.locator('section a[href^="/project/"]').nth(1).boundingBox();
    expect(Math.abs(about!.x + about!.width - (row!.x + row!.width))).toBeLessThanOrEqual(6);
  });

  test("full sections take at least the viewport height", async ({ page, viewport }) => {
    if (!viewport) return;
    const sections = ["#top", "#contact", "#about"];
    for (const id of sections) {
      const box = await page.locator(id).boundingBox();
      expect(box, `${id} should have a bounding box`).not.toBeNull();
      // Allow small rounding variance.
      expect(box!.height).toBeGreaterThanOrEqual(viewport.height - 2);
    }
  });
});

test.describe("project page", () => {
  // Design rule for project pages: the title and one sentence; no metadata strip, no labelled links.
  test("shows the title and the description only, without overflow", async ({ page }) => {
    await page.goto("/project/villa-azul/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Villa Azul");
    await expect(page.getByText("A house should not be a monument to its architect.")).toBeVisible();
    await expect(page.locator("article")).not.toContainText("·");
    await expect(page.locator("article a")).toHaveCount(0); // no model yet: nothing to walk into
    await assertNoHorizontalOverflow(page);
  });

  test("fits one screen: no vertical scroll", async ({ page }) => {
    for (const slug of [...DRAWN, "sample-house"]) {
      await page.goto(`/project/${slug}/`);
      const { scrollHeight, clientHeight } = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        clientHeight: document.documentElement.clientHeight,
      }));
      expect(scrollHeight, `${slug} should not scroll`).toBeLessThanOrEqual(clientHeight + 1);
    }
  });

  // Regression: the hero stretched taller than the 16:9 render (empty dark slab).
  test("hero is never taller than 16:9 and the render fills it", async ({ page }) => {
    await page.goto("/project/villa-azul/");
    const hero = page.locator("article > div").first();
    const box = (await hero.boundingBox())!;
    const svg = (await hero.locator("svg").boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(box.width * 0.5625 + 1); // landscape too: tall hero looked off
    expect(svg.height).toBeGreaterThanOrEqual(box.height - 1);
  });
});

// Font lives in one place (app/fonts.ts → --font-text). Catch any text that bypasses it.
test("all text uses the site font or the mono label font", async ({ page }) => {
  for (const url of ["/", "/project/villa-azul/", "/project/sample-house/"]) {
    await page.goto(url);
    const stray = await page.evaluate(() => {
      const body = getComputedStyle(document.body).fontFamily;
      const mono = getComputedStyle(document.querySelector(".font-mono") ?? document.body).fontFamily;
      const bad = new Set<string>();
      for (const el of Array.from(document.querySelectorAll("body *"))) {
        const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent!.trim());
        const f = getComputedStyle(el).fontFamily;
        if (hasText && f !== body && f !== mono) bad.add(`${el.tagName}: ${f}`);
      }
      return [...bad];
    });
    expect(stray, url).toEqual([]);
  }
});

// Regression: renders were sized by width only, so they overflowed/underfilled their box
// (home cards cropped the house on iPhone; menu preview showed an empty dark slab).
test("every render fills its box", async ({ page }) => {
  await page.goto("/");
  const gaps = await page.evaluate(() =>
    Array.from(document.querySelectorAll("section a[href^='/project/'] :is(svg, img)")).map((svg) => {
      const s = svg.getBoundingClientRect(), b = svg.parentElement!.getBoundingClientRect();
      return Math.abs(s.height - b.height) + Math.abs(s.width - b.width);
    })
  );
  expect(gaps.length).toBe(N);
  for (const g of gaps) expect(g).toBeLessThanOrEqual(2);
});

test.describe("works rows + touch menu", () => {
  // Regression: titles sat on top of the image and collided with the drawing on phones.
  test("each work's title sits outside its image", async ({ page }) => {
    await page.goto("/");
    const rows = page.locator('#works a[href^="/project/"]');
    await expect(rows).toHaveCount(N);
    for (let i = 0; i < N; i++) {
      const t = (await rows.nth(i).locator("h2").boundingBox())!;
      const img = (await rows.nth(i).locator("svg, img").first().boundingBox())!;
      const overlap = t.x < img.x + img.width && img.x < t.x + t.width && t.y < img.y + img.height && img.y < t.y + t.height;
      expect(overlap, `row ${i}`).toBe(false);
    }
  });

});


// Regression: after clicking About, the section started ~5px below the header (two lines, offset).
test("nav jump puts About right at the header's bottom edge", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "About" }).click();
  await expect(page).toHaveURL(/#about$/);
  await page.waitForTimeout(1200); // smooth scroll
  const { headerBottom, aboutTop } = await page.evaluate(() => ({
    headerBottom: document.querySelector("header > div")!.getBoundingClientRect().bottom,
    aboutTop: document.querySelector("#about")!.getBoundingClientRect().top,
  }));
  expect(Math.abs(aboutTop - headerBottom)).toBeLessThanOrEqual(1);
});

test("footer: copyright, Instagram and a working Privacy link", async ({ page }) => {
  await page.goto("/");
  const footer = page.locator("footer");
  await expect(footer).toContainText("© 2026 Rais Design Studio");
  await expect(footer.getByRole("link", { name: "Instagram" })).toHaveAttribute("href", "https://instagram.com/rais.designstudio");
  await footer.getByRole("link", { name: "Privacy" }).click();
  await expect(page).toHaveURL(/\/privacy\/$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Privacy");
  await assertNoHorizontalOverflow(page);
});

test("header links disappear on scroll (logo stays), return on hover and at the top", async ({ page, isMobile }) => {
  await page.goto("/");
  if (!isMobile) await page.mouse.move(700, 600); // the pointer starts at (0,0), i.e. over the header
  const nav = page.getByRole("navigation", { name: "Site" });
  const logo = page.getByLabel("Rais Design Studio — top");
  const op = (l: typeof nav) => l.evaluate((el) => Number(getComputedStyle(el).opacity));
  await expect.poll(() => op(nav)).toBe(1);
  await page.evaluate(() => scrollTo(0, 800));
  await expect.poll(() => op(nav)).toBe(0);
  expect(await op(logo)).toBe(1);
  const name = page.locator("[data-studio-name]"); // the studio's name leaves with the links; only the mark stays
  if (await name.isVisible()) await expect.poll(() => op(name)).toBe(0);
  if (!isMobile) {
    await page.locator("header").hover();
    await expect.poll(() => op(nav)).toBe(1);
    await page.mouse.move(700, 600);
  }
  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(() => op(nav)).toBe(1);
});

// Regression: on real touch phones a tap "sticks" as hover, so the links never disappeared.
test.describe("touch phone", () => {
  const { defaultBrowserType: _, ...iphone } = devices["iPhone 13"];
  test.use(iphone);
  test("header links disappear on scroll on an iPhone", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Site" });
    await page.evaluate(() => scrollTo(0, 1000));
    await expect.poll(() => nav.evaluate((el) => Number(getComputedStyle(el).opacity))).toBe(0);
    // hidden links must not catch taps either
    expect(await nav.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  });
});
