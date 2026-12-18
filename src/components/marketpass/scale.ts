/* THE ROOM'S ONE LENGTH UNIT (Ken, 6 October 2026).
 *
 * Every size on the phone layout used to be a fixed pixel value, so a Pro Max
 * drew the 393pt page at the same physical size with more space around it,
 * which read as "the whole page is too small". Safari's 115% zoom step fixed
 * every piece at once, which is the evidence that the defect was the base
 * scale and not any one component.
 *
 * So the room's lengths are written in rem through u(), and the ROOT font size
 * grows with the viewport on phones only (index.css): 16px up to 393pt, so
 * 375/390/393 phones draw exactly what they drew before, then linearly to a
 * 1.10 cap at 440pt (a Pro Max). Desktop keeps 16px, so rem equals px there.
 * u(n) means "n px at the 393pt base".
 *
 * Not zoom and not transform: layout, text wrapping, hit areas and the fixed
 * dock are all computed at the larger size. The child sheets keep their own
 * pixel sizes on purpose (they are locked). */
export const u = (px: number): string => `${+(px / 16).toFixed(4)}rem`
