import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { packageBase, username } from "./transport.js";
import { AUR_ORIGIN } from "./types.js";

const SSH_HOST = "aur@aur.archlinux.org";

export interface CommandResult {
  stdout: string;
  stderr: string;
}
export type CommandRunner = (program: string, args: string[], options?: { cwd?: string }) => Promise<CommandResult>;

export interface AurSshOptions {
  /** Optional runner for a custom environment or tests. Do not execute via a local shell. */
  run?: CommandRunner;
  timeoutMs?: number;
}

export class AurCommandError extends Error {
  readonly exitCode: number | string | null;
  readonly stderr: string;

  constructor(program: string, exitCode: number | string | null, stderr: string) {
    super(`${program} did not complete successfully${exitCode === null ? "." : ` (${exitCode}).`}`);
    this.name = "AurCommandError";
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}

function executor(timeout: number): CommandRunner {
  return (program, args, options) =>
    new Promise((accept, reject) => {
      execFile(
        program,
        args,
        { cwd: options?.cwd, timeout, maxBuffer: 1024 * 1024, encoding: "utf8", windowsHide: true },
        (error, stdout, stderr) => {
          if (error) reject(new AurCommandError(program, error.code ?? null, stderr));
          else accept({ stdout, stderr });
        },
      );
    });
}

// OpenSSH forwards one command string; aurweb splits it with Python shlex.
function quote(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

export function aurGitUrl(name: string, mode: "read" | "write" = "read"): string {
  const path = `${encodeURIComponent(packageBase(name))}.git`;
  if (mode === "read") return `${AUR_ORIGIN}/${path}`;
  if (mode === "write") return `ssh://${SSH_HOST}/${path}`;
  throw new TypeError("Invalid AUR Git access mode.");
}

export class AurSsh {
  readonly #run: CommandRunner;

  constructor(options: AurSshOptions = {}) {
    const timeout = options.timeoutMs ?? 60000;
    if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 600000)
      throw new RangeError("timeoutMs must be between 1 and 600000.");
    this.#run = options.run ?? executor(timeout);
  }

  #ssh(command: string, ...args: string[]) {
    return this.#run("ssh", [
      "-o",
      "BatchMode=yes",
      "-o",
      "StrictHostKeyChecking=yes",
      "--",
      SSH_HOST,
      [command, ...args.map(quote)].join(" "),
    ]);
  }

  async listRepositories(): Promise<string[]> {
    const { stdout } = await this.#ssh("list-repos");
    return stdout
      .split(/\r?\n/)
      .map((line) => line.replace(/^\*/, "").trim())
      .filter(Boolean);
  }

  /** Replace the complete list. An empty array removes all co-maintainers. */
  setCoMaintainers(name: string, users: readonly string[]): Promise<CommandResult> {
    return this.#ssh("set-comaintainers", packageBase(name), ...new Set(users.map(username)));
  }

  /** Replace the complete list. An empty array removes all keywords. */
  setKeywords(name: string, keywords: readonly string[]): Promise<CommandResult> {
    if (keywords.some((keyword) => !/^[^\s\u0000-\u001f\u007f]{1,64}$/.test(keyword)))
      throw new TypeError("Keywords must be nonempty individual words, at most 64 characters.");
    return this.#ssh("set-keywords", packageBase(name), ...new Set(keywords));
  }

  flagPackage(name: string, reason: string): Promise<CommandResult> {
    if (reason.trim().length < 3 || /[\u0000-\u001f\u007f]/.test(reason))
      throw new TypeError("A single-line flag reason of at least three characters is required.");
    return this.#ssh("flag", packageBase(name), reason);
  }

  unflagPackage(name: string): Promise<CommandResult> {
    return this.#ssh("unflag", packageBase(name));
  }
  vote(name: string): Promise<CommandResult> {
    return this.#ssh("vote", packageBase(name));
  }
  unvote(name: string): Promise<CommandResult> {
    return this.#ssh("unvote", packageBase(name));
  }

  clonePackage(name: string, directory: string): Promise<CommandResult> {
    return this.#run("git", ["clone", "--", aurGitUrl(name), resolve(directory)]);
  }

  /** Push the current commit to the target AUR repository's master branch. No force push. */
  pushPackage(name: string, directory: string): Promise<CommandResult> {
    return this.#run("git", ["push", "--", aurGitUrl(name, "write"), "HEAD:refs/heads/master"], {
      cwd: resolve(directory),
    });
  }
}
