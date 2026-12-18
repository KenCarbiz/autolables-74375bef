import { describe, expect, it } from "vitest";
import { toCsv } from "./csvExport";

describe("toCsv", () => {
  it("quotes cells with commas, quotes and newlines", () => {
    expect(toCsv([["a", "b,c"], ['say "hi"', "x\ny"]])).toBe('a,"b,c"\r\n"say ""hi""","x\ny"');
  });

  it("neutralizes cells a spreadsheet would run as a formula", () => {
    expect(toCsv([["=HYPERLINK(\"http://x\")", "+1+1", "@SUM(A1)", "-2+3"]])).toBe(
      "\"'=HYPERLINK(\"\"http://x\"\")\",'+1+1,'@SUM(A1),'-2+3",
    );
  });

  it("leaves plain numbers and ordinary text unchanged", () => {
    expect(toCsv([["-5", "+3.5", "2023 Honda Accord", "T-5892"]])).toBe("-5,+3.5,2023 Honda Accord,T-5892");
  });
});
