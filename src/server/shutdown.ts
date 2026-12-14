import { logger } from "./logger.js";

const shutdownLog = logger.child({ component: "shutdown" });
// Shutdown registry. Modules register cleanup hooks with onShutdown(); the
// SIGTERM/SIGINT handler in index.ts calls shutdown() once and exits.
//
// Hooks run in reverse registration order, so whatever was set up first is
// torn down last. db.ts is the first module index.ts loads, so its hook
// (checkpoint the WAL and close SQLite) runs after every other hook.
//
// Docker sends SIGKILL 10s after SIGTERM, so the whole run has an 8s deadline.
// A hook that throws or runs past its own timeout is recorded and the next
// hook still runs. Once the deadline has passed, the remaining hooks are still
// called (a synchronous hook such as closing SQLite still completes) but async
// work is no longer awaited.

export type ShutdownHook = () => void | Promise<void>;

export interface ShutdownHookOptions {
  /** Longest this hook is awaited before the next one starts. Capped by what is left of the deadline. */
  timeoutMs?: number;
}

export type HookStatus = "ok" | "error" | "timeout";

export interface HookResult {
  name: string;
  status: HookStatus;
  ms: number;
  error?: string;
}

export interface ShutdownSummary {
  reason: string;
  durationMs: number;
  /** True when the overall deadline or a hook's own timeout cut a hook short. */
  timedOut: boolean;
  hooks: HookResult[];
}

export interface ShutdownRegistryOptions {
  deadlineMs?: number;
  defaultHookTimeoutMs?: number;
  log?: (line: string) => void;
}

export const SHUTDOWN_DEADLINE_MS = 8000;
export const DEFAULT_HOOK_TIMEOUT_MS = 3000;

const TIMED_OUT = Symbol("timed-out");

export function createShutdownRegistry(opts: ShutdownRegistryOptions = {}) {
  const deadlineMs = opts.deadlineMs ?? SHUTDOWN_DEADLINE_MS;
  const defaultHookTimeoutMs = opts.defaultHookTimeoutMs ?? DEFAULT_HOOK_TIMEOUT_MS;
  const log = opts.log ?? ((line: string) => shutdownLog.info(line));

  const hooks: { name: string; fn: ShutdownHook; timeoutMs: number }[] = [];
  let running: Promise<ShutdownSummary> | null = null;

  function onShutdown(name: string, fn: ShutdownHook, hookOpts: ShutdownHookOptions = {}): void {
    hooks.push({ name, fn, timeoutMs: hookOpts.timeoutMs ?? defaultHookTimeoutMs });
  }

  function isShuttingDown(): boolean {
    return running !== null;
  }

  async function run(reason: string): Promise<ShutdownSummary> {
    const start = Date.now();
    const deadline = start + deadlineMs;
    const results: HookResult[] = [];
    log(`[shutdown] ${reason}: running ${hooks.length} hook(s), deadline ${deadlineMs}ms`);

    for (const hook of [...hooks].reverse()) {
      const hookStart = Date.now();
      const budget = Math.max(0, Math.min(hook.timeoutMs, deadline - hookStart));
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), budget);
      });
      let result: HookResult;
      try {
        // Promise.resolve().then() turns a synchronous throw into a rejection
        // and still lets a synchronous hook finish before a 0ms timer fires.
        const outcome = await Promise.race([Promise.resolve().then(hook.fn), timeout]);
        const ms = Date.now() - hookStart;
        result = outcome === TIMED_OUT ? { name: hook.name, status: "timeout", ms } : { name: hook.name, status: "ok", ms };
      } catch (err) {
        result = {
          name: hook.name,
          status: "error",
          ms: Date.now() - hookStart,
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        clearTimeout(timer);
      }
      results.push(result);
      log(`[shutdown] ${result.name}: ${result.status} in ${result.ms}ms${result.error ? ` (${result.error})` : ""}`);
    }

    const durationMs = Date.now() - start;
    const timedOut = durationMs >= deadlineMs || results.some((r) => r.status === "timeout");
    log(`[shutdown] done in ${durationMs}ms${timedOut ? " (timed out)" : ""}`);
    return { reason, durationMs, timedOut, hooks: results };
  }

  /** Runs every hook once. Later calls return the first call's promise. */
  function shutdown(reason: string): Promise<ShutdownSummary> {
    if (!running) running = run(reason);
    return running;
  }

  return { onShutdown, shutdown, isShuttingDown };
}

const registry = createShutdownRegistry();

export const onShutdown = registry.onShutdown;
export const shutdown = registry.shutdown;
export const isShuttingDown = registry.isShuttingDown;
