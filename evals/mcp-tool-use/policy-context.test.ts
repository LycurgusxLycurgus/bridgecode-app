import { assert, it } from "@effect/vitest";
import { policyContext } from "./policy-context.ts";

it("adds exactly the supplied policy without dropping case context", () => {
  assert.strictEqual(policyContext("case", undefined), "case");
  assert.strictEqual(policyContext("case", "policy A\n"), "case\n\nProject CLAUDE.md:\npolicy A\n");
  assert.strictEqual(policyContext(undefined, "policy B"), "Project CLAUDE.md:\npolicy B");
});
