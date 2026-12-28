const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

export const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);

/**
 * The path of the Markdown file that `href` in the file `from` leads to, or null
 * if it leads elsewhere. Paths out of the folder are left to the core to refuse.
 */
export function resolveLink(from: string, href: string): string | null {
  if (SCHEME.test(href) || href.startsWith("//")) return null;
  let path = href.split(/[?#]/)[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    // Not valid percent-encoding, so probably meant as it is.
  }
  if (!isMarkdown(path)) return null;
  if (path.startsWith("/")) return path;

  const parts = from.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (part == ".." && parts.length && parts.at(-1) != "..") parts.pop();
    else if (part && part != ".") parts.push(part);
  }
  return parts.join("/");
}
