// Signed and deal paper stays with the customer who signed it; it is never part
// of a public read of the Passport. Matched on the attached document's type.
const SIGNED_OR_DEAL_PAPER = /sign|addendum|disclosure|purchase|buyers?_?order|retail_?installment|contract|agreement|credit|financ/i;

export const isSignedOrDealPaper = (type: string | null | undefined): boolean => SIGNED_OR_DEAL_PAPER.test(String(type || ""));
