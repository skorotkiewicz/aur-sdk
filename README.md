# AUR Maintainer SDK

A standalone, ESM-only TypeScript library for the [Arch User Repository](https://aur.archlinux.org). Requires Node.js 22 or later. This project is independent of Arch Linux.

[![View source on GitHub](https://img.shields.io/badge/GitHub-aur--sdk-181717?style=flat-square&logo=github)](https://github.com/skorotkiewicz/aur-sdk)
[![Published npm version](https://img.shields.io/npm/v/aur-maintainer-sdk?style=flat-square&logo=npm&label=npm&color=CB3837)](https://www.npmjs.com/package/aur-maintainer-sdk)

## Install from npm

```sh
npm install aur-maintainer-sdk
```

## Build from source

From the `aur-sdk` directory:

```sh
git clone https://github.com/skorotkiewicz/aur-sdk && cd aur-sdk
npm ci
npm test
npm pack
```

Then, from your application, run `npm install /path/to/aur-maintainer-sdk-0.1.0.tgz`. Use `npm run format` to format the SDK source.

## Public lookup

```ts
import { AurClient } from "aur-maintainer-sdk";

const aur = new AurClient();
const packages = await aur.maintainedBy("your-aur-username");
const { comments, nextOffset } = await aur.listComments("your-package");
if (nextOffset !== null) {
  const older = await aur.listComments("your-package", { offset: nextOffset });
  console.log(older.comments);
}
```

- `search(query, { by })` and `info(names)` use the public RPC v5 interface. `maintainedBy(username)` searches both maintainer roles; set `includeCoMaintained: false` to search just the primary role. Results use the original RPC field names.
- `listComments(packageBase, { offset })` reads one public package page and returns plain text, permalink, and pagination information. Account links, pinned markers, and UTC timestamps are parsed when available. It does not recursively crawl all pages or poll the AUR.
- HTTP calls take an optional `signal`. `AurError` exposes `code`, HTTP `status`, and `retryAfter` in seconds if the server provided it. Requests are not silently retried. Respect rate limits when making multiple requests.

## Website sessions and comments

Use authenticated methods in a **trusted Node.js process**, not a browser bundle or an endpoint that accepts arbitrary users' AUR credentials. The AUR does not provide an OAuth or public write API. The SDK submits the normal website forms; their markup and routes can change.

```ts
const session = await aur.login({
  username: process.env.AUR_USERNAME!,
  password: process.env.AUR_PASSWORD!,
});
try {
  const account = await session.getAccount();
  console.log(account.username);

  // Posting is an explicit write. Run it only when you intend to post.
  const posted = await session.postComment("your-package", "Thanks for the report. Fixed in 2.0!");
  console.log(posted.url);
} finally {
  await session.logout();
}
```

`getAccount()` reads your account summary and links to the official settings page. The SDK does not change passwords, emails, or SSH keys. In addition to posting, sessions can `editComment`, `deleteComment`, `pinComment`, `unpinComment`, and `setNotifications`. The AUR enforces permissions. Comments are package-level posts, not threaded replies.

The library does not log or persist the password or session cookie. The cookie lives in the session object in memory, and logout clears it locally even if the request fails. Do not log your own credentials or inject an untrusted custom fetch implementation. Writes are never automatically retried; if a connection drops during a write, check the website before submitting again.

## Git and SSH maintainer actions

```ts
import { AurSsh } from "aur-maintainer-sdk/ssh";

const ssh = new AurSsh();
console.log(await ssh.listRepositories());
// Use a trusted package checkout and commit PKGBUILD and .SRCINFO first.
// await ssh.pushPackage("your-package", "./your-package");
```

The SSH entry point uses your local `git` and `ssh`, never manages private keys, and has no dependency on website login. Register your public key on the AUR and verify/install the [official AUR host key](https://wiki.archlinux.org/title/Arch_User_Repository#Authentication) in `known_hosts` before running SSH commands. SSH actions include listing repositories, replacing keywords or co-maintainers, voting/unvoting, and flagging/unflagging packages. `clonePackage()` uses a public HTTPS remote; `pushPackage()` pushes `HEAD` to the specified AUR package's `master` without forcing. Replacing keywords or co-maintainers with `[]` clears the current list.

Run `npm test` for mock HTTP and SSH coverage. Tests never submit AUR credentials, post comments, or push to a repository.
