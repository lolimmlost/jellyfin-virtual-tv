import { Router } from "express";
import db, { rowToChannel, type ChannelRow } from "../db.js";
import { newId } from "../utils.js";
import { invalidateSchedule } from "../schedule.js";
import { fetchItemsForFilter } from "../jellyfin-client.js";
import type { Channel, ChannelFilter } from "../../shared/types.js";
import { validateChannelInput } from "../channel-validation.js";
import { withChannelDefaults } from "../../shared/channel-defaults.js";

export const channelRouter = Router();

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

  const error = validateChannelInput(req.body, "create");
  if (error) {
    res.status(400).json({ error });
    return;
  }

  const ch = withChannelDefaults(
    { id: newId(), name, number, filters: filters || {}, shuffleMode, streamMode, audioLanguage, audioGainDb, audioNormalize, logoUrl },
    { blankAsMissing: true },
  );

  try {
    db.prepare(`
      INSERT INTO channels (id, name, number, filters, shuffle_mode, stream_mode, audio_language, audio_gain_db, audio_normalize, logo_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(ch.id, ch.name, ch.number, JSON.stringify(ch.filters), ch.shuffleMode, ch.streamMode, ch.audioLanguage, ch.audioGainDb, ch.audioNormalize ? 1 : 0, ch.logoUrl || null);

    const row = db.prepare("SELECT * FROM channels WHERE id = ?").get(ch.id) as ChannelRow;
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

  const error = validateChannelInput(req.body, "update");
  if (error) {
    res.status(400).json({ error });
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

