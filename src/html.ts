import { load } from "cheerio/slim";
import { aurUrl } from "./transport.js";
import { AurError, type AurAccount, type AurComment, type CommentPage } from "./types.js";

function dateInUtc(raw: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::(\d{2}))?\s*\(UTC\)$/i.exec(raw);
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}:${match[3] ?? "00"}Z`);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

export function parseComments(html: string, name: string, offset: number, pageUrl: URL): CommentPage {
  const $ = load(html);
  if (!$("#pkgdetails, #pkgbase-details, .package-comments").length) {
    throw new AurError("The response did not contain an AUR package page.", "protocol");
  }
  const comments = new Map<string, AurComment>();
  $(".package-comments .comment-header").each((_, node) => {
    const header = $(node);
    const id = /^comment-([1-9]\d*)$/.exec(header.attr("id") ?? "")?.[1];
    if (!id) return;
    const content = $(`#comment-${id}-content`).first().clone();
    if (!content.length) return;
    content.find("script, style").remove();
    content.find("br").replaceWith("\n");
    content.find("p, pre, li, blockquote").after("\n");
    const body = content
      .text()
      .trim()
      .replace(/\n(?:[\t ]*\n){2,}/g, "\n\n");
    const dateText = header.find("a.date").first().text().trim();
    const beforeDate = header.clone();
    beforeDate.find("a.date, .edited, form").remove();
    const publicAuthor = /^([\w.-]+)\s+commented on\b/i.exec(beforeDate.text().trim())?.[1];
    const author = header.find('a[href^="/account/"]').first().text().trim() || publicAuthor || null;
    const section = header.closest(".package-comments");
    const pinned = /^pinned comments$/i.test(
      section.find(".comments-header h3 .text, .comments-header h3").first().text().trim(),
    );
    const permalink = new URL(pageUrl);
    permalink.hash = `comment-${id}`;
    comments.set(id, {
      id,
      packageBase: name,
      author,
      body,
      dateText,
      postedAt: dateInUtc(dateText),
      pinned: pinned || (comments.get(id)?.pinned ?? false),
      url: permalink.href,
    });
  });
  let nextOffset: number | null = null;
  $(".package-comments .comments-header-nav a[href]").each((_, node) => {
    const path = $(node).attr("href") ?? "";
    let value: string | null;
    try {
      value = aurUrl(path, pageUrl.href).searchParams.get("O");
    } catch {
      return;
    }
    if (!value || !/^\d+$/.test(value)) return;
    const next = Number(value);
    if (Number.isSafeInteger(next) && next > offset && (nextOffset === null || next < nextOffset)) nextOffset = next;
  });
  return { comments: [...comments.values()], nextOffset };
}

export function parseAccount(html: string, path: string): AurAccount {
  const $ = load(html);
  const entry = $(".arch-bio-entry").first();
  const username = entry.find("h3").first().text().trim();
  if (!username) throw new AurError("The response did not contain an AUR account page.", "protocol");
  const fields = new Map<string, string>();
  entry.find("table.bio tr").each((_, row) => {
    const label = $(row).children("th").text().trim().replace(/:$/, "").toLowerCase();
    const value = $(row).children("td").text().trim();
    if (label && value) fields.set(label, value);
  });
  return {
    username,
    url: aurUrl(path).href,
    settingsUrl: aurUrl(`${path}/edit`).href,
    accountType: fields.get("account type") ?? null,
    realName: fields.get("real name") ?? null,
    homepage: fields.get("homepage") ?? null,
  };
}
