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
  // Design rule for project pages: the title and the facts (when, where, what kind), unlabelled, centred beside the image.
  test("shows the title and the facts only, centred to the right of the image, without overflow", async ({ page }) => {
    await page.goto("/project/villa-azul/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Villa Azul");
    await expect(page.locator("[data-facts] li")).toHaveText(["2026", "Cadiz, ES", "Residence"]);
    await expect(page.getByText("A house should not be a monument to its architect.")).toHaveCount(0);
    const vp = page.viewportSize()!;
    if (vp.width > vp.height) {
      const hero = (await page.locator("article > div").first().boundingBox())!;
      const text = (await page.locator("article > div").nth(1).boundingBox())!;
      expect(text.x, "to the right of the image").toBeGreaterThanOrEqual(hero.x + hero.width);
      expect(Math.abs(text.y + text.height / 2 - (hero.y + hero.height / 2)), "level with the image's middle").toBeLessThanOrEqual(2);
      const space = vp.width - (hero.x + hero.width);
      expect(Math.abs(text.x + text.width / 2 - (hero.x + hero.width + space / 2)), "centred in the space beside it").toBeLessThanOrEqual(space * 0.12);
    }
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
    await expect(page.locator('#works a[href$="/project/villa-azul/"] [data-facts] li')).toHaveText(["2026", "Cadiz, ES", "Residence"]);
    if (page.viewportSize()!.width >= 768) {
      // to the right of the image: level with its middle, flush with the page's right edge like the header's sections
      const row = rows.first();
      const img = (await row.locator("> div").first().boundingBox())!, text = (await row.locator("> div").nth(1).boundingBox())!;
      const title = (await row.locator("h2").boundingBox())!;
      const about = (await page.getByRole("navigation", { name: "Site" }).getByRole("link", { name: "About" }).boundingBox())!;
      expect(Math.abs(text.y + text.height / 2 - (img.y + img.height / 2))).toBeLessThanOrEqual(2);
      expect(text.x).toBeGreaterThanOrEqual(img.x + img.width);
      expect(Math.abs(title.x + title.width - (about.x + about.width))).toBeLessThanOrEqual(6);
      const slug = (await row.getAttribute("href"))!.split("/").at(-2);
      // the image, the name and the facts are paired with the project page for the transition
      expect(await row.evaluate((a) => [...a.querySelectorAll<HTMLElement>("[style*=view-transition-name]")].map((e) => e.style.viewTransitionName))).toEqual(["p-", "t-", "f-"].map((k) => k + slug));
    }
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

// At the top: plain links, no button. Scrolled: the links gather into a three-line button, which opens a small
// panel that hangs from the bar. Nothing may dim or cover the page.
test("header: sections at the top, gone on scroll, back with the ink on hover; it never covers the page", async ({ page }) => {
  await page.goto("/");
  const header = page.locator("header");
  const nav = page.getByRole("navigation", { name: "Site" });
  const logo = page.getByLabel("Rais Design Studio — top");
  const ink = page.locator("header [data-ink]");
  const op = (l: typeof nav) => l.evaluate((el) => Number(getComputedStyle(el).opacity));
  const alpha = () => header.evaluate((el) => Number(getComputedStyle(el).backgroundColor.match(/[\d.]+/g)![3] ?? 1));
  const vp = page.viewportSize()!;
  await page.mouse.move(vp.width * 0.5, vp.height * 0.7); // the pointer starts on the page, not on the bar

  await expect(nav.getByRole("link")).toHaveText(["Works", "Contact", "About"]);
  await expect.poll(() => op(nav)).toBe(1);
  expect(await alpha(), "solid at the top").toBe(1);
  await expect(header.getByRole("button"), "no menu button: the sections are the menu").toHaveCount(0);

  await page.evaluate(() => scrollTo(0, 800));
  await expect.poll(() => op(nav)).toBe(0);
  expect(await op(logo)).toBe(1);
  const name = page.locator("[data-studio-name]"); // the studio's name leaves with the sections; only the mark stays
  if (await name.isVisible()) await expect.poll(() => op(name)).toBe(0);
  await expect.poll(alpha, "a little of the page shows through once scrolled").toBeLessThan(1);
  expect(await alpha()).toBeGreaterThan(0.5);

  if (await page.evaluate(() => matchMedia("(hover: hover)").matches)) {
    // pointing at the bar: the ink spreads from the pointer and the sections come back
    await page.mouse.move(vp.width * 0.5, 30);
    await expect.poll(() => op(nav)).toBe(1);
    await expect.poll(() => op(ink)).toBeGreaterThan(0.5);
    const inked = () => ink.evaluate((c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(4, c.height - 4, 1, 1).data[3]);
    await expect.poll(inked, "the ink reaches the far corner").toBe(255);
    // no backdrop: the middle of the page still belongs to the page
    expect(await page.evaluate(([x, y]) => !document.elementFromPoint(x, y)?.closest("header"), [vp.width * 0.2, vp.height * 0.7])).toBe(true);
    await assertNoHorizontalOverflow(page);

    // choosing a section keeps the bar as it is while the pointer is still on it
    await nav.getByRole("link", { name: "Contact" }).click();
    await expect(page).toHaveURL(/#contact$/);
    await page.waitForTimeout(1200); // smooth scroll
    expect(await op(nav)).toBe(1);
    expect(await op(ink)).toBeGreaterThan(0.5);

    await page.mouse.move(vp.width * 0.5, vp.height * 0.7); // leaving fades it all away
    await expect.poll(() => op(ink)).toBe(0);
    await expect.poll(() => op(nav)).toBe(0);

    // keyboard: tabbing into the bar brings it up, Escape lets go
    await page.keyboard.press("Tab");
    if (await header.evaluate((el) => el.contains(document.activeElement))) {
      await expect.poll(() => op(nav)).toBe(1);
      await page.keyboard.press("Escape");
      await expect.poll(() => op(nav)).toBe(0);
    }
  }

  await page.evaluate(() => scrollTo(0, 0));
  await expect.poll(() => op(nav)).toBe(1);
  await expect.poll(alpha).toBe(1);
});

// Regression: on real touch phones a tap "sticks" as hover, so the links never disappeared.
test.describe("touch phone", () => {
  const { defaultBrowserType: _, ...iphone } = devices["iPhone 13"];
  test.use(iphone);
  test("sections leave on scroll down and return on scroll up on an iPhone", async ({ page }) => {
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Site" });
    const op = () => nav.evaluate((el) => Number(getComputedStyle(el).opacity));
    await page.evaluate(() => scrollTo(0, 1000));
    await expect.poll(op).toBe(0);
    // hidden links must not catch taps either
    expect(await nav.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
    await page.evaluate(() => scrollTo(0, 900)); // any scroll up brings them back: there is no hover on a phone
    await expect.poll(op).toBe(1);
    await nav.getByRole("link", { name: "About" }).tap();
    await expect(page).toHaveURL(/#about$/);
    await assertNoHorizontalOverflow(page);
  });
});

test("Back from a project returns to the same place in the works list", async ({ page }) => {
  await page.goto("/");
  const row = page.locator('#works a[href^="/project/"]').nth(2);
  await row.evaluate((el) => scrollTo({ top: el.getBoundingClientRect().top + scrollY - 140, behavior: "instant" }));
  const before = await page.evaluate(() => Math.round(scrollY));
  expect(before).toBeGreaterThan(500);
  const box = (await row.locator("h2").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // a plain click: locator.click() would scroll first
  await expect(page).toHaveURL(/\/project\//);
  await page.goBack();
  await expect.poll(() => page.evaluate(() => Math.round(scrollY))).toBe(before);
});

// Opening a project and coming Back each play the cross-page move, every time. Each arriving page records, as it is
// revealed, whether the browser carried a view transition over, which layers it animated and whether it ran to the end.
test("project ↔ home: the move plays forwards and Back, three rounds running, and Back lands where the click was", async ({ page }) => {
  await page.addInitScript(() => {
    addEventListener("pagereveal", (e) => {
      const read = () => JSON.parse(sessionStorage.getItem("vt") || "[]");
      const i = read().length;
      const put = (o: object) => { const l = read(); l[i] = { ...l[i], ...o }; sessionStorage.setItem("vt", JSON.stringify(l)); };
      const vt = (e as any).viewTransition;
      put({ path: location.pathname, state: vt ? "started" : "none" });
      if (!vt) return;
      vt.ready.then(
        () => {
          const anims = document.getAnimations().map((a) => `${(a.effect as KeyframeEffect).pseudoElement} ${(a as CSSAnimation).animationName}`);
          const groups: Record<string, string[]> = {};
          for (const n of new Set(anims.map((a) => a.match(/^::view-transition-group\((.*?)\)/)?.[1]).filter(Boolean) as string[])) {
            const c = getComputedStyle(document.documentElement, `::view-transition-group(${n})`);
            groups[n] = [c.zIndex, c.animationDuration, c.animationDelay, c.animationTimingFunction];
          }
          put({ anims, groups });
        },
        () => put({ state: "skipped" }));
      vt.finished.then(() => put({ finished: true }));
    });
  });
  await page.goto("/");
  test.skip(!(await page.evaluate(() => "onpagereveal" in window && "CSSViewTransitionRule" in window)), "this browser has no cross-page view transitions");
  const reveals = () => page.evaluate(() => JSON.parse(sessionStorage.getItem("vt") || "[]"));
  // the reveal at `index` was a transition that paired the project's three elements and the header, and ran to the end
  const played = async (index: number, path: RegExp, slug: string, what: string) => {
    await expect.poll(async () => (await reveals())[index]?.finished, { message: `${what}: the view transition ran to the end` }).toBe(true);
    const r = (await reveals())[index];
    expect(r.path, what).toMatch(path);
    expect(r.state, `${what}: not skipped`).toBe("started");
    const layers: string[] = r.anims.map((a: string) => a.split(" ")[0]);
    for (const name of [`p-${slug}`, `t-${slug}`, `f-${slug}`, "site-header"])
      for (const side of ["old", "new"]) expect(layers, `${what}: ${side} ${name} takes part`).toContain(`::view-transition-${side}(${name})`);
    // the header is the top layer, and the picture, title and facts move as one: same duration, delay and easing
    const z = (n: string) => Number(r.groups[n][0]);
    for (const n of Object.keys(r.groups)) if (n !== "site-header") expect(z("site-header"), `${what}: the header's group is above ${n}`).toBeGreaterThan(Number.isNaN(z(n)) ? 0 : z(n));
    const timing = (k: string) => r.groups[`${k}-${slug}`].slice(1).join(" ");
    expect(timing("t"), `${what}: title moves like the picture`).toBe(timing("p"));
    expect(timing("f"), `${what}: facts move like the picture`).toBe(timing("p"));
    // Chromium blends the new view additively: its old view must then be fading out, or the pair blows out to white
    for (const a of r.anims.filter((a: string) => a.endsWith("-ua-mix-blend-mode-plus-lighter")))
      expect(r.anims, `${what}: ${a.split(" ")[0]} has its matching fade-out`).toContain(`${a.split(" ")[0].replace("-new(", "-old(")} -ua-view-transition-fade-out`);
  };
  let n = 1; // reveal 0 is the first load
  for (const slug of ["sample-house", "sample-house", "villa-azul"]) {
    const row = page.locator(`#works a[href$="/project/${slug}/"]`);
    await row.evaluate((el) => scrollTo({ top: el.getBoundingClientRect().top + scrollY - 140, behavior: "instant" }));
    const before = await page.evaluate(() => Math.round(scrollY)), at = (await row.boundingBox())!;
    expect(await row.evaluate((a) => [...a.querySelectorAll<HTMLElement>("[style*=view-transition-name]")].map((e) => e.style.viewTransitionName))).toEqual(["p-", "t-", "f-"].map((k) => k + slug));
    const title = (await row.locator("h2").boundingBox())!;
    await page.mouse.click(title.x + title.width / 2, title.y + title.height / 2); // a plain click: locator.click() would scroll first
    await expect(page).toHaveURL(new RegExp(`/project/${slug}/$`));
    expect(await page.locator("article").evaluate((a) => [...a.querySelectorAll<HTMLElement>("[style*=view-transition-name]")].map((e) => e.style.viewTransitionName))).toEqual(["p-", "t-", "f-"].map((k) => k + slug));
    await played(n++, /\/project\//, slug, `opening ${slug}`);
    await page.goBack();
    await played(n++, /^\/$/, slug, `Back from ${slug}`);
    // the remembered state is the home page as it was when the project was clicked
    expect(await page.evaluate(() => Math.round(scrollY)), `Back from ${slug}: scroll position`).toBe(before);
    const now = (await row.boundingBox())!;
    expect(Math.abs(now.y - at.y), `Back from ${slug}: the row is where it was`).toBeLessThanOrEqual(2);
    expect(Math.abs(now.x - at.x)).toBeLessThanOrEqual(2);
    await expect(page.locator("header")).toHaveAttribute("data-scrolled", "true"); // the header matches the scroll position again
  }
});

// A restored scroll position must show the scrolled header on the very first frame, not fade into it after hydration.
test("Back from a project: the header is already scrolled on the first frame", async ({ page }) => {
  await page.addInitScript(() => {
    requestAnimationFrame(() => { // the first frame of every load
      const vis = (s: string) => getComputedStyle(document.querySelector(s)!).opacity;
      sessionStorage.setItem("first", JSON.stringify({ path: location.pathname, y: Math.round(scrollY), name: vis("[data-studio-name]"), nav: vis("header nav") }));
    });
  });
  await page.goto("/");
  const row = page.locator('#works a[href^="/project/"]').nth(2);
  await row.evaluate((el) => scrollTo({ top: el.getBoundingClientRect().top + scrollY - 140, behavior: "instant" }));
  const box = (await row.locator("h2").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // a plain click: locator.click() would scroll first
  await expect(page).toHaveURL(/\/project\//);
  await page.goBack();
  await expect(page.locator("header")).toHaveAttribute("data-scrolled", "true");
  const first = await page.evaluate(() => JSON.parse(sessionStorage.getItem("first")!));
  expect(first.path).toBe("/");
  expect(first.y).toBeGreaterThan(500);
  expect(first.name).toBe("0");
  expect(first.nav).toBe("0");
});

// The header's Works link on a project page is a return link: it goes back to the spot the project was opened from.
test("leaving a project by the header's Works link or by Back returns to the exact spot, round after round", async ({ page }) => {
  await page.goto("/");
  for (const [n, how] of [[2, "works"], [2, "back"], [1, "works"], [3, "back"], [0, "works"]] as const) {
    const row = page.locator('#works a[href^="/project/"]').nth(n);
    await row.evaluate((el) => scrollTo({ top: el.getBoundingClientRect().top + scrollY - 140, behavior: "instant" }));
    const before = await page.evaluate(() => Math.round(scrollY)), at = (await row.boundingBox())!;
    // the page-to-page view transition (0.7 s) covers the page with its snapshots and takes the clicks: a visitor clicks after it
    await page.waitForFunction(() => !document.getAnimations().some((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition")));
    const box = (await row.locator("h2").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // a plain click: locator.click() would scroll first
    await expect(page).toHaveURL(/\/project\//);
    if (how === "back") await page.goBack(); else await page.locator("header").getByRole("link", { name: "Works" }).click();
    await expect(page).not.toHaveURL(/\/project\//);
    await expect(page).not.toHaveURL(/#/); // the return, not the anchor
    await expect.poll(() => page.evaluate(() => Math.round(scrollY)), { message: `${how} ${n}: scroll` }).toBeGreaterThan(500); // the page has loaded and restored
    expect(Math.abs((await page.evaluate(() => Math.round(scrollY))) - before), `${how} ${n}: scroll`).toBeLessThanOrEqual(1);
    const now = (await row.boundingBox())!;
    expect(Math.abs(now.y - at.y), `${how} ${n}: the row is where it was`).toBeLessThanOrEqual(2);
  }
});

test("a project opened directly: Works goes to the works list, as before", async ({ page }) => {
  await page.goto("/project/villa-azul/");
  await page.locator("header").getByRole("link", { name: "Works" }).click();
  await expect(page).toHaveURL(/\/#works$/);
});

// The header is the fixed reference: same mark box, colours and links on every public page, whether or not the page scrolls.
test("the header is identical on every public page", async ({ page }) => {
  const read = () => page.evaluate(() => {
    const hs = document.querySelectorAll("header");
    const b = document.querySelector("header svg")!.getBoundingClientRect();
    const cs = (e: Element) => getComputedStyle(e);
    return {
      count: hs.length, box: [b.x, b.y, b.width, b.height],
      bar: cs(hs[0]).backgroundColor, mark: cs(document.querySelector("header svg")!).color,
      links: [...document.querySelectorAll("header nav a")].map((a) => a.textContent),
      gutter: cs(document.documentElement).overflowY, sb: innerWidth - document.documentElement.clientWidth,
    };
  });
  await page.goto("/");
  const ref = await read();
  expect(ref.gutter, "html always shows its scrollbar track: classic scrollbars would shift the centred header between pages that do and do not scroll").toBe("scroll");
  for (const path of ["/about", "/contact", "/privacy", `/project/${DRAWN[0]}`]) {
    await page.goto(path);
    const h = await read();
    expect(h.count, `${path}: exactly one header`).toBe(1);
    h.box.forEach((v, i) => expect(Math.abs(v - ref.box[i]), `${path}: mark box[${i}]`).toBeLessThanOrEqual(0.5));
    expect(h.bar, `${path}: bar colour`).toBe(ref.bar);
    expect(h.mark, `${path}: mark colour`).toBe(ref.mark);
    expect(h.links, `${path}: section links`).toEqual(ref.links);
    expect(h.sb, `${path}: scrollbar width`).toBe(ref.sb);
  }
});

// The header's logo on a project page entered from the home page: first back to the spot (same move as Works), then up to the top, watched.
test("the logo on a project returns to the spot, then scrolls up to the top; opened directly it goes to the top", async ({ page }) => {
  await page.addInitScript(() => addEventListener("pagereveal", () => sessionStorage.setItem("first", String(Math.round(scrollY)))));
  await page.goto("/");
  const row = page.locator('#works a[href^="/project/"]').nth(2);
  await row.evaluate((el) => scrollTo({ top: el.getBoundingClientRect().top + scrollY - 140, behavior: "instant" }));
  const before = await page.evaluate(() => Math.round(scrollY));
  expect(before).toBeGreaterThan(500);
  const box = (await row.locator("h2").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // a plain click: locator.click() would scroll first
  await expect(page).toHaveURL(/\/project\//);
  await page.evaluate(() => sessionStorage.removeItem("first")); // the project's own reveal
  await page.locator("header").getByRole("link", { name: /top$/ }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("first")), { message: "the home page was revealed" }).not.toBeNull();
  expect(Math.abs(Number(await page.evaluate(() => sessionStorage.getItem("first"))) - before), "first frame: at the remembered spot").toBeLessThanOrEqual(2);
  await expect.poll(() => page.evaluate(() => Math.round(scrollY)), { timeout: 6000, message: "then up to the top" }).toBe(0);
  await expect(page).not.toHaveURL(/#/);
  await expect(page.locator("header")).not.toHaveAttribute("data-scrolled", "true"); // React's own state
  await expect(page.locator("html")).not.toHaveAttribute("data-scrolled"); // the pre-paint look has been handed over, not left stuck
  await expect(page.locator("header [data-studio-name]")).toHaveCSS("opacity", "1");
  expect(await page.evaluate(() => sessionStorage.getItem("return:works")), "the return point is spent").toBeNull();

  await page.goto("/project/villa-azul/");
  await page.locator("header").getByRole("link", { name: /top$/ }).click();
  await expect(page).toHaveURL(/\/#top$/);
  expect(await page.evaluate(() => Math.round(scrollY))).toBe(0);
});
