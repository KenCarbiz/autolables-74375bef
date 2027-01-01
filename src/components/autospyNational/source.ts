import { createContext, useContext } from "react";

// Which data the national screens show: the authenticated live snapshot or
// the labelled synthetic demonstration. Shell chrome reads it so a live page
// is never badged as demo data, and a demo page always is.
export type NationalSource = "live" | "demo";
export const NationalSourceContext = createContext<NationalSource>("demo");
export const useNationalSourceValue = () => useContext(NationalSourceContext);
