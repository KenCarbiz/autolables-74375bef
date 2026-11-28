import { useState, type FocusEvent, type ReactNode } from "react";
import { FinePrint, Icon } from "./primitives";

export type PreviewTheme = "light" | "dark";

const opposite = (theme: PreviewTheme): PreviewTheme => (theme === "light" ? "dark" : "light");

/**
 * Native illustrative interface inside a device frame. The explicit Light/Dark
 * buttons set the resting appearance (touch has no hover); pointer hover and
 * keyboard focus preview the opposite appearance and restore on leave/blur.
 */
export function PreviewStage({
  children,
  label = "Illustrative product preview",
  note = "Illustrative product interface · sample data",
  defaultTheme = "light",
}: {
  children: ReactNode;
  label?: string;
  note?: string;
  defaultTheme?: PreviewTheme;
}) {
  const [resting, setResting] = useState<PreviewTheme>(defaultTheme);
  const [active, setActive] = useState<PreviewTheme>(defaultTheme);

  const choose = (theme: PreviewTheme) => {
    setResting(theme);
    setActive(theme);
  };
  const preview = () => setActive(opposite(resting));
  const restore = () => setActive(resting);
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) restore();
  };

  return (
    <div className="preview-column">
      <div className="themebar">
        <span>Explore the preview</span>
        <div role="group" aria-label="Preview appearance">
          {(["light", "dark"] as const).map((theme) => (
            <button
              key={theme}
              type="button"
              data-theme={theme}
              aria-pressed={resting === theme}
              onClick={() => choose(theme)}
            >
              <Icon name={theme === "light" ? "sun" : "moon"} />
              {theme === "light" ? "Light" : "Dark"}
            </button>
          ))}
        </div>
      </div>
      <div
        className="preview-stage"
        tabIndex={0}
        role="group"
        aria-label={`${label}; focus or hover for the ${opposite(resting)} appearance`}
        onMouseEnter={preview}
        onMouseLeave={restore}
        onFocus={preview}
        onBlur={onBlur}
      >
        <div className="device" data-theme={active}>
          <div className="device-screen">{children}</div>
        </div>
      </div>
      <FinePrint>{note}</FinePrint>
    </div>
  );
}
