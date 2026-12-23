import type { ReactNode } from "react";
import StickerViewer, { StickerViewerSkeleton } from "../StickerViewer";

// The sticker's place on the screen, held from the moment a VIN is accepted.
// It is one StickerViewer for the whole scan: until the server's drawing
// arrives the viewer is its own skeleton at the page size the VIN's maker
// prints on, and the drawing lands in the same element, so nothing moves.

/** The viewer's skeleton, for a frame that has no drawing to show yet. */
export const StickerStandIn = StickerViewerSkeleton;

export function StickerFrame({ svg, page, title, vin, documentLabel, actions, onShown, standInLabel }: {
  svg: string | null;
  page: { width: number; height: number };
  title: string;
  vin: string;
  documentLabel?: string | null;
  actions?: ReactNode;
  onShown?: () => void;
  standInLabel: string;
}) {
  return (
    <StickerViewer
      svg={svg}
      page={page}
      pendingLabel={standInLabel}
      title={title}
      vin={vin}
      documentLabel={documentLabel}
      actions={actions}
      onShown={onShown}
    />
  );
}
