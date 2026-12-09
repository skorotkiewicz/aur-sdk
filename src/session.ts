import { parseAccount } from "./html.js";
import { aurUrl, commentId, discard, httpError, isLogin, packagePath, Transport, username } from "./transport.js";
import {
  AurError,
  type AurAccount,
  type CommentWriteOptions,
  type LoginOptions,
  type RequestOptions,
} from "./types.js";

export interface CommentLink {
  id: string;
  url: string;
}

export interface AurSession {
  readonly username: string;
  getAccount(options?: RequestOptions): Promise<AurAccount>;
  postComment(packageBase: string, body: string, options?: CommentWriteOptions): Promise<CommentLink>;
  editComment(packageBase: string, id: string, body: string, options?: CommentWriteOptions): Promise<CommentLink>;
  deleteComment(packageBase: string, id: string, options?: RequestOptions): Promise<void>;
  pinComment(packageBase: string, id: string, options?: RequestOptions): Promise<void>;
  unpinComment(packageBase: string, id: string, options?: RequestOptions): Promise<void>;
  setNotifications(packageBase: string, enabled: boolean, options?: RequestOptions): Promise<void>;
  logout(options?: RequestOptions): Promise<void>;
}

function redirectLocation(response: Response, path: string): URL | undefined {
  const location = response.headers.get("Location");
  return response.status === 303 && location ? aurUrl(location, aurUrl(path).href) : undefined;
}

function requireRedirect(response: Response, path: string, expected: string): URL {
  const target = redirectLocation(response, path);
  discard(response);
  if (target && isLogin(target))
    throw new AurError("The AUR session has expired.", "auth", { status: response.status });
  if (target?.pathname === expected) return target;
  if (!response.ok && response.status !== 303) throw httpError(response, "AUR form submission");
  throw new AurError("The AUR did not confirm the requested action.", "protocol", { status: response.status });
}

function commentForm(body: string, settings: CommentWriteOptions): URLSearchParams {
  if (!body.trim() || body.includes("\0")) throw new TypeError("Comment text must not be empty or contain NUL.");
  const form = new URLSearchParams({ comment: body });
  if (settings.enableNotifications !== undefined)
    form.set("enable_notifications", String(settings.enableNotifications));
  return form;
}

function commentLink(url: URL, expectedId?: string): CommentLink {
  const id = /^#comment-([1-9]\d*)$/.exec(url.hash)?.[1];
  if (!id || (expectedId && expectedId !== id)) throw new AurError("AUR did not confirm the comment ID.", "protocol");
  return { id, url: url.href };
}

class WebsiteSession implements AurSession {
  readonly username: string;
  readonly #transport: Transport;
  #cookie: string | undefined;

  constructor(transport: Transport, account: string, id: string) {
    this.#transport = transport;
    this.username = account;
    this.#cookie = `AURSID=${id}`;
  }

  #sessionCookie(): string {
    if (!this.#cookie) throw new AurError("This AUR session is closed.", "auth");
    return this.#cookie;
  }

  async getAccount(options: RequestOptions = {}) {
    const path = `/account/${encodeURIComponent(this.username)}`;
    return parseAccount(await this.#transport.text(path, { ...options, cookie: this.#sessionCookie() }), path);
  }

  async #write(path: string, base: string, data: URLSearchParams, options: RequestOptions): Promise<URL> {
    const response = await this.#transport.post(path, data, {
      signal: options.signal,
      cookie: this.#sessionCookie(),
      referer: base,
    });
    return requireRedirect(response, path, base);
  }

  async postComment(name: string, body: string, options: CommentWriteOptions = {}) {
    const base = packagePath(name);
    return commentLink(await this.#write(`${base}/comments`, base, commentForm(body, options), options));
  }

  async editComment(name: string, id: string, body: string, options: CommentWriteOptions = {}) {
    const base = packagePath(name);
    return commentLink(
      await this.#write(`${base}/comments/${commentId(id)}`, base, commentForm(body, options), options),
      id,
    );
  }

  async #commentAction(name: string, id: string, action: "delete" | "pin" | "unpin", options: RequestOptions) {
    const base = packagePath(name);
    await this.#write(`${base}/comments/${commentId(id)}/${action}`, base, new URLSearchParams(), options);
  }

  deleteComment(name: string, id: string, options: RequestOptions = {}) {
    return this.#commentAction(name, id, "delete", options);
  }
  pinComment(name: string, id: string, options: RequestOptions = {}) {
    return this.#commentAction(name, id, "pin", options);
  }
  unpinComment(name: string, id: string, options: RequestOptions = {}) {
    return this.#commentAction(name, id, "unpin", options);
  }

  async setNotifications(name: string, enabled: boolean, options: RequestOptions = {}) {
    const base = packagePath(name);
    await this.#write(`${base}/${enabled ? "notify" : "unnotify"}`, base, new URLSearchParams(), options);
  }

  async logout(options: RequestOptions = {}) {
    const cookie = this.#cookie;
    this.#cookie = undefined;
    if (!cookie) return;
    const response = await this.#transport.post("/logout", new URLSearchParams({ next: "/" }), {
      signal: options.signal,
      cookie,
    });
    requireRedirect(response, "/logout", "/");
  }
}

export async function login(transport: Transport, options: LoginOptions): Promise<AurSession> {
  const account = username(options.username);
  if (!options.password || options.password.includes("\0")) throw new TypeError("A password is required.");
  const response = await transport.post(
    "/login",
    new URLSearchParams({ user: account, passwd: options.password, next: "/" }),
    {
      signal: options.signal,
      referer: "/login",
    },
  );
  const target = redirectLocation(response, "/login");
  const id = response.headers
    .getSetCookie()
    .map((cookie) => /^AURSID=([\w.%~+/=-]+)(?:;|$)/.exec(cookie)?.[1])
    .find(Boolean);
  discard(response);
  if (target?.pathname === "/" && id) return new WebsiteSession(transport, account, id);
  if (response.ok || response.status === 303 || response.status === 401 || response.status === 403) {
    throw new AurError("AUR login was not accepted. Check your credentials or sign in on the website.", "auth", {
      status: response.status,
    });
  }
  throw httpError(response, "AUR login");
}
