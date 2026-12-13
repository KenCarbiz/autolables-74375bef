import { resolveDealerArtwork, type ArtworkAsset } from "@/lib/autospyDealer/artwork";
import type { ReactNode } from "react";
import { resolveDealerTheme, dealerWorkspace } from "@/lib/autospyDealer/theme";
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
 const logo=resolveDealerArtwork({oem,rooftop,kind:"logo"},artwork);
 const building=resolveDealerArtwork({oem,rooftop,kind:"building"},artwork);
 return <div className="min-h-screen" style={{background:dealerWorkspace.paper,color:dealerWorkspace.ink}}>
 <a href="#dealer-workspace" className="sr-only focus:not-sr-only">Skip to workspace</a>
 <header className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-4 text-white print:hidden" style={{background:theme.nav}}>
 <div className="shrink-0"><div className="flex items-center gap-2 text-2xl font-extrabold italic tracking-tight"><img src="/autospy/dealer/brand/autospy-mark.svg" alt="" className="h-8 w-10 shrink-0"/>AutoSpy</div><div className="text-xs" style={{color:"#FFFFFF"}}>Dealer Command Center</div></div>
 <div className="border-l border-white/30 pl-5 font-semibold uppercase" style={{color:theme.accent}}>{logo&&<img src={logo.url} alt="" className="mb-1 h-8 max-w-24 object-contain"/>}{oem}</div>
 <div className="min-w-0 break-words font-medium">{dealerName}</div>
 {sample && <span className="ml-auto rounded border border-white/40 px-2 py-1 text-xs">Illustrative demo</span>}
 </header>
 <div className="md:flex">
 <nav aria-label="Dealer workspace" className="flex gap-1 overflow-x-auto p-3 md:min-h-[calc(100vh-80px)] md:w-60 md:shrink-0 md:flex-col print:hidden" style={{background:theme.nav}}>
 {dealerSections.map(([key,label,icon])=><button key={key} type="button" aria-current={active===key?"page":undefined} onClick={()=>onNavigate(key)} className="flex shrink-0 items-center gap-3 rounded-md px-3 py-3 text-left text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white" style={{background:active===key?theme.accent:"transparent",color:active===key?theme.accentInk:"#FFFFFF"}}><span aria-hidden="true" className="h-5 w-5 shrink-0" style={{backgroundColor:"currentColor",maskImage:`url(/autospy/dealer/icons/${icon}.svg)`,maskSize:"contain",maskRepeat:"no-repeat"}}/>{label}</button>)}
 {building&&<div className="mt-auto hidden pt-6 md:block"><img src={building.url} alt="Illustrative dealership artwork" className="w-full rounded-md object-cover"/></div>}
 </nav>
 <main id="dealer-workspace" tabIndex={-1} className="min-w-0 flex-1 p-4 md:p-7 print:p-0">{children}</main>
 </div></div>;
}
