import { useEffect, useMemo, useState } from "react";
import { api } from "@/api/client";

interface ChristmasQrCodeProps {
  /** Current live URL from snapshot.network (triggers reload if IP/port changes). */
  url: string;
  /** Which endpoint QR matrix to request from /api/qr. Defaults to "buzzer". */
  target?: "buzzer" | "host";
  snowEnabled?: boolean;
  /** Minimal high-contrast rendering without decorative chrome or center medallion for small sizes. */
  compact?: boolean;
  className?: string;
}

interface QrData {
  url: string;
  size: number;
  matrix: boolean[][];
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

function FinderEye({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x}, ${y})`}>
      {/* Outer 7x7 deep pine rounded frame (strict 1:1:3:1:1 finder contrast) */}
      <rect x={0} y={0} width={7} height={7} rx={1.15} fill="#0a3a22" />
      {/* Inner 5x5 crisp snow-white gap */}
      <rect x={1} y={1} width={5} height={5} rx={0.7} fill="#ffffff" />
      {/* Solid 3x3 rich crimson center square (unbroken dark core for instant camera lock) */}
      <rect x={2} y={2} width={3} height={3} rx={0.5} fill="#9e171d" />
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
  snowEnabled = true,
  compact = false,
  className = "",
}: ChristmasQrCodeProps) {
  const [qr, setQr] = useState<QrData | null>(null);

  useEffect(() => {
    let active = true;
    api
      .GET("/api/qr", { params: { query: { target } } })
      .then(({ data }) => {
        if (active && data) {
          setQr(data);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [url, target]);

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
              <rect key={`m-${r}-${c}`} x={c} y={r} width={1} height={1} fill="#0a3a22" />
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
        pineShapes: squares,
        crimsonShapes: [] as React.ReactElement[],
      };
    }

    const quiet = 3.2; // Generous pure-white quiet zone for instant camera lock
    const framePad = 1.6; // Decorative Christmas corner accents live outside quiet zone
    const offset = quiet + framePad;
    const total = size + offset * 2;
    const center = size / 2;
    const clearRadius = Math.min(3.15, size * 0.098);

    const isMaskedCenter = (r: number, c: number) => {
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

    const pineShapes: React.ReactElement[] = [];
    const crimsonShapes: React.ReactElement[] = [];

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isDarkData(r, c)) continue;

        const hasRight = isDarkData(r, c + 1);
        const hasDown = isDarkData(r + 1, c);
        const hasLeft = isDarkData(r, c - 1);
        const hasUp = isDarkData(r - 1, c);
        const isIsolated = !hasRight && !hasDown && !hasLeft && !hasUp;

        // Deterministic festive crimson accents on isolated dots or ~12% of non-timing dots
        const isCrimsonAccent =
          !isTimingLine(r, c) && (isIsolated || ((r * 7 + c * 13) % 11 === 0 && !hasRight && !hasDown));

        if (isCrimsonAccent) {
          crimsonShapes.push(
            <circle key={`cr-${r}-${c}`} cx={c + 0.5} cy={r + 0.5} r={0.46} fill="#9e171d" />
          );
        } else {
          // Rounded evergreen module + smooth connectors to adjacent dark neighbors
          pineShapes.push(
            <rect
              key={`p-${r}-${c}`}
              x={c + 0.04}
              y={r + 0.04}
              width={0.92}
              height={0.92}
              rx={0.34}
              fill="#0a3a22"
            />
          );
          if (hasRight) {
            pineShapes.push(
              <rect
                key={`ph-${r}-${c}`}
                x={c + 0.5}
                y={r + 0.08}
                width={1}
                height={0.84}
                fill="#0a3a22"
              />
            );
          }
          if (hasDown) {
            pineShapes.push(
              <rect
                key={`pv-${r}-${c}`}
                x={c + 0.08}
                y={r + 0.5}
                width={0.84}
                height={1}
                fill="#0a3a22"
              />
            );
          }
        }
      }
    }

    return { size, offset, total, center, clearRadius, pineShapes, crimsonShapes };
  }, [qr, compact]);

  if (!rendered) {
    return (
      <div
        className={`flex aspect-square items-center justify-center bg-white text-center font-bold text-[#0a3a22] ${
          compact
            ? "rounded-lg border border-white/15 p-1.5 text-[10px]"
            : "rounded-3xl border-2 border-[#eeb42f]/60 bg-white/95 p-4 text-xs"
        } ${className}`}
      >
        {compact ? "QR…" : "Generating QR…"}
      </div>
    );
  }

  const { size, offset, total, center, clearRadius, pineShapes, crimsonShapes } = rendered;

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
          <g transform={`translate(${offset}, ${offset})`}>{pineShapes}</g>
        </svg>
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden rounded-3xl border-[3px] border-[#eeb42f] bg-white shadow-[0_18px_42px_rgba(0,0,0,0.5)] ${className}`}
    >
      <svg
        viewBox={`0 0 ${total} ${total}`}
        role="img"
        aria-label={
          target === "host"
            ? `Christmas QR code to open Host Desk at ${qr?.url || url}`
            : `Christmas QR code to join at ${qr?.url || url}`
        }
        className="block h-full w-full"
      >
        {/* Crisp pure-white base */}
        <rect x={0} y={0} width={total} height={total} fill="#ffffff" />

        {/* Subtle festive gold double-line outer frame (well outside QR quiet zone) */}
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

        {/* Subtle decorative corner holly sprigs (strictly outside quiet zone) */}
        <CornerHolly x={1.25} y={1.25} rotate={0} />
        <CornerHolly x={total - 1.25} y={1.25} rotate={90} />
        <CornerHolly x={total - 1.25} y={total - 1.25} rotate={180} />
        <CornerHolly x={1.25} y={total - 1.25} rotate={270} />

        {/* Exact ISO-18004 QR Matrix */}
        <g transform={`translate(${offset}, ${offset})`}>
          {pineShapes}
          {crimsonShapes}

          {/* Custom Christmas Finder Eyes */}
          <FinderEye x={0} y={0} />
          <FinderEye x={size - 7} y={0} />
          <FinderEye x={0} y={size - 7} />

          {/* Center Holiday Tree Medallion (safe within 30% ERROR_CORRECT_H budget) */}
          <g transform={`translate(${center}, ${center})`}>
            <circle cx={0} cy={0} r={clearRadius + 0.35} fill="#ffffff" />
            <circle
              cx={0}
              cy={0}
              r={clearRadius + 0.05}
              fill="#f8faf8"
              stroke="#eeb42f"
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
              fill="#eeb42f"
            />
          </g>
        </g>
      </svg>
    </div>
  );
}
