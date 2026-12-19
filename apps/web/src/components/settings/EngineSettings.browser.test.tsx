import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
const fixture = vi.hoisted(() => ({
  report: null as unknown,
  inputs: [] as unknown[],
  continuations: [] as unknown[],
}));
vi.mock("../../hooks/useStartTaskContinuations", () => ({
  useStartTaskContinuations:
    () =>
    async (...args: unknown[]) => {
      fixture.continuations.push(args);
    },
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (original) => ({
  ...(await original()),
  runAtomCommand: async (
    _registry: unknown,
    _command: unknown,
    target: { input: { fates?: unknown } },
  ) => {
    fixture.inputs.push(target.input);
    return {
      _tag: "Success",
      value: target.input.fates
        ? {
            state: "ready",
            notice: "Done",
            continuations: [
              { slug: "one", archivePath: "archive/one", firstMessage: "Continue one" },
            ],
          }
        : {
            state: "update-held",
            notice: "Choose",
            tasks: [
              { slug: "one", goal: "First goal", state: "in progress" },
              { slug: "two", goal: "Second goal", state: "waiting" },
            ],
          },
    };
  },
}));
vi.mock("@effect/atom-react", async (original) => ({
  ...(await original()),
  useAtomValue: (atom: string) => (atom === "report" ? fixture.report : []),
}));
vi.mock("../../rpc/atomRegistry", () => ({
  appAtomRegistry: { refresh: () => {} },
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [
    {
      id: ProjectId.make("project:engine"),
      environmentId: EnvironmentId.make("environment:engine"),
      workspaceRoot: "C:\\project",
      title: "Project",
    },
  ],
}));
vi.mock("./useScopedSettings", () => ({
  useScopedSettings: () => ({ installBridgecodeAutomatically: true }),
  useUpdateScopedSettings: () => () => {},
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    engineReport: () => "report",
    providersValueAtom: () => "providers",
    confirmBridgecodeUpdate: "update",
  },
}));
import { render } from "../../../test/render";
import { EngineSettings } from "./EngineSettings";
const base = {
  bundledVersion: "4.6.1-app.1",
  extensions: [],
  roles: {},
  setup: null,
  tasks: "",
  edition: null,
};
describe("Settings Engine project reports", () => {
  it("holds an update until every task has a fate and starts continuations", async () => {
    fixture.inputs = [];
    fixture.continuations = [];
    fixture.report = AsyncResult.success({ ...base, installedVersion: "4.6.0", doctor: {} });
    await using _screen = await render(<EngineSettings />, { router: false });
    await userEvent.click(page.getByRole("button", { name: "Update", exact: true }));
    expect(document.body.textContent).toContain("First goal");
    expect(document.body.textContent).toContain("Second goal");
    const confirm = page.getByRole("button", { name: "Confirm change" });
    await expect.element(confirm).toBeDisabled();
    const radios = document.querySelectorAll<HTMLInputElement>('input[type="radio"][name$="-one"]');
    radios[0]?.click();
    await expect.element(confirm).toBeDisabled();
    document.querySelectorAll<HTMLInputElement>('input[type="radio"][name$="-two"]')[1]?.click();
    await userEvent.click(confirm);
    expect(fixture.inputs.at(-1)).toEqual({
      projectRoot: "C:\\project",
      fates: [
        { slug: "one", fate: "now" },
        { slug: "two", fate: "later" },
      ],
    });
    expect(fixture.continuations.at(-1)).toEqual([
      EnvironmentId.make("environment:engine"),
      "C:\\project",
      [{ slug: "one", archivePath: "archive/one", firstMessage: "Continue one" }],
    ]);
  });
  it("cancels a held update without sending another operation", async () => {
    fixture.inputs = [];
    fixture.report = AsyncResult.success({ ...base, installedVersion: "4.6.0", doctor: {} });
    await using _screen = await render(<EngineSettings />, { router: false });
    await userEvent.click(page.getByRole("button", { name: "Update", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    expect(fixture.inputs).toHaveLength(1);
  });
  it.each([
    {
      name: "older",
      report: {
        ...base,
        installedVersion: "4.6.0-app.1",
        edition: "exp",
        doctor: {
          ok: false,
          checks: [{ detail: "Use doctor from the installed exact package version" }],
        },
        tasks: "demo: FOCUSED DEFINE (4.6.0)",
      },
      expected: [
        "4.6.0-app.1",
        "Fusion",
        "demo: FOCUSED DEFINE",
        "Use doctor from the installed exact package version",
      ],
    },
    {
      name: "incompatible",
      report: {
        ...base,
        installedVersion: "4.6.1",
        edition: "codex",
        doctor: { ok: false, checks: [{ detail: "terminal installation" }] },
      },
      expected: ["4.6.1", "codex", "terminal installation"],
    },
    {
      name: "uninstalled",
      report: {
        ...base,
        installedVersion: null,
        doctor: { ok: false, checks: [{ detail: "No Bridgecode installation here" }] },
      },
      expected: ["Not installed", "No Bridgecode installation here", "Install"],
    },
  ])("shows the $name report and available actions", async ({ report, expected }) => {
    fixture.report = AsyncResult.success(report);
    await using _screen = await render(<EngineSettings />, { router: false });
    await expect.element(page.getByRole("heading", { name: "Engine" })).toBeVisible();
    for (const value of expected) expect(document.body.textContent).toContain(value);
    await expect.element(page.getByRole("button", { name: "Repair" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Update", exact: true })).toBeVisible();
  });
});
