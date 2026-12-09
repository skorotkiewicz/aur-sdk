import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { AurSsh, aurGitUrl } from "aur-maintainer-sdk/ssh";

const fakeRunner = () => {
  const commands = [];
  return {
    commands,
    run: async (...args) => {
      commands.push(args);
      return { stdout: " example\n*other\n", stderr: "" };
    },
  };
};

test("reads SSH repository names and quotes argument text", async () => {
  const { commands, run } = fakeRunner();
  const ssh = new AurSsh({ run });
  assert.deepEqual(await ssh.listRepositories(), ["example", "other"]);
  await ssh.flagPackage("example", "It's newer; use 2.0");
  assert.deepEqual(commands[1], [
    "ssh",
    [
      "-o",
      "BatchMode=yes",
      "-o",
      "StrictHostKeyChecking=yes",
      "--",
      "aur@aur.archlinux.org",
      "flag 'example' 'It'\\''s newer; use 2.0'",
    ],
  ]);
  assert.throws(() => ssh.setCoMaintainers("example", ["bad name"]), TypeError);
  assert.throws(() => ssh.setKeywords("../other", ["one"]), TypeError);
  assert.equal(commands.length, 2);
});

test("clones and pushes only to the specified AUR repo, without force", async () => {
  const { commands, run } = fakeRunner();
  const ssh = new AurSsh({ run });
  await ssh.clonePackage("example", "checkout");
  await ssh.pushPackage("example", "checkout");
  assert.equal(aurGitUrl("example"), "https://aur.archlinux.org/example.git");
  assert.deepEqual(commands[0], ["git", ["clone", "--", "https://aur.archlinux.org/example.git", resolve("checkout")]]);
  assert.deepEqual(commands[1], [
    "git",
    ["push", "--", "ssh://aur@aur.archlinux.org/example.git", "HEAD:refs/heads/master"],
    { cwd: resolve("checkout") },
  ]);
});
