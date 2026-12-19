import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { EngineReportView } from "./EngineSettings";
vi.mock("gt-react", async (original) => ({
  ...(await original()),
  useGT: () => (text: string) => text,
  T: ({ children }: { children: React.ReactNode }) => children,
}));

describe("Engine report", () => {
  it.each(["fusion", "exp"])(
    "G10.C2 %s G10.C1 renders every value of the server report",
    (edition) => {
      const report = {
        installedVersion: "4.6.0-app.1",
        bundledVersion: "4.6.1-app.1",
        edition,
        extensions: ["cheapgpt-cheap"],
        roles: { reviewer: [{ model: "example-model", effort: "high", source: "core+override" }] },
        doctor: { ok: false, checks: [{ detail: "example failure" }] },
        tasks: "BRIDGECODE demo (4.6.7): KNOWN_SOLUTION · DEFINE",
      };
      const html = renderToStaticMarkup(<EngineReportView report={report} />);
      expect(html).not.toMatch(/\bexp\b/i);
      for (const value of [
        report.installedVersion,
        report.bundledVersion,
        "Fusion",
        report.extensions[0],
        "example-model",
        "high",
        "core+override",
        "example failure",
        report.tasks,
      ])
        expect(html).toContain(value);
    },
  );
});
