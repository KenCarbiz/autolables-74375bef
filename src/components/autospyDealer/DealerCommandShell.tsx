import { resolveDealerArtwork, type ArtworkAsset } from "@/lib/autospyDealer/artwork";
import type { ReactNode } from "react";
import { resolveDealerTheme, resolveDealerChrome, dealerWorkspace } from "@/lib/autospyDealer/theme";
export const dealerSections = [
 ["morning","Morning AutoSpy","morning"],["inventory","Inventory Intelligence","inventory"],
 ["pricing","Pricing Desk","pricing"],["competitive","Competitive Intelligence","competitors"],
 ["assignments","Manager Assignments","assign"],["presentations","Customer Presentations","certificate"],
 ["reports","Reports & Settings","reports"],
] as const;
export type DealerSection = typeof dealerSections[number][0];
export function DealerCommandShell({dealerName,oem,active,onNavigate,children,sample,rooftop="",artwork=[]}:{
 dealerName:string;oem:string;active:DealerSection;onNavigate:(section:DealerSection)=>void;children:ReactNode;sample:boolean;rooftop?:string;artwork?:readonly ArtworkAsset[];
}) {
 const theme=resolveDealerTheme(oem);
 const chrome=resolveDealerChrome(oem);
 const logo=resolveDealerArtwork({oem,rooftop,kind:"logo"},artwork);
 const building=resolveDealerArtwork({oem,rooftop,kind:"building"},artwork);
 return <div data-autospy-design="chevrolet-v1" className="min-h-screen" style={{background:dealerWorkspace.surface,color:dealerWorkspace.ink}}>
 <a href="#dealer-workspace" className="sr-only focus:not-sr-only">Skip to workspace</a>
 <header className="grid items-center text-white md:grid-cols-[240px_minmax(0,1fr)] print:hidden" style={{background:chrome.header}}>
 <div className="flex items-center gap-2 border-b border-white/15 px-4 py-3 md:min-h-[72px] md:border-b-0 md:border-r"><img src="/autospy/dealer/brand/autospy-mark.svg" alt="" className="h-9 w-11 shrink-0"/><div className="min-w-0"><div className="text-2xl font-extrabold italic leading-tight tracking-tight">AutoSpy</div><div className="text-xs text-white">Dealer Command Center</div></div></div>
 <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:px-6"><div className="flex shrink-0 items-center gap-2 font-bold uppercase tracking-wide text-white">{logo&&<img src={logo.url} alt="" className="h-8 max-w-24 object-contain"/>}{oem}</div><div className="min-w-0 break-words border-l border-white/25 pl-4 font-semibold">{dealerName}</div>{sample&&<span className="rounded border border-white/40 px-2 py-1 text-xs md:ml-auto">Illustrative demo</span>}</div>
 </header>
 <div className="md:flex" style={{background:chrome.sidebar}}>
 <nav aria-label="Dealer workspace" className="relative flex gap-1 overflow-x-auto p-2 text-white md:min-h-[calc(100vh-72px)] md:w-60 md:shrink-0 md:flex-col md:gap-0 md:p-3 print:hidden">
 {dealerSections.map(([key,label,icon])=><button key={key} type="button" aria-current={active===key?"page":undefined} onClick={()=>onNavigate(key)} className="relative z-10 flex shrink-0 items-center gap-3 rounded-lg border-b border-white/10 px-3 py-3 text-left text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white md:min-h-12" style={{background:active===key?chrome.selected:"transparent",color:active===key?theme.accentInk:"#FFFFFF"}}><span aria-hidden="true" className="h-5 w-5 shrink-0" style={{backgroundColor:"currentColor",maskImage:`url(/autospy/dealer/icons/${icon}.svg)`,maskSize:"contain",maskRepeat:"no-repeat",maskPosition:"center"}}/>{label}</button>)}
 {building?<div className="relative mt-auto hidden overflow-hidden rounded-md pt-6 md:block"><img src={building.url} alt="Illustrative dealership artwork" className="w-full object-cover"/><div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-16" style={{background:`linear-gradient(to bottom,${theme.nav},transparent)`}}/></div>:<div aria-hidden="true" className="pointer-events-none relative mt-auto hidden h-28 overflow-hidden md:block"><div className="absolute -left-8 bottom-5 h-1 w-[135%] -rotate-[18deg]" style={{background:theme.accent,opacity:.85}}/><div className="absolute -left-8 bottom-3 h-6 w-[135%] -rotate-[18deg] bg-black/15"/></div>}
 </nav>
 <main id="dealer-workspace" tabIndex={-1} className="min-w-0 flex-1 rounded-t-xl bg-[#FCFCFA] p-3 md:rounded-tl-2xl md:rounded-tr-none md:p-5 print:rounded-none print:bg-white print:p-0">{children}</main>
 </div></div>;
}
