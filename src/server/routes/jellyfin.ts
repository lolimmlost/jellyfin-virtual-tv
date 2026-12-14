import { Router } from "express";
import type { JellyfinLibrary } from "../../shared/types.js";
import { getEnv } from "../env.js";
import { asyncHandler, notConfigured, upstream, validation } from "../errors.js";
import { redactSecrets } from "../ffmpeg-filters.js";
import { logger } from "../logger.js";

const log = logger.child({ component: "jellyfin" });

export const jellyfinRouter = Router();

const { JELLYFIN_URL, JELLYFIN_API_KEY } = getEnv();

const authHeaders = {
  Authorization: `MediaBrowser Token="${JELLYFIN_API_KEY}"`,
};

const FETCH_TIMEOUT_MS = 15_000;

// Jellyfin fetch errors can carry internal URLs (and the api_key in a query
// string), so the cause is logged here and only a fixed message goes back.
function logJellyfinFailure(route: string, cause: unknown): void {
  const text = cause instanceof Error ? cause.message : String(cause);
  log.error({ route, err: redactSecrets(text) }, "Jellyfin request failed");
}

function requireConfig(): void {
  if (!JELLYFIN_URL || !JELLYFIN_API_KEY) {
    throw notConfigured("JELLYFIN_URL and JELLYFIN_API_KEY must be set");
  }
}

// Fetches a Jellyfin endpoint and returns its JSON. Any failure (network,
// timeout, non-2xx, bad JSON) becomes a 502 with a fixed message.
async function jellyfinJson(route: string, url: string): Promise<unknown> {
  let response: globalThis.Response;
  try {
    response = await fetch(url, {
      headers: authHeaders,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    logJellyfinFailure(route, err);
    throw upstream("Jellyfin request failed");
  }
  if (!response.ok) {
    logJellyfinFailure(route, `Jellyfin returned ${response.status}`);
    throw upstream("Jellyfin request failed", { status: response.status });
  }
  try {
    return await response.json();
  } catch (err) {
    logJellyfinFailure(route, err);
    throw upstream("Jellyfin request failed");
  }
}

jellyfinRouter.get("/status", asyncHandler(async (_req, res) => {
  if (!JELLYFIN_URL) {
    res.json({ connected: false, error: "JELLYFIN_URL not set" });
    return;
  }

  try {
    const response = await fetch(`${JELLYFIN_URL}/System/Info/Public`, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      res.json({ connected: false, error: `Jellyfin returned ${response.status}` });
      return;
    }
    const data = await response.json();
    res.json({
      connected: true,
      serverName: data.ServerName,
      version: data.Version,
    });
  } catch (err) {
    logJellyfinFailure("status", err);
    res.json({ connected: false, error: "Connection failed" });
  }
}));

jellyfinRouter.get("/libraries", asyncHandler(async (_req, res) => {
  requireConfig();
  const data = (await jellyfinJson("libraries", `${JELLYFIN_URL}/Library/VirtualFolders`)) as JellyfinLibrary[];
  const libraries: JellyfinLibrary[] = data.map((lib) => ({
    Name: lib.Name,
    CollectionType: lib.CollectionType,
    ItemId: lib.ItemId,
    Locations: lib.Locations,
  }));
  res.json({ libraries });
}));

jellyfinRouter.get("/genres", asyncHandler(async (_req, res) => {
  requireConfig();
  const data = (await jellyfinJson(
    "genres",
    `${JELLYFIN_URL}/Genres?sortBy=SortName&sortOrder=Ascending`,
  )) as { Items: { Name: string }[] };
  const genres: string[] = data.Items.map((g) => g.Name);
  res.json({ genres });
}));

jellyfinRouter.get("/tags", asyncHandler(async (_req, res) => {
  requireConfig();
  // Jellyfin doesn't have a dedicated tags endpoint — query items and aggregate
  const params = new URLSearchParams({
    includeItemTypes: "Series,Movie",
    recursive: "true",
    fields: "Tags",
    limit: "500",
  });
  const data = (await jellyfinJson("tags", `${JELLYFIN_URL}/Items?${params.toString()}`)) as {
    Items?: { Tags?: string[] }[];
  };
  const tagSet = new Set<string>();
  for (const item of data.Items || []) {
    for (const tag of item.Tags || []) {
      tagSet.add(tag);
    }
  }
  const tags = [...tagSet].sort();
  res.json({ tags });
}));

jellyfinRouter.get("/items", asyncHandler(async (req, res) => {
  requireConfig();

  const parentId = req.query.parentId as string;
  const limit = req.query.limit || "50";

  if (!parentId) throw validation("parentId query parameter is required");

  const params = new URLSearchParams({
    parentId,
    includeItemTypes: "Movie,Episode",
    recursive: "true",
    fields: "Path,Genres,Tags,Overview",
    limit: String(limit),
  });
  const data = (await jellyfinJson("items", `${JELLYFIN_URL}/Items?${params.toString()}`)) as {
    Items: unknown[];
    TotalRecordCount: number;
  };
  res.json({ items: data.Items, totalCount: data.TotalRecordCount });
}));
