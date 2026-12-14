import { useState, useEffect } from "react";
import type { Channel } from "../shared/types";
import { c, font, buttonStyle, componentCss } from "./theme";
import * as api from "./api";
import { ChannelList, QuickCreate } from "./components/ChannelList";
import { ChannelDetail } from "./components/ChannelDetail";
import { ChannelEditor } from "./components/ChannelEditor";

// ── Helpers ─────────────────────────────────────────────────────

function useIsMobile(breakpoint = 768) {
  const [isMobile, setIsMobile] = useState(window.innerWidth < breakpoint);
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [breakpoint]);
  return isMobile;
}

// ── Main App ────────────────────────────────────────────────────

export default function App() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<{ connected: boolean; serverName?: string } | null>(null);
  // Server message from the last failed save/delete, shown in the editor or
  // detail view it came from. Tagged with the selection and mode, so it goes
  // away when either changes.
  const [actionError, setActionError] = useState<{ key: string; message: string } | null>(null);
  const actionErrorKey = `${selectedId}:${editing}`;
  const visibleActionError = actionError?.key === actionErrorKey ? actionError.message : null;
  const showActionError = (err: unknown) => setActionError({ key: actionErrorKey, message: api.errorMessage(err) });
  const [showSidebar, setShowSidebar] = useState(true);
  const isMobile = useIsMobile();

  const selectedChannel = channels.find((c) => c.id === selectedId) || null;

  // Load font + neon animation
  useEffect(() => {
    if (!document.getElementById("font-space-grotesk")) {
      const link = document.createElement("link");
      link.id = "font-space-grotesk";
      link.rel = "stylesheet";
      link.href = "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700;800&display=swap";
      document.head.appendChild(link);
    }
    if (!document.getElementById("neon-keyframes")) {
      const style = document.createElement("style");
      style.id = "neon-keyframes";
      style.textContent = `${componentCss}
@keyframes neonFlicker {
  0%, 100% { text-shadow: 0 0 4px #FFD93D, 0 0 11px #FFD93D, 0 0 19px #FFD93D, 0 0 40px #FF6B6B, 0 0 80px #FF6B6B; opacity: 1; }
  18% { text-shadow: 0 0 4px #FFD93D, 0 0 11px #FFD93D, 0 0 19px #FFD93D, 0 0 40px #FF6B6B, 0 0 80px #FF6B6B; opacity: 1; }
  20% { text-shadow: none; opacity: 0.6; }
  22% { text-shadow: 0 0 4px #FFD93D, 0 0 11px #FFD93D, 0 0 19px #FFD93D, 0 0 40px #FF6B6B, 0 0 80px #FF6B6B; opacity: 1; }
  55% { text-shadow: 0 0 4px #FFD93D, 0 0 11px #FFD93D, 0 0 19px #FFD93D, 0 0 40px #FF6B6B, 0 0 80px #FF6B6B; opacity: 1; }
  57% { text-shadow: none; opacity: 0.5; }
  58% { text-shadow: 0 0 2px #FFD93D, 0 0 6px #FFD93D; opacity: 0.8; }
  60% { text-shadow: 0 0 4px #FFD93D, 0 0 11px #FFD93D, 0 0 19px #FFD93D, 0 0 40px #FF6B6B, 0 0 80px #FF6B6B; opacity: 1; }
}
@keyframes neonPulse {
  0%, 100% { text-shadow: 0 0 4px #FF6B6B, 0 0 10px #FF6B6B, 0 0 20px #FF6B6B, 0 0 40px #FF6B6B; }
  50% { text-shadow: 0 0 2px #FF6B6B, 0 0 5px #FF6B6B, 0 0 10px #FF6B6B; }
}
body { scrollbar-color: #3a3a3a #141414; scrollbar-width: thin; }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track { background: #141414; }
::-webkit-scrollbar-thumb { background: #3a3a3a; border: 2px solid #141414; }
::-webkit-scrollbar-thumb:hover { background: #555; }
button { transition: transform 0.08s ease, box-shadow 0.08s ease, background 0.15s, color 0.15s; }
button:not(:disabled) { cursor: pointer; }
button:not(:disabled):active { transform: translate(2px, 2px); }
button:disabled { cursor: not-allowed; }
input, select, textarea { transition: border-color 0.12s ease, background 0.15s; }
input:focus, select:focus, textarea:focus { border-color: #FFD93D !important; }
.vt-row { transition: background 0.12s ease, border-color 0.12s ease; }
.vt-row:hover { background: #1a1a1a !important; }
`;
      document.head.appendChild(style);
    }
  }, []);

  useEffect(() => {
    loadChannels();
    api.getJellyfinStatus()
      .then(setStatus)
      .catch(() => setStatus({ connected: false }));
  }, []);

  // Escape cancels the editor
  useEffect(() => {
    if (!editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEditing(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing]);

  function loadChannels() {
    api.listChannels()
      .then(setChannels)
      .catch((err) => console.error("Failed to load channels:", err));
  }

  async function createChannel() {
    const maxNum = channels.reduce((max, ch) => Math.max(max, ch.number), 0);
    const body = {
      name: `Channel ${maxNum + 1}`,
      number: maxNum + 1,
      filters: {},
      shuffleMode: "random" as const,
    };
    try {
      const channel = await api.createChannel(body);
      setChannels((prev) => [...prev, channel]);
      setSelectedId(channel.id);
      setEditing(true);
    } catch (err) {
      showActionError(err);
    }
  }

  async function saveChannel(updated: Channel) {
    setActionError(null);
    try {
      // Send the whole draft so a new setting is saved without listing it here.
      const { id, ...body } = updated;
      const channel = await api.updateChannel(id, body);
      setChannels((prev) => prev.map((ch) => (ch.id === channel.id ? channel : ch)));
      setEditing(false);
    } catch (err) {
      showActionError(err);
    }
  }

  async function deleteChannel(id: string) {
    setActionError(null);
    try {
      await api.deleteChannel(id);
      setChannels((prev) => prev.filter((ch) => ch.id !== id));
      if (selectedId === id) {
        setSelectedId(null);
        setEditing(false);
      }
    } catch (err) {
      showActionError(err);
    }
  }

  return (
    <div style={{
      background: c.bg, color: c.text, minHeight: "100vh", fontFamily: font,
      backgroundImage: "radial-gradient(#ffffff08 1.5px, transparent 1.5px)",
      backgroundSize: "20px 20px",
    }}>
      {/* Header */}
      <header style={{
        display: "flex", justifyContent: "space-between", alignItems: "center",
        padding: isMobile ? "12px 16px" : "16px 24px", borderBottom: `4px solid ${c.border}`, background: c.bg,
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <h1 style={{
            margin: 0, fontSize: 24, fontWeight: 800, color: c.text, fontFamily: font,
            background: c.accent, padding: "4px 14px", border: `4px solid ${c.border}`, lineHeight: 1.3,
            animation: "neonPulse 3s ease-in-out infinite",
          }}>Virtual TV</h1>
          <span style={{
            fontSize: 10, fontWeight: 800, fontFamily: font, color: c.textDim,
            textTransform: "uppercase", letterSpacing: "0.15em", lineHeight: 1,
          }}>
            <span style={{ display: "block", fontSize: 9, letterSpacing: "0.2em", opacity: 0.6 }}>by</span>
            <span style={{
              color: c.yellow, fontSize: 13, letterSpacing: "0.1em",
              animation: "neonFlicker 4s ease-in-out infinite",
            }}>AppaHouse</span>
          </span>
        </div>
        <StatusPill status={status} />
      </header>

      <div style={{ display: "flex", height: "calc(100vh - 61px)" }}>
        {/* Left panel: Channel list */}
        <div style={{
          width: isMobile ? "100%" : 300,
          borderRight: isMobile ? "none" : `4px solid ${c.border}`,
          display: (isMobile && !showSidebar) ? "none" : "flex",
          flexDirection: "column",
          background: c.bg,
        }}>
          <div style={{ padding: 16 }}>
            <QuickCreate
              onCreated={(ch) => {
                setChannels((prev) => [...prev, ch]);
                setSelectedId(ch.id);
                setEditing(true);
                if (isMobile) setShowSidebar(false);
              }}
              existingCount={channels.length}
            />
          </div>
          <ChannelList
            channels={channels}
            selectedId={selectedId}
            onSelect={(id) => { setSelectedId(id); setEditing(false); if (isMobile) setShowSidebar(false); }}
          />
        </div>

        {/* Right panel */}
        <div style={{
          flex: 1, overflowY: "auto", padding: isMobile ? 16 : 24,
          display: (isMobile && showSidebar) ? "none" : "block",
        }}>
          {isMobile && selectedChannel && (
            <button
              onClick={() => setShowSidebar(true)}
              style={{
                ...buttonStyle, marginBottom: 16, padding: "8px 14px",
                background: c.surface, color: c.text, fontSize: 12,
                boxShadow: `2px 2px 0px 0px ${c.border}`,
              }}
            >
              ← Channels
            </button>
          )}
          {selectedChannel && !editing && (
            <ChannelDetail
              channel={selectedChannel}
              onEdit={() => { setActionError(null); setEditing(true); }}
              onDelete={() => deleteChannel(selectedChannel.id)}
              error={visibleActionError}
            />
          )}
          {selectedChannel && editing && (
            <ChannelEditor
              key={selectedChannel.id}
              channel={selectedChannel}
              onSave={saveChannel}
              onCancel={() => setEditing(false)}
              error={visibleActionError}
            />
          )}
          {!selectedChannel && (
            <div style={{
              display: "flex", alignItems: "center", justifyContent: "center", height: "100%",
              color: c.textDim, fontSize: 16, fontWeight: 700, textTransform: "uppercase",
              letterSpacing: "0.1em",
            }}>
              Select a channel or create one
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Shared Components ───────────────────────────────────────────

function StatusPill({ status }: { status: { connected: boolean; serverName?: string } | null }) {
  if (!status) return <span style={{ color: c.textDim, fontSize: 13, fontFamily: font }}>Checking...</span>;
  const connected = status.connected;
  const label = connected ? `Connected to ${status.serverName}` : "Disconnected";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontFamily: font }}>
      <div style={{
        width: 12, height: 12, borderRadius: 0, border: `2px solid ${c.border}`,
        background: connected ? c.success : c.danger,
      }} />
      <span style={{ color: connected ? c.text : c.danger, fontWeight: 700 }}>{label}</span>
    </div>
  );
}
