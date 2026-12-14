// Validates the environment before anything else runs. index.ts imports this
// first: ES modules run their imports in order, and db.ts opens the database
// as soon as it is imported, so the check has to happen in a module of its own.
// Keep it the first import in index.ts.
import { EnvError, getEnv } from "./env.js";

try {
  getEnv();
} catch (err) {
  if (!(err instanceof EnvError)) throw err;
  console.error(`ERROR: ${err.message}`);
  process.exit(1);
}
