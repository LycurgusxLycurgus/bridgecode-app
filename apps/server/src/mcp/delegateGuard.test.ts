// oxlint-disable effecttsgo/node-builtin-import -- Real Git workspaces and the installation and task records on disk.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { bridgecodeRootFor, rootProject } from "../bridgecode/BridgecodeSpine.ts";
import { APP_PACKAGE_VERSION } from "../bridgecode/appPackage.ts";
import * as NodeURL from "node:url";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type ProviderOptionDescriptor } from "@t3tools/contracts/model";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { OrchestratorMcpDelegateTaskResult } from "@t3tools/contracts/orchestratorMcp";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerProvider } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";

import { CodexOrchestratorReplayHarness } from "../orchestration-v2/Adapters/CodexAdapter.testkit.ts";
import * as CommandReceiptStore from "../orchestration-v2/CommandReceiptStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import {
  decodeProviderReplayNdjson,
  materializeReplayTranscriptWorkspace,
} from "@t3tools/provider-testing/replayTranscript";
import * as ProviderRegistryMock from "../provider/testUtils/providerRegistryMock.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ThreadHandoff from "../peer/handoff/ThreadHandoff.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import * as McpHttpServer from "./McpHttpServer.ts";
import * as McpInvocationContext from "./McpInvocationContext.ts";
import * as PeerForwarding from "../peer/PeerForwarding.ts";
import * as PeerLinkRequests from "../peer/PeerLinkRequests.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";

const layerOrchestratorToolkit = McpHttpServer.layerOrchestratorToolkit.pipe(
  Layer.provide(Layer.mock(ThreadLaunchService.ThreadLaunchService)({})),
  Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
);

const parentThreadId = ThreadId.make("thread:mcp-orchestrator-parent");
const projectId = ProjectId.make("project:mcp-orchestrator");
const codexInstanceId = ProviderInstanceId.make("codex");
const codexModel = "gpt-5.4";
const parentPrompt = "Keep this parent turn active while orchestration tools are tested.";
const delegatedPrompt = "Inspect the delegated API boundary and return the result.";
const decodeDelegateTaskResult = Schema.decodeUnknownEffect(OrchestratorMcpDelegateTaskResult);
const codexSelection = {
  instanceId: codexInstanceId,
  model: codexModel,
} satisfies ModelSelection;

const delegatedTaskStatusTranscriptFile = new URL(
  "../../testkit/fixtures/delegated_task_status/codex_transcript.ndjson",
  import.meta.url,
);

const readDelegatedTaskStatusTranscript = Effect.fn("readDelegatedTaskStatusTranscript")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(NodeURL.fileURLToPath(delegatedTaskStatusTranscriptFile));
    // The recording names the parent, then the child, after the fixture's titles; this test's differ.
    const threadNames = ["MCP replay parent", delegatedPrompt];
    const transcript = yield* decodeProviderReplayNdjson(
      text.replace(
        /"name":"Replay fixture: delegated_task_status"/g,
        () => `"name":${JSON.stringify(threadNames.shift())}`,
      ),
    );
    // The recording ends when the recorder closes the app-server while the parent
    // turn is still open. This test keeps acting as that parent afterwards, and
    // replaying the exit would kill the shared process and fail the parent run.
    return {
      ...transcript,
      entries: transcript.entries.filter((entry) => entry.type !== "runtime_exit"),
    };
  },
  Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

function makeProviderSnapshot(input: {
  readonly instanceId: ProviderInstanceId;
  readonly driver: ProviderDriverKind;
  readonly model: string;
  readonly optionDescriptors?: ReadonlyArray<ProviderOptionDescriptor>;
}): ServerProvider {
  return {
    instanceId: input.instanceId,
    driver: input.driver,
    enabled: true,
    installed: true,
    version: "test",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-06-17T00:00:00.000Z",
    models: [
      {
        slug: input.model,
        name: input.model,
        isCustom: false,
        capabilities:
          input.optionDescriptors === undefined
            ? null
            : { optionDescriptors: input.optionDescriptors },
      },
    ],
    slashCommands: [],
    skills: [],
  };
}

const client = McpSchema.McpServerClient.of({
  clientId: 1,
  protocolVersion: "2025-06-18",
  clientCapabilities: {},
  clientInfo: { name: "orchestrator-mcp-test", version: "1.0.0" },
  initializePayload: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "orchestrator-mcp-test", version: "1.0.0" },
  },
  getClient: Effect.die("unused"),
});

it.live.each([
  {
    label: "refuses DEFINE before child start",
    root: true,
    state: "DEFINE",
    branch: "bc/probe",
    refuse: true,
  },
  { label: "allows a DONE task", root: true, state: "DONE", branch: "bc/probe", refuse: false },
  {
    label: "allows a STOPPED task",
    root: true,
    state: "STOPPED",
    branch: "bc/probe",
    refuse: false,
  },
  {
    label: "allows a root off the task branch",
    root: true,
    state: "DEFINE",
    branch: "main",
    refuse: false,
  },
  {
    label: "allows a thread outside Bridgecode",
    root: false,
    state: "DEFINE",
    branch: "bc/probe",
    refuse: false,
  },
])("G18.C1 $label", ({ root, state, branch, refuse }) =>
  Effect.gen(function* () {
    // checkpointWorkspace creates a fresh Git repository in the OS temp directory.
    const cwd = yield* checkpointWorkspace("delegate-guard", {
      "agentic/tasks/probe/state.json": JSON.stringify({ slug: "probe", state, questions: [] }),
    });
    NodeChildProcess.execFileSync("git", ["branch", "-M", branch], { cwd, windowsHide: true });
    const session = { threadId: parentThreadId, cwd, delegated: false, worktreePath: null };
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        bridgecodeRootFor({ ...session, cwd: null });
      }),
    );
    const rawTranscript = yield* readDelegatedTaskStatusTranscript();
    const transcript = yield* CodexOrchestratorReplayHarness.decodeTranscript(
      materializeReplayTranscriptWorkspace(rawTranscript, cwd),
    );
    const layerOrchestrator = ProviderReplayHarness.layerProviderReplay(
      {
        name: "delegated-task-status/codex",
        transcript,
        commands: [],
        runtimePolicyOverride: { cwd },
      },
      CodexOrchestratorReplayHarness,
    );

    let requests = 0;
    const layerOrchestration = Layer.merge(
      layerOrchestrator,
      Layer.effect(
        ThreadManagementService.ThreadManagementService,
        Effect.gen(function* () {
          const service = yield* ThreadManagementService.ThreadManagementService;
          return ThreadManagementService.ThreadManagementService.of({
            ...service,

            dispatch: (command) => {
              if (command.type === "delegated_task.request") requests++;
              return service.dispatch(command);
            },
          });
        }),
      ).pipe(
        Layer.provide(
          ThreadManagementService.layer.pipe(
            Layer.provide(layerOrchestrator),
            Layer.provide(ServerSettings.layerTest()),
            Layer.provide(
              CommandReceiptStore.layer.pipe(Layer.provide(SqlitePersistence.layerMemory)),
            ),
          ),
        ),
      ),
    );
    const layerProviderRegistry = ProviderRegistryMock.layer([
      makeProviderSnapshot({
        instanceId: codexInstanceId,
        driver: ProviderDriverKind.make("codex"),
        model: codexModel,
      }),
    ]);
    const layerTest = layerOrchestratorToolkit.pipe(
      Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
      Layer.provideMerge(layerOrchestration),
      Layer.provide(
        CodexOrchestratorReplayHarness.makeProviderAdapterRegistryLayer(transcript).pipe(
          Layer.provide(McpProviderSessions.layer),
        ),
      ),
      Layer.provide(layerProviderRegistry),
      Layer.provide(ServerSettings.layerTest()),
      Layer.provide(Layer.mock(ScheduledTaskService.ScheduledTaskService)({})),
      Layer.provide(Layer.mock(PeerForwarding.PeerForwarding)({})),
      Layer.provide(Layer.mock(PeerLinkRequests.PeerLinkRequests)({})),
      Layer.provide(Layer.mock(PeerLinks.PeerLinks)({})),
      Layer.provide(
        Layer.mock(ProjectService.ProjectService)({
          workspaceScanDirectory: Effect.succeed,
          getById: (id) =>
            Effect.succeedSome({
              id,
              title: id,
              workspaceRoot: cwd,
              defaultModelSelection: null,
              scripts: [],
              createdAt: "2026-10-18T00:00:00.000Z",
              updatedAt: "2026-10-18T00:00:00.000Z",
              deletedAt: null,
            }),
        }),
      ),
      Layer.provideMerge(Layer.mock(SecretRequests.SecretRequests)({})),
      Layer.provide(Layer.mock(RemoteDelegation.RemoteDelegation)({})),
      Layer.provide(Layer.mock(ThreadHandoff.ThreadHandoff)({})),
      Layer.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "bridgecode-" }).pipe(
          Layer.provide(NodeServices.layer),
        ),
      ),
      Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );

    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const server = yield* McpServer.McpServer;
      const parentCreate = yield* orchestrator.dispatch({
        type: "thread.create",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:mcp-replay-parent:create"),
        threadId: parentThreadId,
        projectId,
        title: "MCP replay parent",
        modelSelection: codexSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      });
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: CommandId.make("command:mcp-replay-parent:start"),
        threadId: parentThreadId,
        messageId: MessageId.make("message:mcp-replay-parent:start"),
        text: parentPrompt,
        attachments: [],
        modelSelection: codexSelection,
        dispatchMode: { type: "start_immediately" },
      });
      yield* orchestrator
        .streamStoredEventsFrom({
          threadId: parentThreadId,
          afterSequence: parentCreate.sequence,
        })
        .pipe(
          Stream.filter(
            (stored) =>
              stored.event.type === "provider-turn.updated" &&
              stored.event.payload.status === "running",
          ),
          Stream.runHead,
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.die("Parent provider turn did not start."),
              onSome: () => Effect.void,
            }),
          ),
        );

      // The recorded provider startup is a generic Codex session. Register the
      // live parent at the MCP boundary before it invokes the tool.
      if (root) {
        NodeFS.mkdirSync(NodePath.join(cwd, ".bridgecode"), { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(cwd, ".bridgecode/installation.json"),
          JSON.stringify({ version: APP_PACKAGE_VERSION }),
        );
      }
      bridgecodeRootFor(session);
      expect(rootProject(parentThreadId)).toBe(root ? cwd : undefined);
      const invocation: McpInvocationContext.McpInvocationScope = {
        environmentId: EnvironmentId.make("environment:mcp-replay"),
        requestNamespace: "mcp-provider-session-replay-parent",
        thread: {
          threadId: parentThreadId,
          providerSessionId: "mcp-provider-session-replay-parent",
          providerInstanceId: codexInstanceId,
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 1,
      };
      const invoke = (name: string, args: Record<string, unknown>, scope = invocation) =>
        server
          .callTool({ name, arguments: args })
          .pipe(
            Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
            Effect.provideService(McpSchema.McpServerClient, client),
          );

      const delegatedCall = yield* invoke("delegate_task", {
        task: delegatedPrompt,
        target: {
          providerInstanceId: codexInstanceId,
          model: codexModel,
        },
        mode: "async",
        clientRequestId: "delegate-codex-replay-1",
      });

      if (refuse) {
        expect({ isError: delegatedCall.isError === true, requests }).toEqual({
          isError: true,
          requests: 0,
        });
        const message = delegatedCall.content
          .map((item) => (item.type === "text" ? item.text : ""))
          .join(" ");
        for (const term of ["probe", "DEFINE", "bridgecode_dispatch"])
          expect(message).toContain(term);
      } else {
        expect(delegatedCall.isError).not.toBe(true);
        const child = yield* decodeDelegateTaskResult(delegatedCall.structuredContent);
        expect(requests).toBe(1);
        expect(child.childThreadId).not.toBeNull();
        expect(child.childRunId).not.toBeNull();
      }
    }).pipe(Effect.provide(layerTest));
  }),
);
