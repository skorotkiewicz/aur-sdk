export const AUR_ORIGIN = "https://aur.archlinux.org";

export const SEARCH_FIELDS = [
  "name",
  "name-desc",
  "maintainer",
  "comaintainers",
  "submitter",
  "depends",
  "makedepends",
  "optdepends",
  "checkdepends",
  "keywords",
] as const;
export type SearchField = (typeof SEARCH_FIELDS)[number];

/** Field names match AUR RPC v5. Info results can include additional fields. */
export interface AurPackage {
  ID: number;
  Name: string;
  PackageBase: string;
  PackageBaseID: number;
  Version: string;
  Description: string | null;
  URL: string | null;
  NumVotes: number;
  Popularity: number;
  OutOfDate: number | null;
  Maintainer: string | null;
  FirstSubmitted: number;
  LastModified: number;
  URLPath: string;
  Depends?: string[];
  MakeDepends?: string[];
  OptDepends?: string[];
  CheckDepends?: string[];
  CoMaintainers?: string[];
  Keywords?: string[];
  License?: string[];
}

export interface AurComment {
  id: string;
  packageBase: string;
  author: string | null;
  body: string;
  /** Original displayed date, which can include a timezone. */
  dateText: string;
  /** ISO timestamp when the page presents a recognizable UTC date. */
  postedAt: string | null;
  pinned: boolean;
  url: string;
}

export interface CommentPage {
  comments: AurComment[];
  nextOffset: number | null;
}

export interface AurAccount {
  username: string;
  url: string;
  settingsUrl: string;
  accountType: string | null;
  realName: string | null;
  homepage: string | null;
}

export interface RequestOptions {
  signal?: AbortSignal;
}
export interface SearchOptions extends RequestOptions {
  by?: SearchField;
}
export interface CommentPageOptions extends RequestOptions {
  offset?: number;
}
export interface CommentWriteOptions extends RequestOptions {
  enableNotifications?: boolean;
}

export interface LoginOptions extends RequestOptions {
  username: string;
  password: string;
}
export interface AurClientOptions {
  fetch?: typeof globalThis.fetch;
  userAgent?: string;
  timeoutMs?: number;
}

export type AurErrorCode = "http" | "auth" | "rate_limit" | "network" | "protocol";

export class AurError extends Error {
  readonly code: AurErrorCode;
  readonly status?: number;
  /** Seconds recommended by AUR's Retry-After header, when present. */
  readonly retryAfter?: number;

  constructor(message: string, code: AurErrorCode, options: { status?: number; retryAfter?: number } = {}) {
    super(message);
    this.name = "AurError";
    this.code = code;
    this.status = options.status;
    this.retryAfter = options.retryAfter;
  }
}
