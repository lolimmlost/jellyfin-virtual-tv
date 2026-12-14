import { useState } from "react";
import type { Channel, ChannelFilter } from "../../shared/types";
import { c, buttonStyle } from "../theme";
import { formatGain } from "../format";
import { NowPlaying } from "./NowPlaying";
import { ScheduleGuide } from "./ScheduleGuide";
import { Section, DetailRow, ErrorNote } from "./FormParts";

// ── Channel Detail ──────────────────────────────────────────────

export function ChannelDetail({ channel, onEdit, onDelete, error }: {
  channel: Channel;
  onEdit: () => void;
  onDelete: () => void;
  error: string | null;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <div key={channel.id} className="vt-fadein">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 24 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 28, fontWeight: 800 }}>{channel.name}</h2>
          <span style={{ color: c.textDim, fontSize: 14, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" }}>
            Channel {channel.number} · {channel.shuffleMode} · {channel.streamMode === "copy" ? "passthrough" : "transcode"}
          </span>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" onClick={onEdit} style={buttonStyle}>Edit</button>
          {!confirmDelete ? (
            <button type="button" onClick={() => setConfirmDelete(true)} style={{
              ...buttonStyle, background: c.surface, color: c.danger,
              boxShadow: `3px 3px 0px 0px ${c.border}`,
            }}>
              Delete
            </button>
          ) : (
            <button type="button" onClick={() => { onDelete(); setConfirmDelete(false); }} style={{
              ...buttonStyle, background: c.danger, color: c.black,
            }}>
              Confirm
            </button>
          )}
        </div>
      </div>
      <ErrorNote message={error} />

      <Section title="Now Playing">
        <NowPlaying channelId={channel.id} />
      </Section>

      <div style={{ display: "flex", gap: 24 }}>
        <div style={{ flex: 1 }}>
          <Section title="Filters">
            <FilterSummary filters={channel.filters} />
          </Section>
        </div>
        <div style={{ flex: 1 }}>
          <Section title="Settings">
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <DetailRow label="Shuffle" value={channel.shuffleMode} />
              <DetailRow label="Stream" value={channel.streamMode === "copy" ? "Passthrough" : "Transcode"} />
              <DetailRow label="Audio" value={channel.audioLanguage || "eng"} />
              <DetailRow label="Loudness" value={channel.audioNormalize ? "Normalized" : "Off"} />
              <DetailRow label="Gain" value={formatGain(channel.audioGainDb ?? 0)} />
            </div>
          </Section>
        </div>
      </div>

      <Section title="48h Schedule">
        <ScheduleGuide channelId={channel.id} />
      </Section>
    </div>
  );
}

function FilterSummary({ filters }: { filters: ChannelFilter }) {
  const parts: string[] = [];
  if (filters.libraryIds?.length) parts.push(`${filters.libraryIds.length} libraries`);
  if (filters.itemTypes?.length) parts.push(filters.itemTypes.join(", "));
  if (filters.genres?.length) parts.push(`Genres: ${filters.genres.join(", ")}`);
  if (filters.tags?.length) parts.push(`Tags: ${filters.tags.join(", ")}`);
  if (filters.excludeGenres?.length) parts.push(`Exclude genres: ${filters.excludeGenres.join(", ")}`);
  if (filters.excludeTags?.length) parts.push(`Exclude tags: ${filters.excludeTags.join(", ")}`);
  if (filters.titleMatch) parts.push(`Title: "${filters.titleMatch}"`);

  if (parts.length === 0) {
    return <span style={{ color: c.textDim, fontSize: 14, fontWeight: 700 }}>No filters — all media included</span>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {parts.map((p) => (
        <span key={p} style={{ fontSize: 14, fontWeight: 700 }}>{p}</span>
      ))}
    </div>
  );
}
