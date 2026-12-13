// Proposed OEM-inspired palettes; not official brand certification.
export const dealerThemes = {
  chevrolet: {nav:"#102438",accent:"#C6A252",accentInk:"#17212B"},
  infiniti: {nav:"#171717",accent:"#A8A9AD",accentInk:"#171717"},
  hyundai: {nav:"#002C5F",accent:"#00AAD2",accentInk:"#102438"},
  nissan: {nav:"#202020",accent:"#C3002F",accentInk:"#FFFFFF"},
  ford: {nav:"#003478",accent:"#407EC9",accentInk:"#101820"},
  neutral: {nav:"#102438",accent:"#D5DCE4",accentInk:"#17212B"},
} as const;
export function resolveDealerTheme(oem: string) {
  const key=oem.trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(dealerThemes,key)
    ? dealerThemes[key as keyof typeof dealerThemes] : dealerThemes.neutral;
}
export const dealerWorkspace={paper:"#FFFFFF",surface:"#F7F6F2",ink:"#17212B",rule:"#DCE1E6",positive:"#17633B",negative:"#B42318",warning:"#925400"} as const;
