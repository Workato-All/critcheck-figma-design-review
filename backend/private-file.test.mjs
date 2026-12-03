import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { restrictToOwner } from "./private-file.mjs";

const run = promisify(execFile);

test("restrictToOwner leaves a private file reachable by the current user only", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "private-file-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "secret.json");
  await writeFile(file, "{}\n", { mode: 0o666 });
  await restrictToOwner(file);

  if (process.platform === "win32") {
    const { stdout } = await run("icacls", [file]);
    const { stdout: who } = await run("whoami");
    const entries = stdout.match(/:\([^)]*\)/g) ?? [];
    assert.equal(entries.length, 1, `exactly one access entry, got: ${stdout}`);
    assert.match(entries[0], /\(F\)/, "full control");
    assert.ok(
      stdout.toLowerCase().includes(`${who.trim().toLowerCase()}:(f)`),
      `the only entry belongs to the current user (${who.trim()}): ${stdout}`,
    );
  } else {
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  }
});

test("restrictToOwner reports a clear error when the file does not exist", async () => {
  await assert.rejects(() => restrictToOwner(join(tmpdir(), "does-not-exist-" + Date.now())), /Could not restrict|ENOENT/);
});
