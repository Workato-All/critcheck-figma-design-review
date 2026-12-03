import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadBackendEnv } from "./env.mjs";

test("configuration preserves shell values, uses documented files, and ignores parent .env", async () => {
  const outer = await mkdtemp(join(tmpdir(), "design-check-env-"));
  const root = join(outer, "project");
  const backend = join(root, "backend");
  try {
    await mkdir(backend, { recursive: true });
    await writeFile(join(outer, ".env"), "AUTH_TOKEN=parent\nEVENTS_URL=https://parent.invalid\nPARENT_ONLY=unexpected\n");
    await writeFile(join(root, ".env"), "AUTH_TOKEN=project\nEVENTS_URL=https://project.invalid\nREVIEW_MODEL=project-model\n");
    await writeFile(join(backend, ".env"), "AUTH_TOKEN=backend\nREVIEW_MODEL=backend-model\n");
    const env = { AUTH_TOKEN: "shell" };
    loadBackendEnv(root, backend, env);
    assert.deepEqual(env, {
      AUTH_TOKEN: "shell", EVENTS_URL: "https://project.invalid", REVIEW_MODEL: "backend-model",
    });
    const fileEnv = {};
    loadBackendEnv(root, backend, fileEnv);
    assert.equal(fileEnv.AUTH_TOKEN, "backend");
    assert.equal(fileEnv.PARENT_ONLY, undefined);
  } finally {
    await rm(outer, { recursive: true, force: true });
  }
});
