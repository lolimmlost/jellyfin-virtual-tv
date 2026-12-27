import type { Channel, ChannelFilter } from "../shared/types";

export function formatTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatDuration(ticks: number): string {
  const mins = Math.round(ticks / 10_000_000 / 60);
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function formatDateHeader(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === tomorrow.toDateString()) return "Tomorrow";
  return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

// ── Keyword Parser ──────────────────────────────────────────────

const ITEM_TYPE_WORDS: Record<string, "Movie" | "Episode"> = {
  movies: "Movie", movie: "Movie", films: "Movie", film: "Movie",
  shows: "Episode", show: "Episode", tv: "Episode", episodes: "Episode", episode: "Episode", series: "Episode",
};

export function parseKeywords(
  input: string,
  knownGenres: string[],
  knownTags: string[],
): { name: string; filters: ChannelFilter } {
  const filters: ChannelFilter = {};
  const excludeGenres: string[] = [];
  const excludeTags: string[] = [];
  const genres: string[] = [];
  const tags: string[] = [];
  const itemTypes: ("Movie" | "Episode")[] = [];
  const titleParts: string[] = [];
  const nameWords: string[] = [];

  // Lowercase lookup maps
  const genreMap = new Map(knownGenres.map((g) => [g.toLowerCase(), g]));
  const tagMap = new Map(knownTags.map((t) => [t.toLowerCase(), t]));
  // Multi-word genres sorted longest first for greedy matching
  const multiWordGenres = knownGenres.filter((g) => g.includes(" ")).sort((a, b) => b.length - a.length);
  const multiWordTags = knownTags.filter((t) => t.includes(" ")).sort((a, b) => b.length - a.length);

  let remaining = input.trim();

  // Pass 1: extract "no X" / "not X" / "exclude X" patterns
  remaining = remaining.replace(/\b(?:no|not|exclude|without)\s+(\S+(?:\s+\S+)?)/gi, (_, term) => {
    const lower = term.toLowerCase();
    const genre = genreMap.get(lower);
    const tag = tagMap.get(lower);
    if (genre !== undefined) { excludeGenres.push(genre); }
    else if (tag !== undefined) { excludeTags.push(tag); }
    else { excludeTags.push(term); }
    return "";
  });

  // Pass 2: multi-word genre/tag match (greedy, longest first)
  for (const g of multiWordGenres) {
    const re = new RegExp(`\\b${g.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (re.test(remaining)) {
      genres.push(g);
      nameWords.push(g);
      remaining = remaining.replace(re, "");
    }
  }
  for (const t of multiWordTags) {
    const re = new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
    if (re.test(remaining)) {
      tags.push(t);
      nameWords.push(t);
      remaining = remaining.replace(re, "");
    }
  }

  // Pass 3: single-word matching
  const words = remaining.split(/\s+/).filter(Boolean);
  for (const w of words) {
    const lower = w.toLowerCase();
    if (lower === "only") continue;
    const genre = genreMap.get(lower);
    const tag = tagMap.get(lower);
    if (ITEM_TYPE_WORDS[lower] && !itemTypes.includes(ITEM_TYPE_WORDS[lower])) {
      itemTypes.push(ITEM_TYPE_WORDS[lower]);
    } else if (genre !== undefined) {
      genres.push(genre);
      nameWords.push(genre);
    } else if (tag !== undefined) {
      tags.push(tag);
      nameWords.push(tag);
    } else {
      titleParts.push(w);
      nameWords.push(w.charAt(0).toUpperCase() + w.slice(1));
    }
  }

  if (genres.length) filters.genres = genres;
  if (tags.length) filters.tags = tags;
  if (excludeGenres.length) filters.excludeGenres = excludeGenres;
  if (excludeTags.length) filters.excludeTags = excludeTags;
  if (itemTypes.length) filters.itemTypes = itemTypes;
  if (titleParts.length) filters.titleMatch = titleParts.join(", ");

  const name = nameWords.length > 0 ? nameWords.join(" ") : "New Channel";
  return { name, filters };
}

// ── Filter summaries ────────────────────────────────────────────

export function formatParsedFilters(f: ChannelFilter): string {
  const parts: string[] = [];
  if (f.genres?.length) parts.push(f.genres.join(", "));
  if (f.tags?.length) parts.push(`tags: ${f.tags.join(", ")}`);
  if (f.excludeGenres?.length) parts.push(`no ${f.excludeGenres.join(", ")}`);
  if (f.excludeTags?.length) parts.push(`no ${f.excludeTags.join(", ")}`);
  if (f.itemTypes?.length) parts.push(f.itemTypes.map((t) => t === "Movie" ? "Movies" : "Shows").join(", "));
  if (f.titleMatch) parts.push(`"${f.titleMatch}"`);
  return parts.join(" · ");
}

export function summarizeFilters(filters: ChannelFilter): string {
  const parts: string[] = [];
  if (filters.genres?.length) parts.push(filters.genres.slice(0, 2).join(", "));
  if (filters.itemTypes?.length) parts.push(filters.itemTypes.join("/"));
  if (filters.titleMatch) parts.push(`"${filters.titleMatch}"`);
  return parts.length > 0 ? parts.join(" · ") : "no filters";
}

export function formatGain(db: number): string {
  return db === 0 ? "0 dB" : `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;
}

export const STREAM_MODE_LABELS: Record<Channel["streamMode"], string> = {
  transcode: "Transcode",
  direct: "Direct",
  copy: "Passthrough",
};

export const STREAM_MODE_HELP: Record<Channel["streamMode"], string> = {
  transcode: "Normalizes all media to H.264+AAC — smooth transitions between episodes with different formats",
  direct: "Reads the original files and encodes them once — starts much faster; 4K and HDR still go through Jellyfin",
  copy: "Passes through original codecs — lower CPU but may glitch if episodes have different codecs/resolutions",
};
