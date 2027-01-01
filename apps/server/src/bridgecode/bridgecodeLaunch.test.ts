import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  NodeId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpTarget } from "@t3tools/contracts/orchestratorMcp";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ServerProvider } from "@t3tools/contracts/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { buildCodexTurnStartParams } from "../orchestration-v2/Adapters/CodexAdapter.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as RemoteDelegation from "../peer/RemoteDelegation.ts";
import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as OrchestratorMcpService from "../mcp/OrchestratorMcpService.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const decodeTarget = Schema.decodeUnknownEffect(OrchestratorMcpTarget);

const layerOrchestratorService = OrchestratorMcpService.layer.pipe(
  Layer.provide(Layer.mock(ThreadLaunchService.ThreadLaunchService)({})),
  Layer.provide(Layer.mock(GitVcsDriver.GitVcsDriver)({})),
  Layer.provide(
    ServerConfig.layerTest(process.cwd(), { prefix: "bridgecode-" }).pipe(
      Layer.provide(NodeServices.layer),
    ),
  ),
);

describe("Bridgecode launch", () => {
  const parentThreadId = ThreadId.make("thread:mcp-providers-parent");
  const childThreadId = ThreadId.make("thread:mcp-providers-child");
  const parentRunId = RunId.make("run:mcp-providers-parent");
  const parentNodeId = NodeId.make("node:mcp-providers-root");
  const taskId = NodeId.make("node:mcp-providers-task");
  const projectId = ProjectId.make("project:mcp-providers");
  const codexInstanceId = ProviderInstanceId.make("codex");

  const scope: McpInvocationScope = {
    environmentId: EnvironmentId.make("environment:mcp-providers"),
    requestNamespace: "provider-session:mcp-providers",
    thread: {
      threadId: parentThreadId,
      providerSessionId: "provider-session:mcp-providers",
      providerInstanceId: codexInstanceId,
    },
    client: undefined,
    capabilities: new Set(["orchestration"]),
    issuedAt: 1,
  };

  const providerSnapshot = (input: {
    readonly instanceId: ProviderInstanceId;
    readonly driver: ProviderDriverKind;
    readonly model?: string;
    readonly enabled?: boolean;
  }): ServerProvider => ({
    instanceId: input.instanceId,
    driver: input.driver,
    enabled: input.enabled ?? true,
    installed: input.enabled !== false,
    version: input.enabled === false ? null : "test",
    status: input.enabled === false ? "disabled" : "ready",
    auth: { status: input.enabled === false ? "unknown" : "authenticated" },
    ...(input.enabled === false ? { message: "Provider is disabled in Bridgecode settings." } : {}),
    checkedAt: "2026-09-13T00:00:00.000Z",
    models:
      input.model === undefined
        ? []
        : [{ slug: input.model, name: input.model, isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
  });

  const providerRegistryLayer = (providers: ReadonlyArray<ServerProvider>) =>
    Layer.mock(ProviderRegistry.ProviderRegistry)({
      getProviders: Effect.succeed(providers),
      refreshInstance: () => Effect.succeed(providers),
    });

  const adapterRegistryLayer = (instanceIds: ReadonlyArray<ProviderInstanceId>) =>
    Layer.succeed(
      ProviderAdapterRegistry.ProviderAdapterRegistryV2,
      ProviderAdapterRegistry.ProviderAdapterRegistryV2.of({
        list: () => Effect.succeed(instanceIds),
        get: (instanceId) =>
          instanceIds.includes(instanceId)
            ? Effect.succeed({
                instanceId,
              } as unknown as ProviderAdapter.ProviderAdapter["Service"])
            : Effect.fail(
                new ProviderAdapterRegistry.ProviderAdapterRegistryLookupError({ instanceId }),
              ),
      }),
    );

  const parentProjection = (
    subagents: ReadonlyArray<unknown>,
    modelSelection: {
      readonly instanceId: ProviderInstanceId;
      readonly model: string;
      readonly options?: ReadonlyArray<{ readonly id: string; readonly value: unknown }>;
    } = { instanceId: codexInstanceId, model: "gpt-5.4" },
  ): OrchestrationV2ThreadProjection =>
    ({
      thread: {
        id: parentThreadId,
        projectId,
        title: "MCP parent",
        createdBy: "user",
        creationSource: "web",
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
      },
      runs: [
        {
          id: parentRunId,
          ordinal: 1,
          status: "running",
          rootNodeId: parentNodeId,
          providerInstanceId: codexInstanceId,
          modelSelection,
        },
      ],
      contextTransfers: [],
      subagents,
    }) as unknown as OrchestrationV2ThreadProjection;

  const childProjection = {
    thread: { id: childThreadId, title: "Child" },
    runs: [],
    contextTransfers: [],
    messages: [],
    subagents: [],
    providerThreads: [],
    providerTurns: [],
    runtimeRequests: [],
    turnItems: [],
  } as unknown as OrchestrationV2ThreadProjection;

  it.effect(
    "G3.C1 G3.C5 a Bridgecode launch is keyed by its project and call attempt alone, on exactly its row's options",
    () =>
      Effect.gen(function* () {
        // The root runs fast; the call's row names only an effort.
        const rootSelection = {
          instanceId: codexInstanceId,
          model: "gpt-5.4",
          options: [
            { id: "reasoningEffort", value: "high" },
            { id: "fastMode", value: true },
          ],
        } as const;
        const commands: Array<{
          readonly commandId: CommandId;
          readonly modelSelection: ModelSelection;
        }> = [];
        // T3's command receipts: a command id replays the child it first started.
        const receipts = new Map<CommandId, ThreadId>();
        const control = { conflict: false };
        const dependencies = Layer.mergeAll(
          NodeServices.layer,
          NodeCrypto.layer,
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            hasReceipt: (commandId) => Effect.succeed(receipts.has(commandId)),
            assertProviderInstanceEnabled: () => Effect.void,
            getThreadRecords: (threadId) =>
              Effect.succeed(
                threadId === parentThreadId ? parentProjection([], rootSelection) : childProjection,
              ),
            dispatch: (command) =>
              Effect.suspend(() => {
                if (command.type !== "delegated_task.request")
                  return Effect.die("only a delegated task is dispatched");
                commands.push(command);
                if (control.conflict)
                  return Effect.fail(
                    new Orchestrator.OrchestratorCommandIdConflictError({
                      commandId: command.commandId,
                      commandType: command.type,
                      receiptThreadId: ThreadId.make("thread:receipt"),
                      commandThreadId: ThreadId.make("thread:command"),
                    }),
                  );
                const child =
                  receipts.get(command.commandId) ??
                  ThreadId.make(`thread:delegated-task:${receipts.size + 1}`);
                receipts.set(command.commandId, child);
                return Effect.succeed({
                  sequence: 1,
                  storedEvents: [
                    {
                      event: {
                        type: "subagent.updated",
                        payload: {
                          id: taskId,
                          threadId: parentThreadId,
                          origin: "app_owned",
                          childThreadId: child,
                          providerInstanceId: codexInstanceId,
                          model: "gpt-5.4",
                          status: "running",
                          result: null,
                        },
                      },
                    },
                  ],
                } as never);
              }),
          }),
          ServerSettings.layerTest(),
          providerRegistryLayer([
            {
              ...providerSnapshot({
                instanceId: codexInstanceId,
                driver: ProviderDriverKind.make("codex"),
              }),
              models: [
                {
                  slug: "gpt-5.4",
                  name: "gpt-5.4",
                  isCustom: false,
                  capabilities: {
                    optionDescriptors: [
                      {
                        id: "reasoningEffort",
                        label: "Reasoning",
                        type: "select",
                        options: [
                          { id: "medium", label: "Medium" },
                          { id: "high", label: "High" },
                        ],
                      },
                      { id: "fastMode", label: "Fast", type: "boolean" },
                    ],
                  },
                },
              ],
            },
          ]),
          adapterRegistryLayer([codexInstanceId]),
          Layer.mock(ProjectService.ProjectService)({ getById: () => Effect.succeedNone }),
          Layer.mock(SecretRequests.SecretRequests)({}),
          Layer.mock(RemoteDelegation.RemoteDelegation)({}),
          Layer.mock(ScheduledTaskService.ScheduledTaskService)({}),
        );
        yield* Effect.gen(function* () {
          const service = yield* OrchestratorMcpService.OrchestratorMcpService;
          const target = yield* decodeTarget({
            providerInstanceId: codexInstanceId,
            model: "gpt-5.4",
            options: [{ id: "reasoningEffort", value: "medium" }],
          });
          const launch = (callerScope: McpInvocationScope) =>
            service.bridgecodeLaunch(callerScope, {
              launchKey: "demo:4f2a9c1b",
              task: "Read the packet and follow it.",
              title: "Bridgecode builder-dynamic 4f2a9c1b",
              target,
              interactionMode: "default",
              worktreePath: "C:/work/Bridge Código/temporary/demo/wt/4f2a9c1b",
            });
          // The same call from the session that crashed and from the one after a restart.
          const restarted: McpInvocationScope = {
            ...scope,
            requestNamespace: "provider-session:after-restart",
            thread: {
              threadId: parentThreadId,
              providerInstanceId: codexInstanceId,
              providerSessionId: "provider-session:after-restart",
            },
          };
          const first = yield* launch(scope);
          const again = yield* launch(restarted);
          assert.deepStrictEqual(again, first);
          assert.strictEqual(new Set(commands.map((command) => command.commandId)).size, 1);
          assert.strictEqual(receipts.size, 1, "one child");
          // The child runs on the row's effort alone: the root's fast mode is not merged in.
          const selection = commands[0]?.modelSelection;
          assert.deepStrictEqual(selection, {
            instanceId: codexInstanceId,
            model: "gpt-5.4",
            options: [{ id: "reasoningEffort", value: "medium" }],
          });
          if (selection === undefined) return;
          const turn = yield* buildCodexTurnStartParams({
            nativeThreadId: "codex-child",
            codexInput: [{ type: "text", text: "Read the packet and follow it." }],
            runtimePolicy: { runtimeMode: "full-access", interactionMode: "default", cwd: "C:/wt" },
            modelSelection: selection,
          });
          assert.deepStrictEqual(
            [turn.model, turn.effort, turn.serviceTier],
            ["gpt-5.4", "medium", undefined],
          );
          // A key T3 already accepted for another thread is reported, not relaunched.
          control.conflict = true;
          assert.deepStrictEqual(yield* launch(scope), {
            unreconciled: "T3 accepted this launch for thread thread:receipt, not thread:command",
          });
        }).pipe(Effect.provide(layerOrchestratorService.pipe(Layer.provide(dependencies))));
      }),
  );
});
