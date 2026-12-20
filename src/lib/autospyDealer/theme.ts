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

// Shared master chrome: geometry and hierarchy are universal; only approved
// OEM-specific palette tokens may vary. These are candidate visual tokens.
export function resolveDealerChrome(oem:string){
 const t=resolveDealerTheme(oem);
 return {
  header:`linear-gradient(105deg, #081521 0%, ${t.nav} 65%, #0A1725 100%)`,
  sidebar:`linear-gradient(155deg, #091623 0%, ${t.nav} 55%, #0A1725 100%)`,
  selected:t===dealerThemes.chevrolet?"linear-gradient(145deg,#F8E3A2 0%,#D9B65F 58%,#B48632 100%)":t.accent
 };
}
