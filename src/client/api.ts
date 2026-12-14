import type { Channel, ChannelFilter, JellyfinItem, JellyfinLibrary, ScheduleSlot } from "../shared/types";

// Every request the UI makes goes through apiFetch, so a failed request always
// surfaces the server's message. Kept in one module so anything embedding
// NowPlaying / ScheduleGuide outside this app can swap the data source.

// Thrown for any non-2xx response, or when the server can't be reached.
// `message` is the server's envelope message, safe to show to the user.
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// Reads the server's error body: { code, message } (the envelope), or the
// older { error } shape a few /iptv routes still return.
function toApiError(status: number, body: unknown): ApiError {
  if (isRecord(body)) {
    if (typeof body.message === "string") {
      return new ApiError(status, typeof body.code === "string" ? body.code : "http_error", body.message);
    }
    if (typeof body.error === "string") {
      return new ApiError(status, "http_error", body.error);
    }
  }
  return new ApiError(status, "http_error", `Request failed (${status})`);
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (err) {
    // Let callers tell a cancelled request apart from a failed one.
    if ((err as { name?: string })?.name === "AbortError") throw err;
    throw new ApiError(0, "network", "Could not reach the server");
  }

  let body: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }

  if (!res.ok) throw toApiError(res.status, body);
  return body as T;
}

// Message to show for a failed request.
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return "Something went wrong";
}

function jsonInit(method: string, body: unknown, signal?: AbortSignal): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  };
}

// ── Channels ─────────────────────────────────────────────────────

export type ChannelInput = Partial<Omit<Channel, "id">>;

export async function listChannels(): Promise<Channel[]> {
  const data = await apiFetch<{ channels?: Channel[] }>("/api/channels");
  return data.channels || [];
}

export async function createChannel(input: ChannelInput): Promise<Channel> {
  const data = await apiFetch<{ channel: Channel }>("/api/channels", jsonInit("POST", input));
  return data.channel;
}

export async function updateChannel(id: string, input: ChannelInput): Promise<Channel> {
  const data = await apiFetch<{ channel: Channel }>(`/api/channels/${id}`, jsonInit("PUT", input));
  return data.channel;
}

export async function deleteChannel(id: string): Promise<void> {
  await apiFetch<{ deleted: string }>(`/api/channels/${id}`, { method: "DELETE" });
}

export async function previewChannelFilters(
  filters: ChannelFilter,
): Promise<{ count: number; sample: Partial<JellyfinItem>[] }> {
  return apiFetch("/api/channels/preview", jsonInit("POST", { filters }));
}

// ── Jellyfin ─────────────────────────────────────────────────────

export interface JellyfinStatus {
  connected: boolean;
  serverName?: string;
  version?: string;
  error?: string;
}

export async function getJellyfinStatus(): Promise<JellyfinStatus> {
  return apiFetch<JellyfinStatus>("/api/jellyfin/status");
}

export async function listLibraries(): Promise<JellyfinLibrary[]> {
  const data = await apiFetch<{ libraries?: JellyfinLibrary[] }>("/api/jellyfin/libraries");
  return data.libraries || [];
}

export async function listGenres(): Promise<string[]> {
  const data = await apiFetch<{ genres?: string[] }>("/api/jellyfin/genres");
  return data.genres || [];
}

export async function listTags(): Promise<string[]> {
  const data = await apiFetch<{ tags?: string[] }>("/api/jellyfin/tags");
  return data.tags || [];
}

// ── Guide (/iptv) ────────────────────────────────────────────────

export interface NowPlayingData {
  channel: string;
  nowPlaying: string | null;
  offsetSeconds?: number;
  startTime?: string;
  endTime?: string;
}

export async function getNowPlaying(channelId: string): Promise<NowPlayingData> {
  return apiFetch<NowPlayingData>(`/iptv/now/${channelId}`);
}

export async function getSchedule(channelId: string, signal?: AbortSignal): Promise<{ slots?: ScheduleSlot[] }> {
  return apiFetch(`/iptv/schedule/${channelId}`, { signal });
}

export async function getSchedulePreview(channel: Channel, signal?: AbortSignal): Promise<{ slots?: ScheduleSlot[] }> {
  return apiFetch("/iptv/schedule/preview", jsonInit("POST", { channel }, signal));
}
