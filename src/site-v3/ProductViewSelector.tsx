import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export const PHONE_ART_CAPTION = "Illustrative product artwork · branding and data states pending refresh";

/**
 * Transparent phone cutout. The PNG keeps its alpha padding and is contained at
 * its own aspect ratio; it is never cropped, covered or placed on a white panel.
 */
export function PhoneArt({
  src,
  alt,
  label,
  caption = PHONE_ART_CAPTION,
  width = 1000,
  height = 1573,
}: {
  src: string;
  alt: string;
  label: string;
  caption?: string;
  width?: number;
  height?: number;
}) {
  return (
    <>
      <span className="proof-label">{label}</span>
      <img src={src} alt={alt} width={width} height={height} style={{ aspectRatio: `${width} / ${height}` }} />
      <p>{caption}</p>
    </>
  );
}

type ProductView = "art" | "ui";

export function ProductViewSelector({
  artTab,
  uiTab,
  art,
  children,
  defaultView = "art",
}: {
  artTab: string;
  uiTab: string;
  art: ReactNode;
  children: ReactNode;
  defaultView?: ProductView;
}) {
  const [view, setView] = useState<ProductView>(defaultView);
  const base = useId();
  const tabRefs = useRef<Record<ProductView, HTMLButtonElement | null>>({ art: null, ui: null });
  const views: { key: ProductView; label: string }[] = [
    { key: "art", label: artTab },
    { key: "ui", label: uiTab },
  ];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, ProductView | undefined> = {
      ArrowLeft: view === "art" ? "ui" : "art",
      ArrowRight: view === "art" ? "ui" : "art",
      Home: "art",
      End: "ui",
    };
    const next = keys[event.key];
    if (!next) return;
    event.preventDefault();
    setView(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="proof-column">
      <div className="proof-tabs" role="tablist" aria-label="Product view" onKeyDown={onKeyDown}>
        {views.map(({ key, label }) => (
          <button
            key={key}
            ref={(el) => {
              tabRefs.current[key] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-${key}-tab`}
            aria-controls={`${base}-${key}-panel`}
            aria-selected={view === key}
            tabIndex={view === key ? 0 : -1}
            onClick={() => setView(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <div
        className="proof-art"
        role="tabpanel"
        id={`${base}-art-panel`}
        aria-labelledby={`${base}-art-tab`}
        hidden={view !== "art"}
      >
        {art}
      </div>
      <div
        className="proof-native"
        role="tabpanel"
        id={`${base}-ui-panel`}
        aria-labelledby={`${base}-ui-tab`}
        hidden={view !== "ui"}
      >
        {children}
      </div>
    </div>
  );
}
