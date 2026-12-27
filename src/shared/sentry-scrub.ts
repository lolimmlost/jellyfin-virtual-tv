import { redactSecrets } from "../server/ffmpeg-filters.js";

// Scrubbing for Sentry events and breadcrumbs, shared by the server
// (src/server/instrument.ts) and the browser (src/client/sentry.ts). Pure, no
// SDK import, so tests and the client bundle don't pull in Sentry for it.
//
// The secret we care about is the Jellyfin API key. It shows up as
// `api_key=...` in stream URLs (and so in ffmpeg errors and fetch
// breadcrumbs), and as `Token="..."` in the MediaBrowser Authorization header.

const SECRET_KEY = /^(api_?key|x-emby-token|authorization)$/i;
const MAX_DEPTH = 6;

export function scrubText(text: string): string {
  return redactSecrets(text).replace(/(Token=")[^"]*/gi, "$1***");
}

// Walks strings, arrays and plain objects. Values under a secret-looking key
// are replaced outright; every other string is run through scrubText.
export function scrubValue<T>(value: T, depth = 0): T {
  if (typeof value === "string") return scrubText(value) as T;
  if (depth >= MAX_DEPTH || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SECRET_KEY.test(key) ? "***" : scrubValue(v, depth + 1);
  }
  return out as T;
}

export interface ScrubbableBreadcrumb {
  message?: string;
  data?: { [key: string]: unknown };
}

export interface ScrubbableEvent {
  message?: string;
  logentry?: { message?: string; params?: unknown[] };
  exception?: { values?: Array<{ value?: string }> };
  request?: { url?: string; query_string?: unknown };
  breadcrumbs?: ScrubbableBreadcrumb[];
}

export function scrubBreadcrumb<B extends ScrubbableBreadcrumb>(crumb: B): B {
  if (crumb.message) crumb.message = scrubText(crumb.message);
  if (crumb.data) crumb.data = scrubValue(crumb.data);
  return crumb;
}

// Used as beforeSend: scrubs the message, exception values, request URL and
// query, and the breadcrumbs attached to the event. Mutates and returns it.
export function scrubEvent<E extends ScrubbableEvent>(event: E): E {
  if (event.message) event.message = scrubText(event.message);
  if (event.logentry) {
    if (event.logentry.message) event.logentry.message = scrubText(event.logentry.message);
    if (event.logentry.params) event.logentry.params = scrubValue(event.logentry.params);
  }
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = scrubText(ex.value);
  }
  if (event.request) {
    if (event.request.url) event.request.url = scrubText(event.request.url);
    if (event.request.query_string !== undefined) {
      event.request.query_string = scrubValue(event.request.query_string);
    }
  }
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
  return event;
}

// Span attributes are flat, dotted keys (`url.full`,
// `http.request.header.authorization`), so the secret check looks at the last
// segment. Values may be plain or `{ value, type }` objects; scrubValue walks both.
const SECRET_ATTRIBUTE = /(^|\.)(api_?key|x-emby-token|authorization|cookie|set-cookie)$/i;

export interface ScrubbableSpan {
  name?: string;
  attributes?: { [key: string]: unknown };
}

// Used as beforeSendSpan (tracing): span names and attribute values carry
// request URLs, e.g. an outgoing Jellyfin call with `?api_key=`. Mutates and
// returns the span, which must not be dropped here.
export function scrubSpan<S extends ScrubbableSpan>(span: S): S {
  if (span.name) span.name = scrubText(span.name);
  if (span.attributes) {
    const out: { [key: string]: unknown } = {};
    for (const [key, value] of Object.entries(span.attributes)) {
      out[key] = SECRET_ATTRIBUTE.test(key) ? "***" : scrubValue(value);
    }
    span.attributes = out;
  }
  return span;
}

// What the SDK may collect, on both sides: no bodies, cookies, headers or
// user info. (SDK v11 dropped `sendDefaultPii` for this option.)
export function sentryDataCollection() {
  return { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [] };
}
