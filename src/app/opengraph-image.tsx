import { ImageResponse } from "next/og";
import { MARK_COLORS, markSvg } from "@/components/brand/mark-geometry";

export const runtime = "nodejs";
export const contentType = "image/png";
export const alt = "Financial Coach — local-first personal AI financial coach";
export const size = { width: 1200, height: 630 };

/** The Tides abyss with two hub tides behind the mark (Satori: flexbox and gradients only). */
export default function OpengraphImage() {
  const mark = `data:image/svg+xml;base64,${Buffer.from(markSvg()).toString("base64")}`;
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        padding: "80px",
        backgroundColor: MARK_COLORS.abyss,
        backgroundImage: [
          "radial-gradient(circle at 12% 8%, rgba(116, 86, 255, 0.42), transparent 48%)",
          "radial-gradient(circle at 92% 96%, rgba(18, 180, 200, 0.36), transparent 52%)",
        ].join(", "),
        color: "#f2f6fc",
      }}
    >
      {/* biome-ignore lint/performance/noImgElement: Satori renders plain <img> */}
      <img src={mark} width={144} height={144} alt="" style={{ marginBottom: 48 }} />
      <div style={{ fontSize: 100, fontWeight: 700, letterSpacing: "-0.04em", lineHeight: 1 }}>
        Financial Coach
      </div>
      <div
        style={{
          fontSize: 42,
          marginTop: 28,
          color: "rgba(242, 246, 252, 0.76)",
          letterSpacing: "-0.01em",
        }}
      >
        Local-first personal AI financial coach
      </div>
      <div
        style={{
          marginTop: "auto",
          fontSize: 26,
          display: "flex",
          alignItems: "center",
          gap: 16,
          color: MARK_COLORS.brand,
        }}
      >
        Private by default · Open source · PSD2 Open Banking
      </div>
    </div>,
    { ...size },
  );
}
