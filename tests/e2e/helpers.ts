import { expect, type Page } from "@playwright/test";

export const PROJECT = "/project/sample-house/?allowSoftwareGpu";
export const STUDIO = "/studio/?project=sample-house&allowSoftwareGpu";

export const tour = (page: Page) => page.evaluate(() => (window as any).__viewer?.tour ?? null);

export async function waitModel(page: Page) {
  await page.waitForFunction(() => (window as any).__viewer?.modelObjects?.length > 0, null, { timeout: 180_000 });
}

export async function waitState(page: Page, state: string) {
  await expect.poll(async () => (await tour(page))?.state, { timeout: 120_000 }).toBe(state);
}

/** Visible text of every element that has no element children (leaf text). */
export async function visibleTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of Array.from(document.body.querySelectorAll("*"))) {
      if (["SCRIPT", "STYLE", "NOSCRIPT"].includes(el.tagName)) continue;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (!r.width || !r.height || cs.visibility === "hidden" || cs.display === "none") continue;
      for (const n of Array.from(el.childNodes)) {
        if (n.nodeType === 3 && n.textContent?.trim()) out.push(n.textContent.trim());
      }
    }
    return out;
  });
}

export async function assertNoOldLabels(page: Page) {
  const texts = await visibleTexts(page);
  for (const t of texts) {
    expect(t, `visible text "${t}"`).not.toMatch(/ⓘ|^About\s|Click the viewer below/i); // "About this…" headings; the site's "About" link is fine
    expect(t, `visible text "${t}"`).not.toMatch(/\s·\s|^·$/);
  }
  const unnamed = await page.evaluate(() =>
    Array.from(document.querySelectorAll("button, input, select, textarea"))
      .filter((el) => (el as HTMLInputElement).type !== "hidden")
      .filter((el) => {
        const e = el as HTMLElement;
        const labelled = e.getAttribute("aria-label")?.trim() || e.getAttribute("aria-labelledby") || e.getAttribute("title")?.trim();
        const labels = (el as HTMLInputElement).labels ? Array.from((el as HTMLInputElement).labels!).map((l) => l.textContent?.trim()).join("") : "";
        return !(labelled || labels || e.textContent?.trim());
      })
      .map((el) => el.outerHTML.slice(0, 120))
  );
  expect(unnamed, "controls without an accessible name").toEqual([]);
}
