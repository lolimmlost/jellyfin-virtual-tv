import { scrubBreadcrumb, scrubEvent, scrubSpan, sentryDataCollection } from "../shared/sentry-scrub";
import { isUntracedRequest } from "../shared/sentry-tracing";

// Browser error tracking. The server tells us the DSN through
// /api/server-info. Without one, @sentry/react is never downloaded (it's a
// separate chunk), so the SDK can't make network calls.

interface ServerInfo {
  version?: string;
  sentryDsn?: string;
  sentryEnvironment?: string;
  /** Share of page loads traced, the server's own rate (#68). Absent: no tracing. */
  sentryTracesSampleRate?: number;
}

export async function initClientSentry(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  let info: ServerInfo;
  try {
    const res = await fetchImpl("/api/server-info");
    if (!res.ok) return false;
    info = (await res.json()) as ServerInfo;
  } catch {
    return false;
  }
  if (!info.sentryDsn) return false;

  const rate = typeof info.sentryTracesSampleRate === "number" ? info.sentryTracesSampleRate : undefined;

  const Sentry = await import("@sentry/react");
  Sentry.init({
    dsn: info.sentryDsn,
    release: info.version && info.version !== "unknown" ? info.version : undefined,
    environment: info.sentryEnvironment,
    dataCollection: sentryDataCollection(),
    // Page loads and the /api calls they make. No spans for stream, HLS or
    // health requests, same rule as the server's sampler.
    integrations:
      rate === undefined
        ? []
        : [Sentry.browserTracingIntegration({ shouldCreateSpanForRequest: (url) => !isUntracedRequest(url) })],
    tracesSampleRate: rate,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
    beforeSendSpan: (span) => scrubSpan(span),
  });
  return true;
}
