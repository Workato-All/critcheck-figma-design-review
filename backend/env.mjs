import { join } from "node:path";
import dotenv from "dotenv";

/** Shell values win; backend/.env overrides the project-root .env. */
export function loadBackendEnv(repoRoot, backendDir, env = process.env) {
  const inherited = new Set(Object.keys(env));
  for (const path of [join(repoRoot, ".env"), join(backendDir, ".env")]) {
    const { parsed } = dotenv.config({ path, processEnv: env, override: false });
    for (const [key, value] of Object.entries(parsed || {})) {
      if (!inherited.has(key)) env[key] = value;
    }
  }
}
