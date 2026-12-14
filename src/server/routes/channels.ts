import { Router } from "express";
import db, { rowToChannel, type ChannelRow } from "../db.js";
import { newId } from "../utils.js";
import { invalidateSchedule } from "../schedule.js";
import { fetchItemsForFilter } from "../jellyfin-client.js";
import { AUDIO_GAIN_DB_MIN, AUDIO_GAIN_DB_MAX, type Channel, type ChannelFilter } from "../../shared/types.js";

export const channelRouter = Router();

const VALID_SHUFFLE_MODES = ["random", "sequential"] as const;
const VALID_STREAM_MODES = ["transcode", "copy"] as const;

// Returns an error message, or null when the (optional) audio fields are valid.
// The gain is interpolated into an ffmpeg filter string, so it must be a
// finite number — never a string.
function validateAudioSettings(audioGainDb: unknown, audioNormalize: unknown): string | null {
  if (audioGainDb !== undefined &&
      (typeof audioGainDb !== "number" || !Number.isFinite(audioGainDb) ||
       audioGainDb < AUDIO_GAIN_DB_MIN || audioGainDb > AUDIO_GAIN_DB_MAX)) {
    return `audioGainDb must be a number between ${AUDIO_GAIN_DB_MIN} and ${AUDIO_GAIN_DB_MAX}`;
  }
  if (audioNormalize !== undefined && typeof audioNormalize !== "boolean") {
    return "audioNormalize must be a boolean";
  }
  return null;
}

// List all channels
channelRouter.get("/", (_req, res) => {
  const rows = db.prepare("SELECT * FROM channels ORDER BY number ASC").all() as ChannelRow[];
  const channels: Channel[] = rows.map(rowToChannel);
  res.json({ channels });
});

// Get single channel
channelRouter.get("/:id", (req, res) => {
  const row = db.prepare("SELECT * FROM channels WHERE id = ?").get(req.params.id) as ChannelRow | undefined;
  if (!row) {
    res.status(404).json({ error: "Channel not found" });
    return;
  }
  res.json({ channel: rowToChannel(row) });
});

// Create channel
channelRouter.post("/", (req, res) => {
  const { name, number, filters, shuffleMode, streamMode, audioLanguage, audioGainDb, audioNormalize, logoUrl } = req.body;

  if (!name || typeof name !== "string") {
    res.status(400).json({ error: "name is required" });
    return;
  }
  if (!number || typeof number !== "number" || number < 1) {
    res.status(400).json({ error: "number must be a positive integer" });
    return;
  }
  if (shuffleMode && !(VALID_SHUFFLE_MODES as readonly string[]).includes(shuffleMode)) {
    res.status(400).json({ error: "shuffleMode must be 'random' or 'sequential'" });
    return;
  }
  if (streamMode && !(VALID_STREAM_MODES as readonly string[]).includes(streamMode)) {
    res.status(400).json({ error: "streamMode must be 'transcode' or 'copy'" });
    return;
  }
  const audioError = validateAudioSettings(audioGainDb, audioNormalize);
  if (audioError) {
    res.status(400).json({ error: audioError });
    return;
  }

  const id = newId();
  const filtersJson = JSON.stringify(filters || {});

  try {
    db.prepare(`
      INSERT INTO channels (id, name, number, filters, shuffle_mode, stream_mode, audio_language, audio_gain_db, audio_normalize, logo_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, name, number, filtersJson, shuffleMode || "random", streamMode || "transcode", audioLanguage || "eng", audioGainDb ?? 0, audioNormalize ? 1 : 0, logoUrl || null);

    const row = db.prepare("SELECT * FROM channels WHERE id = ?").get(id) as ChannelRow;
    res.status(201).json({ channel: rowToChannel(row) });
  } catch (err: unknown) {
    if (err instanceof Error && (err as Error & { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") {
      res.status(409).json({ error: `Channel number ${number} is already taken` });
      return;
    }
    throw err;
  }
});

// Update channel
channelRouter.put("/:id", (req, res) => {
  const existing = db.prepare("SELECT * FROM channels WHERE id = ?").get(req.params.id) as ChannelRow | undefined;
  if (!existing) {
    res.status(404).json({ error: "Channel not found" });
    return;
  }

  const { name, number, filters, shuffleMode, streamMode, audioLanguage, audioGainDb, audioNormalize, logoUrl } = req.body;

  if (shuffleMode && !(VALID_SHUFFLE_MODES as readonly string[]).includes(shuffleMode)) {
    res.status(400).json({ error: "shuffleMode must be 'random' or 'sequential'" });
    return;
  }
  if (streamMode && !(VALID_STREAM_MODES as readonly string[]).includes(streamMode)) {
    res.status(400).json({ error: "streamMode must be 'transcode' or 'copy'" });
    return;
  }
  const audioError = validateAudioSettings(audioGainDb, audioNormalize);
  if (audioError) {
    res.status(400).json({ error: audioError });
    return;
  }

  const updated = {
    name: name ?? existing.name,
    number: number ?? existing.number,
    filters: filters !== undefined ? JSON.stringify(filters) : existing.filters,
    shuffle_mode: shuffleMode ?? existing.shuffle_mode,
    stream_mode: streamMode ?? existing.stream_mode,
    audio_language: audioLanguage ?? existing.audio_language,
    audio_gain_db: audioGainDb ?? existing.audio_gain_db,
    audio_normalize: audioNormalize !== undefined ? (audioNormalize ? 1 : 0) : existing.audio_normalize,
    logo_url: logoUrl !== undefined ? logoUrl : existing.logo_url,
  };

  try {
    db.prepare(`
      UPDATE channels
      SET name = ?, number = ?, filters = ?, shuffle_mode = ?, stream_mode = ?, audio_language = ?, audio_gain_db = ?, audio_normalize = ?, logo_url = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(updated.name, updated.number, updated.filters, updated.shuffle_mode, updated.stream_mode, updated.audio_language, updated.audio_gain_db, updated.audio_normalize, updated.logo_url, req.params.id);

    const row = db.prepare("SELECT * FROM channels WHERE id = ?").get(req.params.id) as ChannelRow;
    invalidateSchedule(req.params.id);
    res.json({ channel: rowToChannel(row) });
  } catch (err: unknown) {
    if (err instanceof Error && (err as Error & { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") {
      res.status(409).json({ error: `Channel number ${number} is already taken` });
      return;
    }
    throw err;
  }
});

// Preview filter results — returns count + sample items without creating a channel
channelRouter.post("/preview", async (req, res) => {
  const filters = (req.body.filters || {}) as ChannelFilter;
  const items = await fetchItemsForFilter(filters, 50);
  res.json({
    count: items.length,
    sample: items.slice(0, 10).map((i) => ({
      Id: i.Id,
      Name: i.Name,
      Type: i.Type,
      SeriesName: i.SeriesName,
      ImageTags: i.ImageTags,
      SeriesId: i.SeriesId,
    })),
  });
});

// Delete channel
channelRouter.delete("/:id", (req, res) => {
  const result = db.prepare("DELETE FROM channels WHERE id = ?").run(req.params.id);
  if (result.changes === 0) {
    res.status(404).json({ error: "Channel not found" });
    return;
  }
  invalidateSchedule(req.params.id);
  res.json({ deleted: req.params.id });
});

