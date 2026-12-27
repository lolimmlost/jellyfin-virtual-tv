// Performance tracing rules for Sentry, shared by the server
// (src/server/instrument.ts) and the browser (src/client/sentry.ts). Pure, no
// SDK import, like sentry-scrub.ts.

/** Default share of requests traced: 10% in production, all of them elsewhere. */
export function defaultTracesSampleRate(nodeEnv: string | undefined): number {
  return nodeEnv === "production" ? 0.1 : 1.0;
}

// Never traced:
// - /iptv/stream/:id holds one response open for as long as someone watches,
//   so its span would last hours.
// - /iptv/hls/... is a playlist and segment request every few seconds per viewer.
// - /health (and /health/detailed) is polled by the Docker HEALTHCHECK.
const UNTRACED_PATHS = [/^\/iptv\/stream(\/|$)/, /^\/iptv\/hls(\/|$)/, /^\/health(\/|$)/];

/**
 * The path of a URL, path or "METHOD /path" span name: origin, query and
 * fragment removed. Returns "" when there is no path.
 */
export function pathOf(target: string): string {
  let value = target.trim().replace(/^[A-Z]+\s+(?=\/|[a-z]+:\/\/)/, "");
  const scheme = /^[a-z][a-z0-9+.-]*:\/\/[^/]*/i.exec(value);
  if (scheme) value = value.slice(scheme[0].length) || "/";
  return value.split(/[?#]/, 1)[0] ?? "";
}

/** True for requests that must never become a trace (streams, HLS, health checks). */
export function isUntracedRequest(target: string): boolean {
  const path = pathOf(target);
  return UNTRACED_PATHS.some((re) => re.test(path));
}

/** The parts of the SDK's sampling context that tracesSampler reads. */
export interface TracesSamplingInput {
  name: string;
  attributes?: Record<string, unknown>;
  normalizedRequest?: { url?: string };
  inheritOrSampleWith: (fallbackSampleRate: number) => number;
}

/**
 * tracesSampler: 0 for untraced requests, otherwise the parent trace's
 * decision (a page traced in the browser stays one trace on the server) or
 * `rate`. Only root spans are sampled, so this sees incoming requests and
 * page loads, never child spans.
 */
export function tracesSamplerFor(rate: number): (ctx: TracesSamplingInput) => number {
  return (ctx) => {
    const urlPath = ctx.attributes?.["url.path"];
    const candidates = [typeof urlPath === "string" ? urlPath : undefined, ctx.normalizedRequest?.url, ctx.name];
    if (candidates.some((c) => c && isUntracedRequest(c))) return 0;
    return ctx.inheritOrSampleWith(rate);
  };
}
