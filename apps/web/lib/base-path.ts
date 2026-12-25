// Next prefixes <Link> hrefs itself; plain asset URLs (models, images) need it done by hand.
export const withBase = (url: string) => (url.startsWith("/") ? (process.env.NEXT_PUBLIC_BASE_PATH ?? "") + url : url);
