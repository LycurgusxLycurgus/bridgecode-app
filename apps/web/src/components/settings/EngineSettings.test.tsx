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
        doctor: { ok: false, checks: [{ detail: "example failure" }] },
      };
      const html = renderToStaticMarkup(<EngineReportView report={report} />);
      expect(html).not.toMatch(/\bexp\b/i);
      for (const value of [
        report.installedVersion,
        report.bundledVersion,
        "Fusion",
        "example failure",
        "Lead",
        "Reviewer (fast)",
        "Reviewer (full)",
        "Same as the lead",
      ])
        expect(html).toContain(value);
    },
  );
});
