import {describe,it,expect} from "vitest";
import {resolveDealerTheme,dealerThemes} from "./theme";
describe("dealer theme",()=>{it("normalizes OEM",()=>expect(resolveDealerTheme(" Chevrolet ")).toEqual(dealerThemes.chevrolet));it("fails to neutral for unknown or inherited keys",()=>{for(const key of ["","unknown","constructor","__proto__"])expect(resolveDealerTheme(key)).toEqual(dealerThemes.neutral)});});
