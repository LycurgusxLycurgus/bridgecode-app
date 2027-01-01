import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";
import { render, act } from "../../test/render";

const fixture = vi.hoisted(() => ({
  registry: null as unknown,
  startTurn: vi.fn(),
  navigate: vi.fn(),
  projects: [] as unknown[],
}));
vi.mock("../state/entities", () => ({ readProjects: () => fixture.projects }));
vi.mock("../rpc/atomRegistry", async () => {
  const { AtomRegistry } = await import("effect/reactivity");
  fixture.registry = AtomRegistry.make();
  return {
    get appAtomRegistry() {
      return fixture.registry;
    },
  };
});
vi.mock("../state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => fixture.startTurn,
}));
vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: () => fixture.navigate,
}));

import { environmentServerConfigsAtom } from "../state/server";
import { useStartTaskContinuations } from "./useStartTaskContinuations";

const environmentId = EnvironmentId.make("environment:continuation");
const projectId = ProjectId.make("project:continuation");
const projectRoot = "C:\\project";
const firstMessage = "Start from the archived task.";

function Starter() {
  const start = useStartTaskContinuations();
  return (
    <button
      onClick={() =>
        void start(environmentId, projectRoot, [
          { slug: "first", firstMessage },
          { slug: "second", firstMessage: "Start another task." },
        ])
      }
    >
      Start
    </button>
  );
}

describe("task continuations", () => {
  it("starts the recorded messages in new project threads and opens the first", async () => {
    fixture.startTurn.mockReset().mockResolvedValue(AsyncResult.success({}));
    fixture.navigate.mockReset();
    fixture.projects = [
      {
        id: projectId,
        environmentId,
        workspaceRoot: projectRoot,
        title: "Project",
        defaultModelSelection: null,
        scripts: [],
      },
    ];
    const registry = AtomRegistry.make({
      initialValues: [
        [
          environmentServerConfigsAtom,
          new Map([[environmentId, { settings: DEFAULT_SERVER_SETTINGS, providers: [] }]]),
        ],
      ],
    });
    fixture.registry = registry;
    try {
      await using screen = await render(<Starter />, { router: false });
      await act(async () => {
        screen.container.querySelector("button")!.click();
      });
      expect(fixture.startTurn).toHaveBeenCalledTimes(2);
      const first = fixture.startTurn.mock.calls[0]![0];
      expect(first.environmentId).toBe(environmentId);
      expect(first.input.message.text).toBe(firstMessage);
      expect(first.input.bootstrap.createThread).toMatchObject({ projectId, worktreePath: null });
      expect(fixture.navigate).toHaveBeenCalledWith({
        to: "/$environmentId/$threadId",
        params: { environmentId, threadId: first.input.threadId },
      });
    } finally {
      registry.dispose();
    }
  });
});
