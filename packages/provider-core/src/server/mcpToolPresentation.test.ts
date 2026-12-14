import { describe, expect, it } from "@effect/vitest";
import { mcpToolPresentation } from "./mcpToolPresentation.ts";

describe("mcpToolPresentation", () => {
  it.each(["t3-code", "t3_code", "t3code", "t3-code-direct", "t3_code_direct"])(
    "names Bridgecode for an unknown tool on %s",
    (serverName) => {
      expect(mcpToolPresentation({ serverName, toolName: "unknown_tool" }).toolSource?.name).toBe(
        "Bridgecode",
      );
    },
  );

  it("keeps the external server name for an unknown tool", () => {
    expect(
      mcpToolPresentation({ serverName: "github", toolName: "unknown_tool" }).toolSource?.name,
    ).toBe("github");
  });

  it.each([
    "javascript:alert(1)",
    "file:///tmp/logo.png",
    "not a URL",
    "https://example.com/" + "x".repeat(4096),
  ])("ignores an invalid logo %s", (iconUrl) => {
    expect(
      mcpToolPresentation({
        serverName: "weather",
        toolName: "get_weather",
        iconUrl,
        title: "x".repeat(161),
      }),
    ).toEqual({
      title: "get weather",
      toolSource: { key: "mcp:weather", name: "weather", kind: "integration" },
    });
  });
});
