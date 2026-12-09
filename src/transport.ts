import { AUR_ORIGIN, AurError, type AurClientOptions } from "./types.js";

export function aurUrl(path: string | URL, relativeTo = AUR_ORIGIN): URL {
  const url = new URL(path, relativeTo);
  if (url.origin !== AUR_ORIGIN || url.username || url.password) {
    throw new AurError("Refused a URL outside the AUR HTTPS origin.", "protocol");
  }
  return url;
}

export function packageBase(name: string): string {
  if (!/^(?!\.{1,2}$)[A-Za-z0-9@._+-]{1,128}$/.test(name)) throw new TypeError("Invalid AUR package name.");
  return name;
}

export function username(name: string): string {
  if (!/^(?!\.{1,2}$)[A-Za-z0-9._-]{1,32}$/.test(name)) throw new TypeError("Invalid AUR username.");
  return name;
}

export function packagePath(name: string): string {
  return `/pkgbase/${encodeURIComponent(packageBase(name))}`;
}

export function commentId(id: string): string {
  if (!/^[1-9][0-9]{0,15}$/.test(id)) throw new TypeError("Invalid AUR comment ID.");
  return id;
}

export function isLogin(url: URL): boolean {
  return url.pathname === "/login" || url.pathname === "/login/";
}

function retryAfter(value: string | null): number | undefined {
  if (!value) return;
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) ? seconds : undefined;
  }
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - Date.now()) / 1000)) : undefined;
}

export function httpError(response: Response, action: string): AurError {
  const later = retryAfter(response.headers.get("retry-after"));
  return new AurError(
    `${action} returned HTTP ${response.status}.`,
    response.status === 429 || (response.status === 503 && later !== undefined) ? "rate_limit" : "http",
    { status: response.status, retryAfter: later },
  );
}

export function discard(response: Response): void {
  void response.body?.cancel().catch(() => {});
}

export interface ExchangeOptions {
  cookie?: string;
  form?: URLSearchParams;
  referer?: string;
  signal?: AbortSignal;
}

export class Transport {
  readonly #fetch: typeof globalThis.fetch;
  readonly #timeoutMs: number;
  readonly #userAgent: string;

  constructor(options: AurClientOptions) {
    this.#fetch = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.#timeoutMs = options.timeoutMs ?? 10000;
    if (!Number.isSafeInteger(this.#timeoutMs) || this.#timeoutMs < 1 || this.#timeoutMs > 120000) {
      throw new RangeError("timeoutMs must be between 1 and 120000.");
    }
    this.#userAgent = options.userAgent ?? "aur-maintainer-sdk/0.1.0";
    if (!/^[\x20-\x7e]{1,256}$/.test(this.#userAgent)) throw new TypeError("Invalid userAgent.");
  }

  #signal(signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(this.#timeoutMs);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  }

  async #send(url: URL, options: ExchangeOptions, signal: AbortSignal): Promise<Response> {
    const headers = new Headers({ "User-Agent": this.#userAgent, "Accept-Language": "en" });
    if (options.cookie) headers.set("Cookie", options.cookie);
    if (options.form) {
      headers.set("Origin", AUR_ORIGIN);
      headers.set("Referer", aurUrl(options.referer ?? "/").href);
    }
    try {
      return await this.#fetch(url, {
        method: options.form ? "POST" : "GET",
        body: options.form,
        headers,
        redirect: "manual",
        signal,
      });
    } catch {
      throw new AurError(
        signal.aborted ? "The AUR request was cancelled or timed out." : "Could not connect to the AUR.",
        "network",
      );
    }
  }

  async post(path: string, form: URLSearchParams, options: ExchangeOptions = {}) {
    return this.#send(aurUrl(path), { ...options, form }, this.#signal(options.signal));
  }

  async text(path: string | URL, options: Omit<ExchangeOptions, "form"> = {}): Promise<string> {
    return (await this.page(path, options)).text;
  }

  async page(path: string | URL, options: Omit<ExchangeOptions, "form"> = {}): Promise<{ text: string; url: URL }> {
    const signal = this.#signal(options.signal);
    let url = aurUrl(path);
    for (let redirects = 0; redirects < 5; redirects++) {
      const response = await this.#send(url, options, signal);
      const location = response.headers.get("location");
      if ([301, 302, 303, 307, 308].includes(response.status) && location) {
        discard(response);
        const next = aurUrl(location, url.href);
        // aurweb's package-base redirect drops the pagination query on single-package bases.
        const offset = url.searchParams.get("O");
        if (
          offset &&
          url.pathname.startsWith("/pkgbase/") &&
          next.pathname.startsWith("/packages/") &&
          !next.searchParams.has("O")
        ) {
          next.searchParams.set("O", offset);
        }
        url = next;
        if (isLogin(url)) throw new AurError("An active AUR session is required.", "auth", { status: response.status });
        continue;
      }
      if (!response.ok) {
        discard(response);
        if (options.cookie && response.status === 401)
          throw new AurError("The AUR session has expired or is not authorized.", "auth", { status: 401 });
        throw httpError(response, "AUR request");
      }
      try {
        return { text: await response.text(), url };
      } catch {
        throw new AurError("Could not read the AUR response.", "network");
      }
    }
    throw new AurError("Too many AUR redirects.", "protocol");
  }
}
