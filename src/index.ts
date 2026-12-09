import { parseComments } from "./html.js";
import { login, type AurSession } from "./session.js";
import { aurUrl, packageBase, packagePath, Transport, username } from "./transport.js";
import {
  AurError,
  SEARCH_FIELDS,
  type AurClientOptions,
  type AurPackage,
  type CommentPage,
  type CommentPageOptions,
  type LoginOptions,
  type RequestOptions,
  type SearchOptions,
} from "./types.js";

export * from "./types.js";
export type { AurSession, CommentLink } from "./session.js";

export class AurClient {
  readonly #transport: Transport;

  constructor(options: AurClientOptions = {}) {
    this.#transport = new Transport(options);
  }

  async #rpc(url: URL, options: RequestOptions): Promise<AurPackage[]> {
    const text = await this.#transport.text(url, options);
    let data: { type?: string; results?: AurPackage[] } | null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!data || data.type === "error" || !Array.isArray(data.results)) {
      throw new AurError("The AUR RPC returned an invalid package result.", "protocol");
    }
    return data.results;
  }

  search(query: string, options: SearchOptions = {}): Promise<AurPackage[]> {
    const by = options.by ?? "name-desc";
    const text = query.trim();
    if (!SEARCH_FIELDS.includes(by)) throw new TypeError("Unsupported AUR search field.");
    if (!text || text.length > 512 || /^[.]{1,2}$/.test(text)) throw new TypeError("Invalid AUR search query.");
    const url = aurUrl(`/rpc/v5/search/${encodeURIComponent(text)}`);
    url.searchParams.set("by", by);
    return this.#rpc(url, options);
  }

  async maintainedBy(
    account: string,
    options: RequestOptions & { includeCoMaintained?: boolean } = {},
  ): Promise<AurPackage[]> {
    username(account);
    const owned = await this.search(account, { by: "maintainer", signal: options.signal });
    if (options.includeCoMaintained === false) return owned;
    const shared = await this.search(account, { by: "comaintainers", signal: options.signal });
    return [...new Map([...owned, ...shared].map((item) => [item.Name, item])).values()];
  }

  async info(names: readonly string[], options: RequestOptions = {}): Promise<AurPackage[]> {
    const validated = [...new Set(names.map(packageBase))];
    const results: AurPackage[] = [];
    let url = aurUrl("/rpc/v5/info");
    for (const name of validated) {
      const next = new URL(url);
      next.searchParams.append("arg[]", name);
      if (next.href.length > 4000) {
        results.push(...(await this.#rpc(url, options)));
        url = aurUrl("/rpc/v5/info");
        url.searchParams.append("arg[]", name);
      } else {
        url = next;
      }
    }
    if (url.search) results.push(...(await this.#rpc(url, options)));
    return results;
  }

  async listComments(name: string, options: CommentPageOptions = {}): Promise<CommentPage> {
    const offset = options.offset ?? 0;
    if (!Number.isSafeInteger(offset) || offset < 0) throw new RangeError("Invalid AUR comment offset.");
    const url = aurUrl(packagePath(name));
    if (offset > 0) url.searchParams.set("O", String(offset));
    const page = await this.#transport.page(url, options);
    return parseComments(page.text, name, offset, page.url);
  }

  login(options: LoginOptions): Promise<AurSession> {
    return login(this.#transport, options);
  }
}
