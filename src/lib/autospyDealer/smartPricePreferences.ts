// Session-only preferences; no tenant or employee persistence until authorized
// rooftop defaults and employee overrides are connected.
export const PRICE_STEPS=[25,50,100,250,500,1000] as const;
export const PRICE_ACTIONS=[
 {id:"next",label:"Move up one position"},
 {id:"first",label:"Move to #1"},
 {id:"match",label:"Match comparison"},
 {id:"beat100",label:"Beat by $100"},
 {id:"beat250",label:"Beat by $250"}
] as const;
export type PriceAction=typeof PRICE_ACTIONS[number]["id"];
export type SmartPricePreferences={step:typeof PRICE_STEPS[number];favorite:PriceAction|"none";margin:string};
export const defaultSmartPricePreferences=():SmartPricePreferences=>({step:100,favorite:"next",margin:"1"});
export function isPriceStep(n:number):n is SmartPricePreferences["step"]{return PRICE_STEPS.some(v=>v===n);}
export function isPriceFavorite(s:string):s is SmartPricePreferences["favorite"]{return s==="none"||PRICE_ACTIONS.some(v=>v.id===s);}
