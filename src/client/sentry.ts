import { scrubBreadcrumb, scrubEvent, sentryDataCollection } from "../shared/sentry-scrub";

// Browser error tracking. The server tells us the DSN through
// /api/server-info. Without one, @sentry/react is never downloaded (it's a
// separate chunk), so the SDK can't make network calls.

interface ServerInfo {
  version?: string;
  sentryDsn?: string;
  sentryEnvironment?: string;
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

  const Sentry = await import("@sentry/react");
  Sentry.init({
    dsn: info.sentryDsn,
    release: info.version && info.version !== "unknown" ? info.version : undefined,
    environment: info.sentryEnvironment,
    dataCollection: sentryDataCollection(),
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
  });
  return true;
}
