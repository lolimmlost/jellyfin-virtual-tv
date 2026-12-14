import { useState } from "react";
import { AUDIO_GAIN_DB_MIN, AUDIO_GAIN_DB_MAX, type Channel } from "../../shared/types";
import { withChannelDefaults } from "../../shared/channel-defaults";
import { c, inputStyle, buttonStyle } from "../theme";
import { formatGain } from "../format";
import { ScheduleGuide } from "./ScheduleGuide";
import { Section, Field, ErrorNote } from "./FormParts";
import { FilterEditor } from "./FilterEditor";

// ── Channel Editor ──────────────────────────────────────────────

export function ChannelEditor({ channel, onSave, onCancel, error }: {
  channel: Channel;
  onSave: (ch: Channel) => void;
  onCancel: () => void;
  error: string | null;
}) {
  const [draft, setDraft] = useState<Channel>(() => withChannelDefaults(channel));
  const update = (patch: Partial<Channel>) => setDraft((d) => ({ ...d, ...patch }));
  const { name, number, shuffleMode, streamMode, audioLanguage, audioGainDb, audioNormalize, filters } = draft;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    onSave({ ...channel, ...draft });
  }

  return (
    <div className="vt-fadein" style={{ display: "flex", gap: 24 }}>
      {/* Editor form */}
      <form onSubmit={handleSubmit} style={{ flex: 1 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 24 }}>
          <h2 style={{ margin: 0, fontSize: 24, fontWeight: 800 }}>Edit Channel</h2>
          <div style={{ display: "flex", gap: 8 }}>
            <button type="button" onClick={onCancel} style={{
              ...buttonStyle, background: c.surface, color: c.text,
            }}>
              Cancel
            </button>
            <button type="submit" style={{ ...buttonStyle, background: c.accent, color: c.black }}>
              Save
            </button>
          </div>
        </div>
        <ErrorNote message={error} />

        <Section title="General">
          <Field label="Name">
            <input value={name} onChange={(e) => update({ name: e.target.value })} style={inputStyle} placeholder="e.g. Cartoon Network" />
          </Field>
          <Field label="Channel Number">
            <input type="number" value={number} onChange={(e) => update({ number: parseInt(e.target.value, 10) || 1 })} style={{ ...inputStyle, width: 100 }} min={1} />
          </Field>
          <Field label="Shuffle Mode">
            <div style={{ display: "flex", gap: 8 }}>
              {(["random", "sequential"] as const).map((mode) => (
                <button key={mode} type="button" onClick={() => update({ shuffleMode: mode })} style={{
                  ...buttonStyle,
                  background: shuffleMode === mode ? c.accent : c.surface,
                  color: shuffleMode === mode ? c.black : c.text,
                  padding: "8px 16px",
                }}>
                  {mode}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Stream Mode">
            <div style={{ display: "flex", gap: 8 }}>
              {([["transcode", "Transcode"], ["copy", "Passthrough"]] as const).map(([mode, label]) => (
                <button key={mode} type="button" onClick={() => update({ streamMode: mode })} style={{
                  ...buttonStyle,
                  background: streamMode === mode ? c.accent : c.surface,
                  color: streamMode === mode ? c.black : c.text,
                  padding: "8px 16px",
                }}>
                  {label}
                </button>
              ))}
            </div>
            <span style={{ fontSize: 11, color: c.textDim, marginTop: 6, display: "block", fontWeight: 700 }}>
              {streamMode === "transcode"
                ? "Normalizes all media to H.264+AAC — smooth transitions between episodes with different formats"
                : "Passes through original codecs — lower CPU but may glitch if episodes have different codecs/resolutions"}
            </span>
          </Field>
          <Field label="Audio Language">
            <div style={{ display: "flex", gap: 8 }}>
              {([["eng", "English"], ["jpn", "Japanese"], ["spa", "Spanish"]] as const).map(([code, label]) => (
                <button key={code} type="button" onClick={() => update({ audioLanguage: code })} style={{
                  ...buttonStyle,
                  background: audioLanguage === code ? c.accent : c.surface,
                  color: audioLanguage === code ? c.black : c.text,
                  padding: "8px 16px",
                }}>
                  {label}
                </button>
              ))}
            </div>
            <div style={{ marginTop: 8 }}>
              <input
                value={audioLanguage}
                onChange={(e) => update({ audioLanguage: e.target.value.toLowerCase() })}
                style={{ ...inputStyle, width: 120 }}
                placeholder="ISO 639-2 code"
              />
            </div>
            <span style={{ fontSize: 11, color: c.textDim, marginTop: 6, display: "block", fontWeight: 700 }}>
              Preferred audio track language (ISO 639-2 code). Falls back to first available track if not found.
            </span>
          </Field>
          <Field label="Loudness Normalization">
            <div style={{ display: "flex", gap: 8 }}>
              {([[false, "Off"], [true, "On"]] as const).map(([on, label]) => (
                <button key={label} type="button" onClick={() => update({ audioNormalize: on })} style={{
                  ...buttonStyle,
                  background: audioNormalize === on ? c.accent : c.surface,
                  color: audioNormalize === on ? c.black : c.text,
                  padding: "8px 16px",
                }}>
                  {label}
                </button>
              ))}
            </div>
            <span style={{ fontSize: 11, color: c.textDim, marginTop: 6, display: "block", fontWeight: 700 }}>
              Evens out volume between episodes and movies (EBU R128, -16 LUFS). Adds ~3s to tune-in.
            </span>
          </Field>
          <Field label={`Audio Gain: ${formatGain(audioGainDb)}`}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="range"
                min={AUDIO_GAIN_DB_MIN}
                max={AUDIO_GAIN_DB_MAX}
                step={0.5}
                value={audioGainDb}
                onChange={(e) => update({ audioGainDb: Number(e.target.value) })}
                style={{ flex: 1, accentColor: c.accent }}
              />
              <button type="button" onClick={() => update({ audioGainDb: 0 })} style={{
                ...buttonStyle, background: c.surface, color: c.text, padding: "8px 16px",
              }}>
                Reset
              </button>
            </div>
            <span style={{ fontSize: 11, color: c.textDim, marginTop: 6, display: "block", fontWeight: 700 }}>
              Applied after normalization.
            </span>
            <span style={{ fontSize: 11, color: c.textDim, marginTop: 10, display: "block", fontWeight: 700 }}>
              Audio changes apply on the next tune-in: after saving, stop playback and start the channel again.
              No tuner or guide refresh needed. Streams already playing keep their old settings.
            </span>
          </Field>
        </Section>

        <Section title="Content Filters">
          <p style={{ color: c.textDim, fontSize: 13, marginTop: 0, marginBottom: 16, fontWeight: 700 }}>
            Define what media this channel pulls from Jellyfin. Leave empty to include everything.
          </p>
          <FilterEditor filters={filters} onChange={(f) => update({ filters: f })} />
        </Section>
      </form>

      {/* Schedule preview sidebar */}
      <div style={{ width: 340, flexShrink: 0 }}>
        <div data-scroll-container style={{
          position: "sticky", top: 0,
          background: c.surface, border: `4px solid ${c.border}`,
          boxShadow: `6px 6px 0px 0px ${c.border}`, padding: 16,
          maxHeight: "calc(100vh - 120px)", overflowY: "auto",
        }}>
          <h3 style={{
            margin: "0 0 12px", fontSize: 13, textTransform: "uppercase",
            letterSpacing: "0.15em", color: c.textDim, fontWeight: 800,
          }}>
            48h Schedule Preview
          </h3>
          <ScheduleGuide
            channelId={channel.id}
            compact
            previewChannel={{ ...channel, ...draft }}
          />
        </div>
      </div>
    </div>
  );
}
