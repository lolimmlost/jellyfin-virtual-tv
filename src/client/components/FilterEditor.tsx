import { useState, useEffect } from "react";
import type { ChannelFilter, JellyfinLibrary } from "../../shared/types";
import { c, font, inputStyle, buttonStyle } from "../theme";
import * as api from "../api";
import { Field } from "./FormParts";

// ── Filter Editor ───────────────────────────────────────────────

export function FilterEditor({ filters, onChange }: {
  filters: ChannelFilter;
  onChange: (f: ChannelFilter) => void;
}) {
  const [libraries, setLibraries] = useState<JellyfinLibrary[]>([]);
  const [availableGenres, setAvailableGenres] = useState<string[]>([]);

  useEffect(() => {
    api.listLibraries().then(setLibraries).catch(() => {});
    api.listGenres().then(setAvailableGenres).catch(() => {});
  }, []);

  function updateFilter<K extends keyof ChannelFilter>(key: K, value: ChannelFilter[K]) {
    onChange({ ...filters, [key]: value });
  }

  function toggleLibrary(itemId: string) {
    const current = filters.libraryIds || [];
    const next = current.includes(itemId)
      ? current.filter((id) => id !== itemId)
      : [...current, itemId];
    updateFilter("libraryIds", next.length > 0 ? next : undefined);
  }

  function toggleItemType(type: "Movie" | "Episode") {
    const current = filters.itemTypes || [];
    const next = current.includes(type)
      ? current.filter((t) => t !== type)
      : [...current, type];
    updateFilter("itemTypes", next.length > 0 ? next : undefined);
  }

  function toggleGenre(genre: string) {
    const current = filters.genres || [];
    const next = current.includes(genre)
      ? current.filter((g) => g !== genre)
      : [...current, genre];
    updateFilter("genres", next.length > 0 ? next : undefined);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Field label="Libraries">
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {libraries.map((lib) => {
            const selected = (filters.libraryIds || []).includes(lib.ItemId);
            return (
              <button key={lib.ItemId} type="button" onClick={() => toggleLibrary(lib.ItemId)} style={{
                ...buttonStyle, padding: "6px 14px", fontSize: 12,
                background: selected ? c.accent : c.surface,
                color: selected ? c.black : c.text,
              }}>
                {lib.Name}
              </button>
            );
          })}
          {libraries.length === 0 && (
            <span style={{ color: c.textDim, fontSize: 13, fontWeight: 700 }}>
              No libraries — check Jellyfin connection
            </span>
          )}
        </div>
        <span style={{ fontSize: 11, color: c.textDim, marginTop: 6, display: "block", fontWeight: 700, textTransform: "uppercase" }}>
          {filters.libraryIds?.length ? `${filters.libraryIds.length} selected` : "All libraries"}
        </span>
      </Field>

      <Field label="Item Types">
        <div style={{ display: "flex", gap: 8 }}>
          {(["Movie", "Episode"] as const).map((type) => {
            const selected = (filters.itemTypes || []).includes(type);
            return (
              <button key={type} type="button" onClick={() => toggleItemType(type)} style={{
                ...buttonStyle, padding: "6px 14px", fontSize: 12,
                background: selected ? c.accent : c.surface,
                color: selected ? c.black : c.text,
              }}>
                {type === "Episode" ? "TV Episodes" : "Movies"}
              </button>
            );
          })}
        </div>
        <span style={{ fontSize: 11, color: c.textDim, marginTop: 6, display: "block", fontWeight: 700, textTransform: "uppercase" }}>
          {filters.itemTypes?.length ? filters.itemTypes.join(", ") : "All types"}
        </span>
      </Field>

      <Field label="Genres">
        <GenrePicker
          availableGenres={availableGenres}
          selectedGenres={filters.genres || []}
          onToggle={toggleGenre}
        />
      </Field>

      <Field label="Tags">
        <TagInput
          values={filters.tags || []}
          onChange={(v) => updateFilter("tags", v.length > 0 ? v : undefined)}
          placeholder="Type a tag and press Enter"
        />
      </Field>

      <Field label="Exclude Genres">
        <TagInput
          values={filters.excludeGenres || []}
          onChange={(v) => updateFilter("excludeGenres", v.length > 0 ? v : undefined)}
          placeholder="e.g. Animation"
        />
      </Field>

      <Field label="Exclude Tags">
        <TagInput
          values={filters.excludeTags || []}
          onChange={(v) => updateFilter("excludeTags", v.length > 0 ? v : undefined)}
          placeholder="e.g. anime, adult animation"
        />
      </Field>

      <Field label="Title Match">
        <input
          value={filters.titleMatch || ""}
          onChange={(e) => updateFilter("titleMatch", e.target.value || undefined)}
          style={inputStyle}
          placeholder="e.g. Scream, Scary Movie, Tucker and Dale"
        />
      </Field>
    </div>
  );
}

// ── Genre Picker ───────────────────────────────────────────────

function GenrePicker({ availableGenres, selectedGenres, onToggle }: {
  availableGenres: string[];
  selectedGenres: string[];
  onToggle: (genre: string) => void;
}) {
  const [customInput, setCustomInput] = useState("");

  function handleCustomKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      const trimmed = customInput.trim();
      if (trimmed && !selectedGenres.includes(trimmed)) {
        onToggle(trimmed);
      }
      setCustomInput("");
    }
  }

  return (
    <div>
      {/* Selected genres */}
      {selectedGenres.length > 0 && (
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
          {selectedGenres.map((genre) => (
            <span key={genre} style={{
              display: "inline-flex", alignItems: "center", gap: 4,
              background: c.accent, color: c.black, padding: "2px 10px",
              border: `2px solid ${c.border}`, fontSize: 12, fontWeight: 800,
              fontFamily: font, textTransform: "uppercase",
            }}>
              {genre}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: moved unchanged from App.tsx (#28); keyboard access is a follow-up */}
              {/* biome-ignore lint/a11y/noStaticElementInteractions: moved unchanged from App.tsx (#28); keyboard access is a follow-up */}
              <span onClick={() => onToggle(genre)} style={{ cursor: "pointer", opacity: 0.7, marginLeft: 2, fontSize: 14 }}>x</span>
            </span>
          ))}
        </div>
      )}

      {/* Available genres grid */}
      {availableGenres.length > 0 && (
        <div style={{
          display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 8,
          maxHeight: 120, overflowY: "auto", padding: 4,
          background: c.bg, border: `2px solid ${c.border}30`,
        }}>
          {availableGenres.map((genre) => {
            const selected = selectedGenres.includes(genre);
            return (
              <button key={genre} type="button" onClick={() => onToggle(genre)} style={{
                background: selected ? c.accent : "transparent",
                color: selected ? c.black : c.textDim,
                border: `1px solid ${selected ? c.accent : c.border}40`,
                padding: "3px 10px", fontSize: 11, fontWeight: 700,
                fontFamily: font, cursor: "pointer", borderRadius: 0,
                transition: "all 0.1s",
              }}>
                {genre}
              </button>
            );
          })}
        </div>
      )}

      {/* Custom genre input */}
      <input
        value={customInput}
        onChange={(e) => setCustomInput(e.target.value)}
        onKeyDown={handleCustomKeyDown}
        style={{ ...inputStyle, fontSize: 12 }}
        placeholder="Or type a custom genre and press Enter"
      />
    </div>
  );
}

// ── Tag Input ───────────────────────────────────────────────────

function TagInput({ values, onChange, placeholder }: {
  values: string[];
  onChange: (v: string[]) => void;
  placeholder: string;
}) {
  const [input, setInput] = useState("");

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      const trimmed = input.trim();
      if (trimmed && !values.includes(trimmed)) {
        onChange([...values, trimmed]);
      }
      setInput("");
    }
    if (e.key === "Backspace" && input === "" && values.length > 0) {
      onChange(values.slice(0, -1));
    }
  }

  function removeTag(tag: string) {
    onChange(values.filter((v) => v !== tag));
  }

  return (
    <div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: values.length > 0 ? 8 : 0 }}>
        {values.map((tag) => (
          <span key={tag} style={{
            display: "inline-flex", alignItems: "center", gap: 4,
            background: c.accent, color: c.black, padding: "2px 10px",
            border: `2px solid ${c.border}`, fontSize: 12, fontWeight: 800,
            fontFamily: font, textTransform: "uppercase",
          }}>
            {tag}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: moved unchanged from App.tsx (#28); keyboard access is a follow-up */}
            {/* biome-ignore lint/a11y/noStaticElementInteractions: moved unchanged from App.tsx (#28); keyboard access is a follow-up */}
            <span onClick={() => removeTag(tag)} style={{ cursor: "pointer", opacity: 0.7, marginLeft: 2, fontSize: 14 }}>x</span>
          </span>
        ))}
      </div>
      <input
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={handleKeyDown}
        style={inputStyle}
        placeholder={values.length === 0 ? placeholder : "Add another..."}
      />
    </div>
  );
}
