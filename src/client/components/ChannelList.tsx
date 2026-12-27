import { useState, useEffect, useRef } from "react";
import type { Channel } from "../../shared/types";
import { c, font, inputStyle, buttonStyle } from "../theme";
import * as api from "../api";
import { parseKeywords, formatParsedFilters, summarizeFilters, STREAM_MODE_LABELS } from "../format";
import { ErrorNote } from "./FormParts";

// ── Channel List ────────────────────────────────────────────────

export function ChannelList({ channels, selectedId, onSelect }: {
  channels: Channel[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div style={{ flex: 1, overflowY: "auto" }}>
      {channels.map((ch) => {
        const active = selectedId === ch.id;
        return (
          // biome-ignore lint/a11y/useKeyWithClickEvents: moved unchanged from App.tsx (#28); keyboard access is a follow-up
          // biome-ignore lint/a11y/noStaticElementInteractions: moved unchanged from App.tsx (#28); keyboard access is a follow-up
          <div
            key={ch.id}
            className={active ? undefined : "vt-row"}
            onClick={() => onSelect(ch.id)}
            style={{
              padding: "12px 16px", cursor: "pointer",
              background: active ? c.surface : "transparent",
              borderLeft: active ? `4px solid ${c.accent}` : "4px solid transparent",
              borderBottom: `2px solid ${c.border}20`,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{
                color: c.black, fontSize: 12, fontWeight: 800, fontFamily: font,
                background: c.yellow, border: `2px solid ${c.border}`,
                padding: "1px 6px", minWidth: 28, textAlign: "center",
              }}>
                {ch.number}
              </span>
              <span style={{ fontSize: 14, fontWeight: 700 }}>{ch.name}</span>
            </div>
            <div style={{
              fontSize: 11, color: c.textDim, marginTop: 4, marginLeft: 44, fontWeight: 700,
              textTransform: "uppercase", letterSpacing: "0.05em",
              overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 220,
            }}>
              {ch.shuffleMode} · {STREAM_MODE_LABELS[ch.streamMode].toLowerCase()} · {summarizeFilters(ch.filters)}
            </div>
          </div>
        );
      })}
      {channels.length === 0 && (
        <div style={{ padding: 24, color: c.textDim, fontSize: 13, textAlign: "center", fontWeight: 700 }}>
          No channels yet.
        </div>
      )}
    </div>
  );
}

// ── Quick Create ──────────────────────────────────────────────

export function QuickCreate({ onCreated, existingCount }: {
  onCreated: (ch: Channel) => void;
  existingCount: number;
}) {
  const [input, setInput] = useState("");
  const [genres, setGenres] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ count: number; parsed: ReturnType<typeof parseKeywords> } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Fetch genres + tags once
  useEffect(() => {
    api.listGenres().then(setGenres).catch(() => {});
    api.listTags().then(setTags).catch(() => {});
  }, []);

  // Debounced preview
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (!input.trim() || genres.length === 0) { setPreview(null); return; }
    debounceRef.current = setTimeout(async () => {
      const parsed = parseKeywords(input, genres, tags);
      if (Object.keys(parsed.filters).length === 0) { setPreview(null); return; }
      try {
        const data = await api.previewChannelFilters(parsed.filters);
        setPreview({ count: data.count, parsed });
      } catch {}
    }, 400);
  }, [input, genres, tags]);

  async function handleCreate() {
    if (!preview) return;
    setLoading(true);
    const { name, filters } = preview.parsed;
    setError(null);
    try {
      const channel = await api.createChannel({
        name,
        number: existingCount + 1,
        filters,
        shuffleMode: "random",
      });
      onCreated(channel);
      setInput("");
      setPreview(null);
    } catch (err) {
      setError(api.errorMessage(err));
    }
    setLoading(false);
  }

  function handleBlankCreate() {
    setError(null);
    api.createChannel({
      name: `Channel ${existingCount + 1}`,
      number: existingCount + 1,
      filters: {},
      shuffleMode: "random",
    })
      .then(onCreated)
      .catch((err) => setError(api.errorMessage(err)));
  }

  const filtersText = preview ? formatParsedFilters(preview.parsed.filters) : "";

  return (
    <div>
      <div style={{ display: "flex", gap: 6 }}>
        <input
          value={input}
          onChange={(e) => { setInput(e.target.value); setError(null); }}
          onKeyDown={(e) => { if (e.key === "Enter" && preview) handleCreate(); }}
          placeholder="horror no anime movies..."
          style={{ ...inputStyle, flex: 1, fontSize: 12, padding: "8px 10px" }}
        />
        {input.trim() && preview ? (
          <button
            type="button"
            onClick={handleCreate}
            disabled={loading || preview.count === 0}
            style={{ ...buttonStyle, padding: "8px 12px", fontSize: 11, whiteSpace: "nowrap", opacity: preview.count === 0 ? 0.5 : 1 }}
          >
            Create
          </button>
        ) : (
          <button type="button" onClick={handleBlankCreate} style={{ ...buttonStyle, padding: "8px 12px", fontSize: 11, whiteSpace: "nowrap" }}>
            +
          </button>
        )}
      </div>
      {preview && (
        <div style={{ marginTop: 6, fontSize: 11, color: c.textDim, fontWeight: 700, lineHeight: 1.4 }}>
          <span style={{ color: preview.count > 0 ? c.success : c.danger }}>{preview.count} items</span>
          {filtersText && <span> · {filtersText}</span>}
        </div>
      )}
      <ErrorNote message={error} />
    </div>
  );
}
