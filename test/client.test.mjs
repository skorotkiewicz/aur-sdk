import assert from "node:assert/strict";
import { test } from "node:test";
import { AUR_ORIGIN, AurClient, AurError } from "aur-maintainer-sdk";

const redirect = (location, headers = new Headers()) => {
  headers.set("location", location);
  return new Response(null, { status: 303, headers });
};
const rpc = (...results) => Response.json({ type: "search", version: 5, results });

function loginResponse(location = "/") {
  const headers = new Headers();
  headers.append("Set-Cookie", "AURREMEMBER=False; path=/; HttpOnly; Secure");
  headers.append("Set-Cookie", "AURSID=session-value; path=/; HttpOnly; Secure");
  return redirect(location, headers);
}

const loginOptions = { username: "archuser", password: "example secret&x" };

test("searches both maintainer roles and deduplicates results", async () => {
  const fields = [];
  const client = new AurClient({
    fetch: async (target, options) => {
      assert.equal(target.origin, AUR_ORIGIN);
      assert.equal(target.pathname, "/rpc/v5/search/archuser");
      assert.equal(options.headers.get("cookie"), null);
      fields.push(target.searchParams.get("by"));
      return fields.length === 1 ? rpc({ Name: "example" }) : rpc({ Name: "example" }, { Name: "other" });
    },
  });
  assert.deepEqual(
    (await client.maintainedBy("archuser")).map(({ Name }) => Name),
    ["example", "other"],
  );
  assert.deepEqual(fields, ["maintainer", "comaintainers"]);
});

test("keeps multi-package info URLs bounded and preserves unique names", async () => {
  const urls = [];
  const names = Array.from({ length: 60 }, (_, i) => `@${i}${"a".repeat(100)}`);
  const client = new AurClient({
    fetch: async (url) => {
      urls.push(url);
      assert.ok(url.href.length <= 4000);
      return rpc(...url.searchParams.getAll("arg[]").map((Name) => ({ Name })));
    },
  });
  assert.deepEqual(
    (await client.info([...names, names[0]])).map(({ Name }) => Name),
    names,
  );
  assert.ok(urls.length > 1);
});

test("parses comments and keeps the offset through a package-base redirect", async () => {
  const urls = [];
  const client = new AurClient({
    fetch: async (url) => {
      urls.push(`${url.pathname}${url.search}`);
      if (urls.length === 1) return redirect("/packages/example");
      return new Response(`<div id="pkgdetails"></div>
      <div class="package-comments"><div class="comments-header"><h3>Pinned Comments</h3></div>
        <h4 id="comment-42" class="comment-header">archuser commented on <a class="date">2025-03-03 15:10 (UTC)</a></h4>
        <div id="comment-42-content"><p>First &amp; second<br>Another line</p><pre>git log</pre><script>dropMe()</script></div>
      </div>
      <div class="package-comments"><div class="comments-header-nav"><a href="?O=40">4</a><a href="?O=20">Next</a></div>
        <h4 id="comment-42" class="comment-header">archuser commented on <a class="date">2025-03-03 15:10 (UTC)</a></h4>
        <div id="comment-42-content"><p>Duplicate</p></div>
      </div>`);
    },
  });
  const { comments, nextOffset } = await client.listComments("example", { offset: 10 });
  assert.deepEqual(urls, ["/pkgbase/example?O=10", "/packages/example?O=10"]);
  assert.equal(nextOffset, 20);
  assert.deepEqual(comments, [
    {
      id: "42",
      packageBase: "example",
      author: "archuser",
      body: "First & second\nAnother line\ngit log",
      dateText: "2025-03-03 15:10 (UTC)",
      postedAt: "2025-03-03T15:10:00.000Z",
      pinned: true,
      url: `${AUR_ORIGIN}/packages/example?O=10#comment-42`,
    },
  ]);
});

test("logs in, reads the account, posts and edits a comment, then logs out", async () => {
  const visited = [];
  const client = new AurClient({
    fetch: async (url, init) => {
      visited.push(url.pathname);
      assert.equal(url.origin, AUR_ORIGIN);
      assert.equal(init.redirect, "manual");
      if (url.pathname === "/login") {
        assert.equal(init.headers.get("cookie"), null);
        assert.equal(init.headers.get("referer"), `${AUR_ORIGIN}/login`);
        assert.equal(init.headers.get("origin"), AUR_ORIGIN);
        assert.equal(init.body.get("passwd"), loginOptions.password);
        assert.equal(init.body.get("user"), loginOptions.username);
        assert.equal(init.body.get("remember_me"), null);
        return loginResponse();
      }
      assert.equal(init.headers.get("cookie"), "AURSID=session-value");
      if (url.pathname === "/account/archuser") {
        assert.equal(init.method, "GET");
        return new Response(`<table class="arch-bio-entry"><tr><td><h3>archuser</h3>
        <table class="bio"><tr><th>Account Type:</th><td>User</td></tr><tr><th>Real Name:</th><td>Arch User</td></tr></table></td></tr></table>`);
      }
      if (url.pathname === "/pkgbase/example/comments") {
        assert.equal(init.body.get("comment"), "Thanks for the report!");
        assert.equal(init.body.get("enable_notifications"), "true");
        return redirect("/pkgbase/example#comment-42");
      }
      if (url.pathname === "/pkgbase/example/comments/42") {
        assert.equal(init.body.get("comment"), "Thanks, now fixed.");
        return redirect("/pkgbase/example#comment-42");
      }
      assert.equal(url.pathname, "/logout");
      return redirect("/");
    },
  });
  const session = await client.login(loginOptions);
  assert.equal(JSON.stringify(session), '{"username":"archuser"}');
  assert.equal((await session.getAccount()).realName, "Arch User");
  const posted = await session.postComment("example", "Thanks for the report!", { enableNotifications: true });
  assert.deepEqual(posted, { id: "42", url: `${AUR_ORIGIN}/pkgbase/example#comment-42` });
  assert.deepEqual(await session.editComment("example", posted.id, "Thanks, now fixed."), posted);
  await session.logout();
  await assert.rejects(session.getAccount(), { code: "auth" });
  assert.deepEqual(visited, [
    "/login",
    "/account/archuser",
    "/pkgbase/example/comments",
    "/pkgbase/example/comments/42",
    "/logout",
  ]);
});

test("does not follow a cross-origin redirect containing auth state", async () => {
  let calls = 0;
  const client = new AurClient({
    fetch: async () => (++calls === 1 ? loginResponse() : redirect("https://example.test/collect")),
  });
  const session = await client.login(loginOptions);
  await assert.rejects(session.getAccount(), { code: "protocol" });
  assert.equal(calls, 2);
});

test("does not retry mutations and exposes Retry-After", async () => {
  let calls = 0;
  const client = new AurClient({
    fetch: async () =>
      ++calls === 1 ? loginResponse() : new Response(null, { status: 429, headers: { "Retry-After": "12" } }),
  });
  const session = await client.login(loginOptions);
  await assert.rejects(session.postComment("example", "A comment"), (error) => {
    return error instanceof AurError && error.code === "rate_limit" && error.status === 429 && error.retryAfter === 12;
  });
  assert.equal(calls, 2);
});

test("rejects unsuccessful or expired web sessions without reporting success", async () => {
  const denied = new AurClient({ fetch: async () => new Response("Bad credentials") });
  await assert.rejects(denied.login(loginOptions), { code: "auth" });
  const missingCookie = new AurClient({ fetch: async () => redirect("/") });
  await assert.rejects(missingCookie.login(loginOptions), { code: "auth" });
  let calls = 0;
  const client = new AurClient({
    fetch: async () => (++calls === 1 ? loginResponse() : redirect("/login?next=/pkgbase/example")),
  });
  const session = await client.login(loginOptions);
  await assert.rejects(session.pinComment("example", "42"), { code: "auth" });
});
