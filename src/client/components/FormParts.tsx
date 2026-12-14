import { c } from "../theme";

// Plain-text server message for a failed request, in the existing theme.
export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div role="alert" style={{
      marginTop: 8, marginBottom: 8, padding: "8px 12px", fontSize: 12, fontWeight: 700,
      color: c.danger, background: c.surface, border: `3px solid ${c.danger}`,
    }}>
      {message}
    </div>
  );
}

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 24 }}>
      <h3 style={{
        margin: "0 0 12px", fontSize: 13, textTransform: "uppercase",
        letterSpacing: "0.15em", color: c.textDim, fontWeight: 800,
      }}>
        {title}
      </h3>
      <div style={{
        background: c.surface, border: `4px solid ${c.border}`, borderRadius: 0,
        padding: 20, boxShadow: `6px 6px 0px 0px ${c.border}`,
      }}>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 16 }}>
      {/* biome-ignore lint/a11y/noLabelWithoutControl: moved unchanged from App.tsx (#28); linking labels to inputs is a follow-up */}
      <label style={{
        display: "block", fontSize: 12, color: c.textDim, marginBottom: 6,
        fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.1em",
      }}>{label}</label>
      {children}
    </div>
  );
}

export function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
      <span style={{ color: c.textDim, fontWeight: 700, textTransform: "uppercase", fontSize: 11, letterSpacing: "0.05em" }}>{label}</span>
      <span style={{ fontWeight: 800 }}>{value}</span>
    </div>
  );
}
