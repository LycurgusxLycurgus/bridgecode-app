import { describe, expect, it } from "vite-plus/test";

import { opensBridgecodePopup } from "./BridgecodeSetup";

describe("Bridgecode popup host", () => {
  // A cancelled folder's notice is never published (the server's declinedNotice test, G9.C5).
  it("G5.C2 a folder opened with automatic install off opens its notice; offers and failures do too; ready does not", () => {
    expect(opensBridgecodePopup("ready")).toBe(false);
    // A folder left as it is replaces its kept notice, so a reloaded window opens nothing.
    expect(opensBridgecodePopup("declined")).toBe(false);
    for (const state of ["manual", "offer", "incompatible", "interrupted", "update-held", "failed"])
      expect(opensBridgecodePopup(state)).toBe(true);
  });
});
