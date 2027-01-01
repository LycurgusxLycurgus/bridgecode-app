import { expect, it } from "vite-plus/test";
import { withChoice, type Choice } from "../BridgecodeSetup";
import { rolesAfterChange } from "./engineRoles";

it("gives back the user's setup and models by role after Custom", () => {
  const fusion: Choice = { edition: "fusion", cheap: "cheap", council: "town" };
  const mine = {
    "builder-dynamic": { model: "claude-sonnet-5-6", effort: "high" },
    reviewer: { model: "claude-opus-5-6", effort: "high" },
  };
  const custom = withChoice(fusion, "edition", "custom");
  const back = withChoice(custom, "edition", "fusion");
  expect(back).toEqual(fusion);
  expect(rolesAfterChange(custom, back, rolesAfterChange(fusion, custom, mine))).toEqual(mine);
});
