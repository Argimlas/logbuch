const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const WEB_SCHEMES = ["http:", "https:", "mailto:"];

export const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);

/**
 * The path of the file this one is a conflict copy of, or null if it is none. A
 * file sync puts a copy aside if both sides changed a file:
 * "note.sync-conflict-20260131-120000-ABCDEFG.md", as Syncthing names them.
 */
export function conflictOriginal(path: string): string | null {
  const match = /^(.*[^/])\.sync-conflict-\d{8}-\d{6}(?:-\w+)?(\.[^./]*)?$/.exec(path);
  return match && match[1] + (match[2] ?? "");
}

/** The folders a path is in, from the open folder ("") down. */
export function parentFolders(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return ["", ...parts.map((_, i) => parts.slice(0, i + 1).join("/"))];
}

/**
 * The path that `href` in the file `from` leads to, or null if it isn't a path.
 * Paths out of the folder are left to the core to refuse.
 */
export function resolvePath(from: string, href: string): string | null {
  if (SCHEME.test(href) || href.startsWith("//")) return null;
  let path = href.split(/[?#]/)[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    // Not valid percent-encoding, so probably meant as it is.
  }
  if (!path) return null;
  if (path.startsWith("/")) return path;

  const parts = from.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (part == ".." && parts.length && parts.at(-1) != "..") parts.pop();
    else if (part && part != ".") parts.push(part);
  }
  return parts.join("/");
}

/** Like `resolvePath`, but null if the path doesn't lead to a Markdown file. */
export function resolveLink(from: string, href: string): string | null {
  const path = resolvePath(from, href);
  return path != null && isMarkdown(path) ? path : null;
}

/**
 * The address of a web or mail link, or null for everything else. Written the way
 * the browser reads it, so lookalike letters in a domain show up as "xn--…".
 */
export function webUrl(href: string): string | null {
  const url = URL.parse(href);
  return url && WEB_SCHEMES.includes(url.protocol) ? url.href : null;
}

/** The target of an address that is a link without `[…](…)`, e.g. "www.example.com". */
export function autolinkHref(text: string): string {
  if (text.startsWith("www.")) return `https://${text}`;
  if (SCHEME.test(text) || !text.includes("@")) return text;
  return `mailto:${text}`;
}
