import { describe, expect, it } from "vitest";
import { cameraErrorCopy } from "./cameraError";

const domError = (name: string) => Object.assign(new Error("browser text"), { name });

describe("cameraErrorCopy", () => {
  it("explains a blocked permission with the steps to allow it", () => {
    const copy = cameraErrorCopy(domError("NotAllowedError"));
    expect(copy.reason).toBe("Camera access is turned off for this site.");
    expect(copy.help).toContain("Website Settings");
  });

  it("points to typing the VIN when there is no camera", () => {
    expect(cameraErrorCopy(domError("NotFoundError"))).toEqual({ reason: "No camera was found on this device.", help: "Type the VIN below instead." });
  });

  it("never shows the browser's own message", () => {
    for (const err of [domError("NotReadableError"), domError("AbortError"), "x", null]) {
      expect(JSON.stringify(cameraErrorCopy(err))).not.toContain("browser text");
    }
  });
});
