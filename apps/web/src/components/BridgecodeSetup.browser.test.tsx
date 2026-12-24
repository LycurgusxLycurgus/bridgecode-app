import { EnvironmentId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
const state = vi.hoisted(() => ({
  incoming: null as unknown,
  providersAtom: {},
  environments: [] as string[],
  calls: [] as string[],
  continuations: [] as unknown[],
  inputs: [] as Array<{ projectRoot: string; fates?: Array<{ slug: string; fate: string }> }>,
  reason: "Doctor failed",
  changeStates: [] as string[],
  outcome: "ready",
  closed: 0,
  providers: [] as unknown[],
  waitForInstall: false,
  finishInstall: undefined as undefined | (() => void),
}));
vi.mock("../hooks/useStartTaskContinuations", () => ({
  useStartTaskContinuations:
    () =>
    async (...args: unknown[]) => {
      state.continuations.push(args);
    },
}));
vi.mock("@effect/atom-react", async (original) => ({
  ...(await original()),
  useAtomValue: (atom: unknown) =>
    atom === state.providersAtom ? state.providers : state.incoming,
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (original) => ({
  ...(await original()),
  runAtomCommand: async (
    _registry: unknown,
    command: string,
    target: {
      environmentId: string;
      input: { projectRoot: string; fates?: Array<{ slug: string; fate: string }> };
    },
  ) => {
    state.calls.push(command);
    state.environments.push(target.environmentId);
    state.inputs.push(target.input);
    if (command === "install" && state.waitForInstall)
      await new Promise<void>((resolve) => {
        state.finishInstall = resolve;
      });
    return {
      _tag: "Success",
      value: {
        state: command === "change" ? (state.changeStates.shift() ?? state.outcome) : state.outcome,
        notice: state.reason,
        tasks: [
          { slug: "example", goal: "Finish the project", state: "in progress" },
          { slug: "second", goal: "Review the work", state: "waiting" },
        ],
        continuations: [
          { slug: "example", archivePath: "archive/example", firstMessage: "Continue example" },
        ],
        next: "Open Settings > Engine",
      },
    };
  },
}));
vi.mock("../state/server", () => ({
  serverEnvironment: {
    providersValueAtom: () => state.providersAtom,
    repairBridgecode: "repair",
    bridgecodeInstallNotice: () => ({}),
    installBridgecode: "install",
    declineBridgecode: "decline",
    changeBridgecodeChoice: "change",
  },
}));
import { act, fakeTimers, render } from "../../test/render";
import { BridgecodeSetup, BridgecodeSetupHost, ChoiceStep, defaultChoice } from "./BridgecodeSetup";
const environmentId = EnvironmentId.make("environment:test");
/** The option with exactly this name on the step shown. */
const option = (name: string) =>
  [...document.querySelectorAll<HTMLElement>("[role=radio]")].find(
    (radio) =>
      document.getElementById(radio.getAttribute("aria-labelledby") ?? "")?.textContent === name,
  );
const press = async (label: string, times = 1) => {
  for (let i = 0; i < times; i++) {
    const button = [...document.querySelectorAll("button")].find(
      (item) => item.textContent === label,
    );
    expect(button).toBeDefined();
    await act(async () => button?.click());
  }
};
describe("Bridgecode setup", () => {
  it("previews writes and records a cancellation for a non-root folder", async () => {
    state.calls = [];
    state.closed = 0;
    await using _screen = await render(
      <BridgecodeSetup
        environmentId={environmentId}
        notice={{ projectRoot: "C:\\repo\\sub", state: "offer", notice: "", gitContext: "inside" }}
        onClose={() => state.closed++}
      />,
      { router: false },
    );
    await expect.element(page.getByText("In 5 s, Bridgecode installs in sub")).toBeVisible();
    await expect.element(page.getByText("+ README_HUMAN.txt")).toBeVisible();
    await expect.element(page.getByText(/parent repository/)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Cancel: write nothing" }));
    expect(state.calls).toEqual(["decline"]);
    expect(state.closed).toBe(1);
  });
  it("starts at zero and reaches a truthful failure with a repair action", async () => {
    using _timers = fakeTimers();
    state.calls = [];
    state.outcome = "failed";
    try {
      await using _screen = await render(
        <BridgecodeSetup
          environmentId={environmentId}
          notice={{ projectRoot: "C:\\empty", state: "offer", notice: "", gitContext: "none" }}
          onClose={() => {}}
        />,
        { router: false },
      );
      expect(document.body.textContent).toContain("Bridgecode creates one");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5100);
      });
      expect(state.calls).toEqual(["install"]);
      expect(document.body.textContent).toContain("Doctor failed");
      const button = [...document.querySelectorAll("button")].find(
        (item) => item.textContent === "Repair",
      );
      await act(() => button?.click());
      expect(state.calls).toEqual(["install", "repair"]);
    } finally {
    }
  });
  it("shows choice and confirmation after a successful install", async () => {
    using _timers = fakeTimers();
    state.calls = [];
    state.outcome = "ready";
    state.providers = [
      {
        driver: "claudeAgent",
        enabled: true,
        auth: { status: "authenticated" },
        models: [
          {
            slug: "claude-opus-5-5",
            name: "Claude Opus 5.5",
            aliases: ["opus", "opus-5.5", "claude-opus-5.5"],
            capabilities: {
              optionDescriptors: [{ id: "effort", type: "select", options: [{ id: "medium" }] }],
            },
          },
        ],
      },
    ];
    try {
      await using _screen = await render(
        <BridgecodeSetup
          environmentId={environmentId}
          notice={{ projectRoot: "C:\\repo", state: "offer", notice: "", gitContext: "root" }}
          onClose={() => {}}
        />,
        { router: false },
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5100);
      });
      expect(document.body.textContent).toContain("Choose who leads");
      // One question per step: who leads, cheaper builders, a council.
      await press("Continue");
      expect(document.body.textContent).toContain("Use cheaper models to build?");
      await press("Continue");
      expect(document.body.textContent).toContain("Add a council?");
      expect(state.calls).toEqual(["install"]);
      await press("Continue");
      expect(state.calls).toEqual(["install", "change"]);
      expect(document.body.textContent).toContain("Bridgecoded.");
      expect(document.body.textContent).toContain("CLAUDE.md is in place");
    } finally {
    }
  });
  it("shows installation in progress before the server responds", async () => {
    using _timers = fakeTimers();
    state.calls = [];
    state.outcome = "ready";
    state.waitForInstall = true;
    await using _screen = await render(
      <BridgecodeSetup
        environmentId={environmentId}
        notice={{ projectRoot: "C:\\repo", state: "offer", notice: "", gitContext: "root" }}
        onClose={() => {}}
      />,
      { router: false },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(document.body.textContent).toContain("Installing and checking the engine");
    state.waitForInstall = false;
    await act(async () => {
      state.finishInstall?.();
    });
    expect(document.body.textContent).toContain("Choose who leads");
  });
  it("G15.C2 a failure shows folder name, full path, Repair and Leave this folder as it is, and Leave declines that folder", async () => {
    state.calls = [];
    state.inputs = [];
    state.closed = 0;
    await using _screen = await render(
      <BridgecodeSetup
        environmentId={environmentId}
        notice={{
          projectRoot: "C:\\work\\codex_iteration",
          state: "failed",
          notice: "Bridgecode error: Managed file conflict: .bridgecode/engine/cards/loop.md",
          next: "Open Settings > Engine",
        }}
        onClose={() => state.closed++}
      />,
      { router: false },
    );
    await expect
      .element(page.getByText("Bridgecode could not finish in codex_iteration"))
      .toBeVisible();
    await expect.element(page.getByText("C:\\work\\codex_iteration")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Repair" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Leave this folder as it is" }));
    expect(state.calls).toEqual(["decline"]);
    expect(state.inputs).toEqual([{ projectRoot: "C:\\work\\codex_iteration" }]);
    expect(state.closed).toBe(1);
  });
  it("G15.C2 Repair targets the failed folder and environment, then opens the next failed folder on success", async () => {
    state.calls = [];
    state.inputs = [];
    state.environments = [];
    state.outcome = "ready";
    state.incoming = {
      environmentId,
      notices: {
        first: { projectRoot: "/work/first", state: "failed", notice: "First failure" },
        second: { projectRoot: "/work/second", state: "failed", notice: "Second failure" },
      },
    };
    await using _screen = await render(<BridgecodeSetupHost />, { router: false });
    await expect.element(page.getByText("/work/first")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Repair" }));
    expect(state.calls).toEqual(["repair"]);
    expect(state.inputs).toEqual([{ projectRoot: "/work/first" }]);
    expect(state.environments).toEqual([environmentId]);
    await expect.element(page.getByText("/work/second")).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Second failure");
    state.incoming = null;
  });
  it("G15.C2 failed Repair shows the new error in the dialog and keeps Repair and Leave available", async () => {
    state.outcome = "failed";
    state.reason = "Cannot write the managed file";
    const close = vi.fn();
    await using _screen = await render(
      <BridgecodeSetup
        environmentId={environmentId}
        notice={{ projectRoot: "/work/first", state: "failed", notice: "Update failed" }}
        onClose={close}
      />,
      { router: false },
    );
    const repair = page.getByRole("button", { name: "Repair" });
    await userEvent.click(repair);
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent(`Repair could not finish: ${state.reason}`);
    await expect.element(repair).toBeEnabled();
    await expect
      .element(page.getByRole("button", { name: "Leave this folder as it is" }))
      .toBeEnabled();
    expect(close).not.toHaveBeenCalled();
    state.reason = "Doctor failed";
  });
  it.each(["failed", "incompatible", "interrupted", "update-held"])(
    "shows the server's %s reason and a real next action",
    async (status) => {
      await using _screen = await render(
        <BridgecodeSetup
          environmentId={environmentId}
          notice={{
            projectRoot: "C:\\repo",
            state: status,
            notice: "Server reason for " + status,
            next: "Open Settings > Engine",
          }}
          onClose={() => {}}
        />,
        { router: false },
      );
      await expect.element(page.getByText("Server reason for " + status)).toBeVisible();
      await expect.element(page.getByRole("button", { name: "Repair" })).toBeVisible();
    },
  );
  it.each([
    [
      "missing bundled method",
      "This installation cannot set up Bridgecode: its bundled method is missing.",
    ],
    ["wrong bundled version", "This installation cannot set up Bridgecode: wrong package version."],
    ["doctor failure", "Bridgecode doctor failed: integrity check failed."],
    ["unwritable folder", "Access denied writing to the project folder."],
  ])("shows %s and opens its next action", async (_kind, reason) => {
    using _timers = fakeTimers();
    state.calls = [];
    state.inputs = [];
    state.outcome = "failed";
    state.reason = reason;
    await using _screen = await render(
      <BridgecodeSetup
        environmentId={environmentId}
        notice={{ projectRoot: "C:\\failure", state: "offer", notice: "" }}
        onClose={() => {}}
      />,
      { router: false },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(document.body.textContent).toContain(reason);
    const next = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Repair",
    );
    expect(next).toBeDefined();
    await act(() => next?.click());
    expect(state.calls).toEqual(["install", "repair"]);
    state.reason = "Doctor failed";
  });
  it("G9.C3 preselects cheap-100 when cheap is not advertised", async () => {
    using _timers = fakeTimers();
    state.calls = [];
    state.outcome = "ready";
    // The live providers' shapes: Claude names its effort option "effort", Codex "reasoningEffort".
    const model = (slug: string, name: string, optionId: string, ...efforts: string[]) => ({
      slug,
      name,
      capabilities: {
        optionDescriptors: [
          { id: optionId, type: "select", options: efforts.map((id) => ({ id })) },
        ],
      },
    });
    state.providers = [
      {
        driver: "claudeAgent",
        enabled: true,
        auth: { status: "authenticated" },
        models: [
          {
            ...model("claude-opus-5-5", "Claude Opus 5.5", "effort", "medium"),
            aliases: ["opus-5.5"],
          },
          {
            ...model("claude-sonnet-5-5", "Claude Sonnet 5.5", "effort", "medium"),
            aliases: ["sonnet-5.5"],
          },
          {
            ...model("claude-fable-5-1", "Claude Fable 5.1", "effort", "xhigh"),
            aliases: ["fable-5.1"],
          },
        ],
      },
      {
        driver: "codex",
        enabled: true,
        auth: { status: "authenticated" },
        models: [
          model("gpt-6.1-terra", "GPT-6.1 Terra", "reasoningEffort", "max"),
          model("gpt-6-luna", "GPT-6-Luna", "reasoningEffort", "max"),
        ],
      },
    ];
    await using _screen = await render(
      <BridgecodeSetup
        environmentId={environmentId}
        notice={{ projectRoot: "C:\\fallback", state: "offer", notice: "" }}
        onClose={() => {}}
      />,
      { router: false },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    await press("Continue");
    expect(option("cheap-100")?.getAttribute("aria-checked")).toBe("true");
    expect(document.body.textContent).toContain("runnable fallback is selected");
    expect(document.body.textContent).toContain("gpt-6.1-terra at medium");
  });
  it("names an open task, waits for confirmation, then focuses the composer on Accept", async () => {
    using _timers = fakeTimers();
    state.calls = [];
    state.inputs = [];
    state.outcome = "ready";
    state.reason = "Changing edition affects open tasks: example: FOCUSED DEFINE (4.6.0)";
    state.changeStates = ["update-held", "ready"];
    state.providers = [
      {
        driver: "claudeAgent",
        enabled: true,
        auth: { status: "authenticated" },
        models: [
          {
            slug: "claude-opus-5-5",
            name: "Claude Opus 5.5",
            aliases: ["opus", "opus-5.5", "claude-opus-5.5"],
            capabilities: {
              optionDescriptors: [{ id: "effort", type: "select", options: [{ id: "medium" }] }],
            },
          },
        ],
      },
    ];
    await using _screen = await render(
      <>
        <div data-composer-rich-text="true" tabIndex={0} />
        <BridgecodeSetup
          environmentId={environmentId}
          notice={{ projectRoot: "C:\\held", state: "offer", notice: "" }}
          onClose={() => {}}
        />
      </>,
      { router: false },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    const click = async (label: string) => {
      const button = [...document.querySelectorAll("button")].find(
        (item) => item.textContent === label,
      );
      expect(button).toBeDefined();
      await act(async () => {
        button?.click();
      });
    };
    await press("Continue", 3);
    expect(document.body.textContent).toContain("example: FOCUSED DEFINE");
    expect(document.body.textContent).toContain("Finish the project");
    expect(
      (
        Array.from(document.querySelectorAll("button")).find(
          (button) => button.textContent === "Confirm change",
        ) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await act(async () => {
      (document.querySelector('input[type="radio"][name$="-example"]') as HTMLInputElement).click();
    });
    expect(
      (
        Array.from(document.querySelectorAll("button")).find(
          (button) => button.textContent === "Confirm change",
        ) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await act(async () => {
      (
        document.querySelectorAll('input[type="radio"][name$="-second"]')[1] as HTMLInputElement
      ).click();
    });
    await click("Confirm change");
    expect(state.inputs.at(-1)?.fates).toEqual([
      { slug: "example", fate: "now" },
      { slug: "second", fate: "later" },
    ]);
    expect(state.continuations.at(-1)).toEqual([
      environmentId,
      "C:\\held",
      [{ slug: "example", archivePath: "archive/example", firstMessage: "Continue example" }],
    ]);
    await click("Accept");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(document.activeElement?.getAttribute("data-composer-rich-text")).toBe("true");
    state.reason = "Doctor failed";
  });
  it("G9.C3 turning a runnable cheapGPT off shows no fallback reason", async () => {
    using _timers = fakeTimers();
    state.calls = [];
    state.outcome = "ready";
    const model = (slug: string, name: string, optionId: string, ...efforts: string[]) => ({
      slug,
      name,
      capabilities: {
        optionDescriptors: [
          { id: optionId, type: "select", options: efforts.map((id) => ({ id })) },
        ],
      },
    });
    state.providers = [
      {
        driver: "claudeAgent",
        enabled: true,
        auth: { status: "authenticated" },
        models: [
          {
            ...model("claude-opus-5-5", "Claude Opus 5.5", "effort", "medium", "xhigh"),
            aliases: ["opus-5.5"],
          },
          {
            ...model("claude-sonnet-5-5", "Claude Sonnet 5.5", "effort", "medium"),
            aliases: ["sonnet-5.5"],
          },
          {
            ...model("claude-fable-5-1", "Claude Fable 5.1", "effort", "xhigh"),
            aliases: ["fable-5.1"],
          },
        ],
      },
      {
        driver: "codex",
        enabled: true,
        auth: { status: "authenticated" },
        models: [
          model("gpt-6.1-terra", "GPT-6.1 Terra", "reasoningEffort", "medium", "max"),
          model("gpt-6-luna", "GPT-6-Luna", "reasoningEffort", "max"),
        ],
      },
    ];
    await using _screen = await render(
      <BridgecodeSetup
        environmentId={environmentId}
        notice={{ projectRoot: "C:\\runnable", state: "offer", notice: "" }}
        onClose={() => {}}
      />,
      { router: false },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    await press("Continue");
    expect(option("cheap")?.getAttribute("aria-checked")).toBe("true");
    expect(document.body.textContent).not.toContain("runnable fallback is selected");
    await act(async () => {
      option("Off")?.click();
    });
    expect(option("Off")?.getAttribute("aria-checked")).toBe("true");
    expect(document.body.textContent).not.toContain("runnable fallback is selected");
  });
  it("keeps one size from the countdown to the end", async () => {
    using _timers = fakeTimers();
    state.outcome = "ready";
    await using _screen = await render(
      <BridgecodeSetup
        environmentId={environmentId}
        notice={{ projectRoot: "C:\\size", state: "offer", notice: "", gitContext: "none" }}
        onClose={() => {}}
      />,
      { router: false },
    );
    const size = () => {
      const popup = document.querySelector<HTMLElement>("[role=dialog]")!;
      return [popup.offsetWidth, popup.offsetHeight];
    };
    const first = size();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(document.body.textContent).toContain("Choose who leads");
    expect(size()).toEqual(first);
    for (const _step of [2, 3, 4]) {
      await press("Continue");
      expect(size()).toEqual(first);
    }
    expect(document.body.textContent).toContain("Bridgecoded.");
  });
  it("G9.C3 shows unavailable profile reasons and offers Codex only", async () => {
    await using _screen = await render(
      <ChoiceStep part="edition" value={defaultChoice} onChange={() => {}} providers={[]} />,
      { router: false },
    );
    await expect.element(page.getByText(/not advertised by a signed-in/).first()).toBeVisible();
    await expect.element(page.getByText(/no signed-in Codex instance/).first()).toBeVisible();
    expect(document.body.textContent).not.toContain("coming next");
  });
  it("G9.C3 Codex only is a choice when a Codex instance is signed in", async () => {
    const chosen: Array<{ edition: string }> = [];
    const codex = {
      driver: "codex",
      enabled: true,
      auth: { status: "authenticated" },
      models: [
        {
          slug: "gpt-6.1-sol",
          name: "GPT-6.1 Sol",
          capabilities: {
            optionDescriptors: [
              { id: "reasoningEffort", type: "select", options: [{ id: "medium" }] },
            ],
          },
        },
      ],
    } as unknown as ServerProvider;
    await using _screen = await render(
      <ChoiceStep
        part="edition"
        value={defaultChoice}
        onChange={(value) => chosen.push(value)}
        providers={[codex]}
      />,
      { router: false },
    );
    expect(document.body.textContent).toContain("Fusion");
    expect(document.body.textContent).not.toMatch(/\bEXP\b/iu);
    const codexOnly = option("Codex only");
    expect(codexOnly?.hasAttribute("data-disabled")).toBe(false);
    await act(async () => {
      codexOnly?.click();
    });
    expect(chosen.at(-1)?.edition).toBe("codex");
  });
});
