import { useEffect, useMemo, useState } from "react";
import { api } from "@/api/client";
import type { DisplayThemeId } from "@/styles/themes";

interface ChristmasQrCodeProps {
  /** Current live URL from snapshot.network (triggers reload if IP/port changes). */
  url: string;
  /** Which endpoint QR matrix to request from /api/qr. Defaults to "buzzer". */
  target?: "buzzer" | "host";
  snowEnabled?: boolean;
  /** Active display theme. When "jeopardy", renders clean blue/white/gold studio styling. */
  theme?: DisplayThemeId;
  /** Override festive chrome (defaults to theme !== "jeopardy"). */
  festive?: boolean;
  /** Minimal high-contrast rendering without decorative chrome or center medallion for small sizes. */
  compact?: boolean;
  className?: string;
}

interface QrData {
  url: string;
  size: number;
  matrix: boolean[][];
}

const QR_STORAGE_PREFIX = "jeopardy_qr_cache_v1:";
const qrMemoryCache = new Map<string, QrData>();

function qrCacheKey(target: "buzzer" | "host", url: string): string {
  return `${target}:${url}`;
}

function isValidQrData(value: unknown): value is QrData {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<QrData>;
  return (
    typeof candidate.url === "string" &&
    typeof candidate.size === "number" &&
    candidate.size > 0 &&
    Array.isArray(candidate.matrix) &&
    candidate.matrix.length === candidate.size &&
    candidate.matrix.every((row) => Array.isArray(row) && row.length === candidate.size)
  );
}

function readCachedQr(target: "buzzer" | "host", url: string): QrData | null {
  if (!url) return null;
  const key = qrCacheKey(target, url);
  const memHit = qrMemoryCache.get(key);
  if (memHit && memHit.url === url) {
    return memHit;
  }
  try {
    const raw = window.sessionStorage.getItem(`${QR_STORAGE_PREFIX}${target}`);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (isValidQrData(parsed) && parsed.url === url) {
      qrMemoryCache.set(key, parsed);
      return parsed;
    }
  } catch {
    // Ignore storage access or JSON parse errors
  }
  return null;
}

function writeCachedQr(target: "buzzer" | "host", data: QrData): void {
  qrMemoryCache.set(qrCacheKey(target, data.url), data);
  try {
    const payload: QrData = { url: data.url, size: data.size, matrix: data.matrix };
    window.sessionStorage.setItem(`${QR_STORAGE_PREFIX}${target}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function isFinderEye(r: number, c: number, size: number): boolean {
  const topLeft = r < 7 && c < 7;
  const topRight = r < 7 && c >= size - 7;
  const bottomLeft = r >= size - 7 && c < 7;
  return topLeft || topRight || bottomLeft;
}

function isTimingLine(r: number, c: number): boolean {
  return r === 6 || c === 6;
}

function FinderEye({ x, y, festive }: { x: number; y: number; festive: boolean }) {
  return (
    <g transform={`translate(${x}, ${y})`}>
      {/* Outer 7x7 rounded frame (strict 1:1:3:1:1 finder contrast) */}
      <rect
        x={0}
        y={0}
        width={7}
        height={7}
        rx={festive ? 1.15 : 0.75}
        fill={festive ? "#0a3a22" : "#163087"}
      />
      {/* Inner 5x5 crisp white gap */}
      <rect x={1} y={1} width={5} height={5} rx={festive ? 0.7 : 0.4} fill="#ffffff" />
      {/* Solid 3x3 high-contrast center square */}
      <rect
        x={2}
        y={2}
        width={3}
        height={3}
        rx={festive ? 0.5 : 0.25}
        fill={festive ? "#9e171d" : "#0a1540"}
      />
    </g>
  );
}

function CornerHolly({ x, y, rotate }: { x: number; y: number; rotate: number }) {
  return (
    <g transform={`translate(${x}, ${y}) rotate(${rotate})`}>
      {/* Two crisp evergreen holly leaves */}
      <path
        d="M 0 0 C 0.8 -1.2, 2.4 -1.2, 3.2 -0.2 C 2.3 0.7, 0.9 0.8, 0 0 Z"
        fill="#14532d"
      />
      <path
        d="M 0 0 C -1.2 0.8, -1.2 2.4, -0.2 3.2 C 0.7 2.3, 0.8 0.9, 0 0 Z"
        fill="#166534"
      />
      {/* Three festive holly berries */}
      <circle cx={0.35} cy={0.35} r={0.48} fill="#b91c1c" />
      <circle cx={-0.25} cy={0.85} r={0.42} fill="#dc2626" />
      <circle cx={0.88} cy={-0.15} r={0.4} fill="#991b1b" />
      <circle cx={0.25} cy={0.22} r={0.12} fill="#fecaca" />
    </g>
  );
}

export function ChristmasQrCode({
  url,
  target = "buzzer",
  theme = "christmas",
  festive,
  compact = false,
  className = "",
}: ChristmasQrCodeProps) {
  const isFestive = festive ?? theme !== "jeopardy";
  const primaryColor = isFestive ? "#0a3a22" : "#0f1e54";
  const accentColor = isFestive ? "#9e171d" : "#163087";
  const borderColor = isFestive ? "#eeb42f" : "#e5b53a";
  const [qr, setQr] = useState<QrData | null>(() => readCachedQr(target, url));

  useEffect(() => {
    const cached = readCachedQr(target, url);
    if (cached) {
      setQr(cached);
      return;
    }

    setQr((prev) => (prev && prev.url !== url ? null : prev));

    let active = true;
    api
      .GET("/api/qr", { params: { query: { target } } })
      .then(({ data }) => {
        if (active && data) {
          writeCachedQr(target, data);
          setQr(data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [target, url]);

  const rendered = useMemo(() => {
    if (!qr || qr.size === 0) return null;

    const { size, matrix } = qr;
    if (compact) {
      const quiet = 2.5;
      const total = size + quiet * 2;
      const squares: React.ReactElement[] = [];

      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (matrix[r][c]) {
            squares.push(
              <rect key={`m-${r}-${c}`} x={c} y={r} width={1} height={1} fill={primaryColor} />
            );
          }
        }
      }

      return {
        size,
        offset: quiet,
        total,
        center: size / 2,
        clearRadius: 0,
        primaryShapes: squares,
        accentShapes: [] as React.ReactElement[],
      };
    }

    const quiet = 3.2; // Generous pure-white quiet zone for instant camera lock
    const framePad = isFestive ? 1.6 : 0.8;
    const offset = quiet + framePad;
    const total = size + offset * 2;
    const center = size / 2;
    const clearRadius = isFestive ? Math.min(3.15, size * 0.098) : 0;

    const isMaskedCenter = (r: number, c: number) => {
      if (!isFestive) return false;
      const dx = c + 0.5 - center;
      const dy = r + 0.5 - center;
      return Math.hypot(dx, dy) <= clearRadius;
    };

    const isDarkData = (r: number, c: number) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return false;
      if (!matrix[r][c]) return false;
      if (isFinderEye(r, c, size)) return false;
      if (isMaskedCenter(r, c)) return false;
      return true;
    };

    const primaryShapes: React.ReactElement[] = [];
    const accentShapes: React.ReactElement[] = [];

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isDarkData(r, c)) continue;

        const hasRight = isDarkData(r, c + 1);
        const hasDown = isDarkData(r + 1, c);
        const hasLeft = isDarkData(r, c - 1);
        const hasUp = isDarkData(r - 1, c);
        const isIsolated = !hasRight && !hasDown && !hasLeft && !hasUp;

        // Deterministic accent dots in festive mode; clean crisp royal/navy squares in Jeopardy studio mode
        const isAccent =
          isFestive &&
          !isTimingLine(r, c) &&
          (isIsolated || ((r * 7 + c * 13) % 11 === 0 && !hasRight && !hasDown));

        if (isAccent) {
          accentShapes.push(
            <circle key={`cr-${r}-${c}`} cx={c + 0.5} cy={r + 0.5} r={0.46} fill={accentColor} />
          );
        } else if (isFestive) {
          // Rounded evergreen module + smooth connectors to adjacent dark neighbors
          primaryShapes.push(
            <rect
              key={`p-${r}-${c}`}
              x={c + 0.04}
              y={r + 0.04}
              width={0.92}
              height={0.92}
              rx={0.34}
              fill={primaryColor}
            />
          );
          if (hasRight) {
            primaryShapes.push(
              <rect
                key={`ph-${r}-${c}`}
                x={c + 0.5}
                y={r + 0.08}
                width={1}
                height={0.84}
                fill={primaryColor}
              />
            );
          }
          if (hasDown) {
            primaryShapes.push(
              <rect
                key={`pv-${r}-${c}`}
                x={c + 0.08}
                y={r + 0.5}
                width={0.84}
                height={1}
                fill={primaryColor}
              />
            );
          }
        } else {
          // Crisp classic broadcast studio QR squares
          primaryShapes.push(
            <rect
              key={`s-${r}-${c}`}
              x={c}
              y={r}
              width={1.02}
              height={1.02}
              fill={primaryColor}
            />
          );
        }
      }
    }

    return { size, offset, total, center, clearRadius, primaryShapes, accentShapes };
  }, [qr, compact, isFestive, primaryColor, accentColor]);

  if (!rendered) {
    return (
      <div
        className={`flex aspect-square items-center justify-center bg-white text-center font-bold ${
          isFestive ? "text-[#0a3a22]" : "text-[#163087]"
        } ${
          compact
            ? "rounded-lg border border-white/15 p-1.5 text-[10px]"
            : "rounded-3xl border-2 border-gold/60 bg-white/95 p-4 text-xs"
        } ${className}`}
      >
        {compact ? "QR…" : "Generating QR…"}
      </div>
    );
  }

  const { size, offset, total, center, clearRadius, primaryShapes, accentShapes } = rendered;

  if (compact) {
    return (
      <div
        className={`relative overflow-hidden rounded-lg border border-white/15 bg-white shadow-[0_2px_8px_rgba(0,0,0,0.35)] ${className}`}
      >
        <svg
          viewBox={`0 0 ${total} ${total}`}
          shapeRendering="crispEdges"
          role="img"
          aria-label={
            target === "host"
              ? `QR code to open Host Desk at ${qr?.url || url}`
              : `QR code to rejoin buzzer at ${qr?.url || url}`
          }
          className="block h-full w-full"
        >
          <rect x={0} y={0} width={total} height={total} fill="#ffffff" />
          <g transform={`translate(${offset}, ${offset})`}>{primaryShapes}</g>
        </svg>
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden bg-white shadow-[0_18px_42px_rgba(0,0,0,0.5)] ${
        isFestive
          ? "rounded-3xl border-[3px] border-[#eeb42f]"
          : "rounded-2xl border-[3px] border-[#e5b53a]"
      } ${className}`}
    >
      <svg
        viewBox={`0 0 ${total} ${total}`}
        role="img"
        aria-label={
          target === "host"
            ? `QR code to open Host Desk at ${qr?.url || url}`
            : `QR code to join at ${qr?.url || url}`
        }
        className="block h-full w-full"
      >
        {/* Crisp pure-white base */}
        <rect x={0} y={0} width={total} height={total} fill="#ffffff" />

        {/* Subtle outer frame (well outside QR quiet zone) */}
        {isFestive ? (
          <>
            <rect
              x={0.65}
              y={0.65}
              width={total - 1.3}
              height={total - 1.3}
              rx={2.4}
              fill="none"
              stroke="#e5b342"
              strokeWidth={0.28}
              strokeDasharray="1.1 0.55"
              opacity={0.75}
            />
            <CornerHolly x={1.25} y={1.25} rotate={0} />
            <CornerHolly x={total - 1.25} y={1.25} rotate={90} />
            <CornerHolly x={total - 1.25} y={total - 1.25} rotate={180} />
            <CornerHolly x={1.25} y={total - 1.25} rotate={270} />
          </>
        ) : (
          <rect
            x={0.55}
            y={0.55}
            width={total - 1.1}
            height={total - 1.1}
            rx={1.1}
            fill="none"
            stroke="#163087"
            strokeWidth={0.32}
            opacity={0.85}
          />
        )}

        {/* Exact ISO-18004 QR Matrix */}
        <g transform={`translate(${offset}, ${offset})`}>
          {primaryShapes}
          {accentShapes}

          {/* Finder Eyes */}
          <FinderEye x={0} y={0} festive={isFestive} />
          <FinderEye x={size - 7} y={0} festive={isFestive} />
          <FinderEye x={0} y={size - 7} festive={isFestive} />

          {/* Center Holiday Tree Medallion (Christmas theme only) */}
          {isFestive && (
            <g transform={`translate(${center}, ${center})`}>
              <circle cx={0} cy={0} r={clearRadius + 0.35} fill="#ffffff" />
              <circle
                cx={0}
                cy={0}
                r={clearRadius + 0.05}
                fill="#f8faf8"
                stroke={borderColor}
                strokeWidth={0.28}
              />
              {/* Trunk */}
              <rect x={-0.38} y={1.35} width={0.76} height={0.85} rx={0.14} fill="#78350f" />
              {/* Three-tier vector Christmas tree */}
              <polygon points="0,-1.75 -1.4,-0.15 1.4,-0.15" fill="#15803d" />
              <polygon points="0,-0.85 -1.85,0.65 1.85,0.65" fill="#166534" />
              <polygon points="0,0.05 -2.2,1.55 2.2,1.55" fill="#0a3a22" />
              {/* Tiny ornaments on the tree */}
              <circle cx={-0.55} cy={0.35} r={0.24} fill="#dc2626" />
              <circle cx={0.7} cy={0.95} r={0.24} fill="#f5c556" />
              <circle cx={-0.85} cy={1.15} r={0.22} fill="#f5c556" />
              <circle cx={0.45} cy={-0.25} r={0.2} fill="#dc2626" />
              {/* Golden 5-point star topper */}
              <polygon
                points="0,-2.55 0.22,-1.95 0.85,-1.95 0.34,-1.58 0.52,-0.98 0,-1.35 -0.52,-0.98 -0.34,-1.58 -0.85,-1.95 -0.22,-1.95"
                fill={borderColor}
              />
            </g>
          )}
        </g>
      </svg>
    </div>
  );
}
