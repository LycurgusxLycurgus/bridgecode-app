import { describe, expect, it } from "vite-plus/test";
import {
  T3_MCP_TOOL_NAMES,
  resolveT3McpToolDefinition,
} from "@t3tools/shared/t3McpToolPresentation";

describe("G8.C4 t3ToolSentence", () => {
  it.each([...T3_MCP_TOOL_NAMES])("labels %s without naming T3", (name) => {
    const labels = resolveT3McpToolDefinition(name)!.labels;
    expect(labels.join(" ")).not.toMatch(/\bT3\b/i);
  });

  it("names Bridgecode while waiting for a thread", () => {
    const labels = resolveT3McpToolDefinition("t3_thread_wait")!.labels;
    expect(`${labels[1]} ${labels[3]}`).toBe("Waiting for a Bridgecode thread");
  });
});
