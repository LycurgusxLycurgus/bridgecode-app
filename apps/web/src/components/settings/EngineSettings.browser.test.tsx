import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
const fixture = vi.hoisted(() => ({
  report: null as unknown,
  all: false,
  scopes: [] as unknown[],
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
const adaptation = {
  slug: "Adapt Bridgecode",
  archivePath: "agentic/harness.md",
  firstMessage: "Adapt the harness.",
};
vi.mock("@t3tools/client-runtime/state/runtime", async (original) => ({
  ...(await original()),
  runAtomCommand: async (
    _registry: unknown,
    _command: unknown,
    target: { input: { fates?: unknown; edition?: string } },
  ) => {
    fixture.inputs.push(target.input);
    if (target.input.edition === "custom") {
      return {
        _tag: "Success",
        value: { state: "ready", notice: "Done", continuations: [adaptation] },
      };
    }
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
vi.mock("@effect/atom-react", async (original) => {
  const actual = await original<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomValue: (atom: unknown) =>
      atom === "report"
        ? fixture.report
        : atom === "providers"
          ? []
          : actual.useAtomValue(atom as Parameters<typeof actual.useAtomValue>[0]),
  };
});
vi.mock("../../rpc/atomRegistry", async (original) => {
  const actual = await original<typeof import("../../rpc/atomRegistry")>();
  const registry = actual.appAtomRegistry;
  const refresh = registry.refresh.bind(registry);
  vi.spyOn(registry, "refresh").mockImplementation((atom) => {
    if ((atom as unknown) !== "report") refresh(atom);
  });
  return actual;
});
vi.mock("./SettingsScopeContext", async (original) => ({
  ...(await original()),
  useSettingsScope: () => {
    const member = {
      id: ProjectId.make("project:engine"),
      environmentId: EnvironmentId.make("environment:engine"),
      workspaceRoot: "C:\\project",
      title: "Project",
    };
    return {
      scope: {
        kind: fixture.all ? "all" : "project",
        members: fixture.all ? [] : [member],
        environmentIds: [member.environmentId],
      },
      groups: [
        {
          ...member,
          projectKey: "key",
          displayName: "Project",
          archived: false,
          memberProjects: [member],
        },
      ],
      search: {},
      selectScope: (next: unknown) => fixture.scopes.push(next),
    };
  },
}));
vi.mock("../ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("./useScopedSettings", async (original) => ({
  ...(await original()),
  useScopedSettings: () => ({ installBridgecodeAutomatically: true }),
  useUpdateScopedSettings: () => () => {},
  useClearScopedSettings: () => () => {},
}));
vi.mock("../../state/server", async (original) => ({
  ...(await original()),
  serverEnvironment: {
    ...(await original<typeof import("../../state/server")>()).serverEnvironment,
    engineReport: () => "report",
    providersValueAtom: () => "providers",
    confirmBridgecodeUpdate: "update",
    changeBridgecodeChoice: "change",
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
    await using _screen = await render(<EngineSettings />);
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
    await using _screen = await render(<EngineSettings />);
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
      expected: ["4.6.1", "Codex only", "terminal installation"],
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
    await using _screen = await render(<EngineSettings />);
    await expect.element(page.getByRole("heading", { name: "Setup" })).toBeVisible();
    for (const value of expected) expect(document.body.textContent).toContain(value);
    // One main action: install where nothing is, update where it is older. Repair needs an installation.
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const installed = report.installedVersion !== null;
    await expect.element(button(installed ? "Update" : "Install")).toBeVisible();
    await expect.element(button(installed ? "Install" : "Update")).not.toBeInTheDocument();
    if (installed) await expect.element(button("Repair")).toBeVisible();
    else await expect.element(button("Repair")).not.toBeInTheDocument();
  });
  it("offers Apply and Discard only once the setup is changed", async () => {
    fixture.report = AsyncResult.success({
      ...base,
      installedVersion: base.bundledVersion,
      edition: "fusion",
      extensions: ["cheapgpt-cheap"],
      doctor: { ok: true, checks: [] },
    });
    await using _screen = await render(<EngineSettings />);
    const apply = page.getByRole("button", { name: "Apply", exact: true });
    await expect.element(page.getByRole("heading", { name: "Setup" })).toBeVisible();
    await expect.element(apply).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("combobox", { name: "Cheap" }));
    await userEvent.click(page.getByRole("option", { name: /^Off/u }));
    await expect.element(apply).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Discard" }));
    await expect.element(apply).not.toBeInTheDocument();
  });
  it("applies Custom, which keeps Cheap for later, and starts the adaptation conversation", async () => {
    fixture.inputs = [];
    fixture.continuations = [];
    fixture.report = AsyncResult.success({
      ...base,
      installedVersion: base.bundledVersion,
      edition: "fusion",
      extensions: ["cheapgpt-cheap"],
      doctor: { ok: true, checks: [] },
    });
    await using _screen = await render(<EngineSettings />);
    await userEvent.click(page.getByRole("combobox", { name: "Edition" }));
    await userEvent.click(page.getByRole("option", { name: /^Custom/u }));
    await userEvent.click(page.getByRole("button", { name: "Apply", exact: true }));
    expect(fixture.inputs.at(-1)).toEqual({
      projectRoot: "C:\\project",
      edition: "custom",
      // Sent as they are: Custom keeps them for the other editions.
      extensions: ["cheapgpt:cheap"],
      roles: {},
    });
    expect(fixture.continuations.at(-1)).toEqual([
      EnvironmentId.make("environment:engine"),
      "C:\\project",
      [adaptation],
    ]);
  });
  it("lists every project and opens one", async () => {
    fixture.all = true;
    fixture.scopes = [];
    fixture.report = AsyncResult.success({
      ...base,
      installedVersion: "4.6.7-app.12",
      edition: "fusion",
      extensions: ["cheapgpt-cheap"],
      doctor: {},
    });
    try {
      await using _screen = await render(<EngineSettings />);
      await expect.element(page.getByText("4.6.7-app.12 · Fusion · cheapgpt-cheap")).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Open Project" }));
      expect(fixture.scopes).toEqual([{ project: "key" }]);
    } finally {
      fixture.all = false;
    }
  });
});
