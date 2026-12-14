// In-memory runtime stats for health diagnostics.
// Tracks active streams and recent errors — no persistence, resets on restart.

interface StreamEntry {
  channelId: string;
  startedAt: number;
}

interface ErrorEntry {
  message: string;
  timestamp: string;
}

export interface StreamEndOptions {
  // True when the server stopped ffmpeg itself (viewer disconnected, HLS
  // session torn down). ffmpeg exits non-zero on SIGTERM, so without this
  // every tune-out would count as a failure.
  stoppedByUs: boolean;
}

const MAX_ERRORS = 50;

export function createStreamStats() {
  const activeStreams = new Map<number, StreamEntry>();
  let nextStreamId = 0;
  let totalStreamStarts = 0;
  let totalStreamFailures = 0;
  const recentErrors: ErrorEntry[] = [];

  function trackStreamStart(channelId: string): number {
    const id = nextStreamId++;
    activeStreams.set(id, { channelId, startedAt: Date.now() });
    totalStreamStarts++;
    return id;
  }

  function trackStreamEnd(streamId: number, exitCode: number | null, { stoppedByUs }: StreamEndOptions): void {
    activeStreams.delete(streamId);
    if (!stoppedByUs && exitCode !== null && exitCode !== 0) {
      totalStreamFailures++;
    }
  }

  function trackError(message: string): void {
    recentErrors.push({ message, timestamp: new Date().toISOString() });
    if (recentErrors.length > MAX_ERRORS) {
      recentErrors.shift();
    }
  }

  function getStreamStats() {
    const now = Date.now();
    const oneHourAgo = new Date(now - 60 * 60 * 1000).toISOString();
    const recentFailureCount = recentErrors.filter((e) => e.timestamp > oneHourAgo).length;
    const lastError = recentErrors[recentErrors.length - 1] ?? null;

    return {
      active: activeStreams.size,
      totalStarts: totalStreamStarts,
      totalFailures: totalStreamFailures,
      recentFailures: recentFailureCount,
      lastError: lastError?.message ?? null,
      lastErrorAt: lastError?.timestamp ?? null,
    };
  }

  return { trackStreamStart, trackStreamEnd, trackError, getStreamStats };
}

// Process-wide instance used by the server.
const defaultStats = createStreamStats();

export const trackStreamStart = defaultStats.trackStreamStart;
export const trackStreamEnd = defaultStats.trackStreamEnd;
export const trackError = defaultStats.trackError;
export const getStreamStats = defaultStats.getStreamStats;
