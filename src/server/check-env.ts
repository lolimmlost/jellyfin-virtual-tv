// Validates the environment before anything else runs. index.ts imports this
// first: ES modules run their imports in order, and db.ts opens the database
// as soon as it is imported, so the check has to happen in a module of its own.
// Keep it the first import in index.ts.
import { EnvError, envWarnings, getEnv } from "./env.js";
import { logger } from "./logger.js";

try {
  getEnv();
  for (const warning of envWarnings()) logger.warn(warning.replace(/^WARNING: /, ""));
} catch (err) {
  if (!(err instanceof EnvError)) throw err;
  // Straight to stderr: the process exits on the next line, and a pretty-printed
  // pino transport (dev) may not flush before it does.
  process.stderr.write(`ERROR: ${err.message}\n`);
  process.exit(1);
}
