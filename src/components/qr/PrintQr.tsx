import type { CSSProperties } from "react";
import { QRCodeSVG } from "qrcode.react";
import { checkQr, QR_QUIET_ZONE_MODULES, scannableInk, type QrLevel } from "@/lib/qr/qrPayload";

export interface PrintQrProps {
  value: string | null | undefined;
  /** On-screen size in CSS pixels; the quiet zone is inside it. */
  size?: number;
  /** Printed size in inches, quiet zone included. Sets the rendered width. */
  printInches?: number;
  level?: QrLevel;
  fgColor?: string;
  /** Accepted for call-site compatibility; the background is always white. */
  bgColor?: string;
  className?: string;
  style?: CSSProperties;
  title?: string;
}

// The one QR renderer: dark on white, four-module quiet zone, https only, a
// payload limit, and an honest empty state instead of a placeholder code.
export function PrintQr({ value, size = 128, printInches, level = "M", fgColor, className, style, title }: PrintQrProps) {
  const check = checkQr(value, { level, printInches });
  const dims: CSSProperties = printInches !== undefined
    ? { width: `${printInches}in`, height: `${printInches}in` }
    : {};
  if (!check.url || !check.version) {
    return (
      <div
        role="img"
        aria-label="QR code unavailable"
        data-qr-status={check.reasons[0]}
        className={className}
        style={{
          width: size, height: size, ...style, ...dims,
          display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center",
          border: "1px dashed #94a3b8", background: "#ffffff", color: "#475569",
          fontSize: Math.max(8, Math.round(size / 9)), lineHeight: 1.2, padding: 4, boxSizing: "border-box",
        }}
      >
        {check.reasons[0] === "payload_too_long" ? "Link too long for a QR" : "QR appears once published"}
      </div>
    );
  }
  return (
    <QRCodeSVG
      value={check.url}
      size={size}
      level={level}
      marginSize={QR_QUIET_ZONE_MODULES}
      bgColor="#FFFFFF"
      fgColor={scannableInk(fgColor)}
      className={className}
      style={{ ...style, ...dims }}
      title={title ?? "QR code"}
      data-qr-status={check.ok ? "ok" : check.reasons[0]}
      data-qr-version={check.version}
    />
  );
}

export default PrintQr;
