/** What decides if a click on a link takes this tab to another page. */
export interface LinkClick {
  /** The link's full address. */
  href: string;
  target: string;
  download: boolean;
  button: number;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * True when the click opens another page in this tab. False for a new tab or
 * window, a download, mail and phone links, and links to the same page (another
 * filter or page number of the same list).
 */
export function leavesPage(c: LinkClick, here: string): boolean {
  if (c.button !== 0 || c.ctrlKey || c.metaKey || c.shiftKey || c.altKey || c.download) return false;
  if (c.target && c.target !== "_self") return false;
  let to: URL;
  try {
    to = new URL(c.href, here);
  } catch {
    return false;
  }
  if (to.protocol !== "http:" && to.protocol !== "https:") return false;
  const from = new URL(here);
  return to.origin !== from.origin || to.pathname !== from.pathname;
}
