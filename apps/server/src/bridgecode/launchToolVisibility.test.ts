// Which T3 tools that start work a Bridgecode root and its children reach.
import { expect, it } from "@effect/vitest";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BridgecodeSpine from "./BridgecodeSpine.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as McpHttpServer from "../mcp/McpHttpServer.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpSessionRegistry from "../mcp/McpSessionRegistry.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as McpToolAccessTestkit from "../mcp/McpToolAccess.testkit.ts";

const environmentId = EnvironmentId.make("environment-mcp-test");

it.effect(
  "G3.C9 a Bridgecode root reaches only native delegation among launching tools, directly or through tool_call",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const projectRoot = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "bridgecode-root-",
        });
        yield* fileSystem.makeDirectory(`${projectRoot}/.bridgecode`, { recursive: true });
        yield* fileSystem.writeFileString(
          `${projectRoot}/.bridgecode/installation.json`,
          JSON.stringify({
            app: "t3code",
            version: "4.6.1-app.1",
            digest: "d",
            enabled: true,
            files: {},
          }),
        );
        const scopeFor = (token: string): McpInvocationContext.McpThreadInvocationScope => ({
          environmentId,
          requestNamespace: token,
          thread: {
            threadId: ThreadId.make(`thread-${token}`),
            providerSessionId: token,
            providerInstanceId: ProviderInstanceId.make("copilot"),
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          issuedAt: 1,
        });
        const scopes = new Map([
          ["rootToken", scopeFor("rootToken")],
          ["otherToken", scopeFor("otherToken")],
        ]);
        const root = {
          threadId: "thread-rootToken",
          cwd: projectRoot,
          delegated: false,
          worktreePath: null,
        };
        expect(BridgecodeSpine.bridgecodeRootFor(root)).not.toBeNull();
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => BridgecodeSpine.bridgecodeRootFor({ ...root, delegated: true })),
        );
        const tool = (name: string) =>
          Tool.make(name, {
            description: `${name} probe.`,
            success: Schema.Struct({ ok: Schema.Boolean }),
            failure: OrchestratorMcpFailure,
            failureMode: "return",
          });
        const LaunchToolkit = Toolkit.make(
          tool("delegate_task"),
          tool("t3_thread_send"),
          tool("t3_thread_list"),
        );
        const reads = McpToolAccess.reads(() => Effect.succeed({ ok: true }));
        const serverLayer = McpHttpServer.layerMcpTransport(
          Layer.mergeAll(
            McpHttpServer.toolkitRegistration(
              LaunchToolkit,
              McpToolAccess.toLayer(LaunchToolkit, {
                delegate_task: reads,
                t3_thread_send: reads,
                t3_thread_list: reads,
              }),
            ),
            McpHttpServer.layerToolSearch,
            McpHttpServer.layerBridgecodeVisibility,
          ),
        ).pipe(
          Layer.provide(ServerSettings.layerTest()),
          Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
          Layer.provide(Layer.mock(ProjectService.ProjectService)({})),
          Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-mcp-root-test-" })),
          Layer.provide(
            Layer.mock(McpSessionRegistry.McpSessionRegistry)({
              resolve: (token) => Effect.succeed(scopes.get(token)),
            }),
          ),
        );
        yield* HttpRouter.serve(serverLayer, { disableListenLog: true, disableLogger: true }).pipe(
          Layer.build,
        );
        const httpClient = yield* HttpClient.HttpClient;
        const session = (token: string) =>
          Effect.gen(function* () {
            const headers = {
              accept: "application/json, text/event-stream",
              authorization: `Bearer ${token}`,
              "t3-tool-exposure": "deferred-proxy",
            };
            const initialize = yield* httpClient.post("/mcp", {
              headers,
              body: HttpBody.text(
                `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"1.0.0"}}}`,
                "application/json",
              ),
            });
            const rpc = (method: string, params: object) =>
              httpClient
                .post("/mcp", {
                  headers: {
                    ...headers,
                    "mcp-session-id": initialize.headers["mcp-session-id"]!,
                    "mcp-protocol-version": "2025-06-18",
                  },
                  body: HttpBody.text(
                    JSON.stringify({ jsonrpc: "2.0", id: 2, method, params }),
                    "application/json",
                  ),
                })
                .pipe(
                  Effect.flatMap((response) => response.text),
                  Effect.map(
                    (text) =>
                      text
                        .split("\n")
                        .filter((line) => line.startsWith("data: ") || line.startsWith("{"))
                        .map(
                          (line) =>
                            JSON.parse(line.replace(/^data: /u, "")) as {
                              readonly id?: number;
                              readonly result?: {
                                readonly tools?: ReadonlyArray<{ readonly name: string }>;
                                readonly structuredContent?: unknown;
                              };
                              readonly error?: { readonly message: string };
                            },
                        )
                        .find((message) => message.id === 2) ?? {},
                  ),
                );
            return {
              listed: rpc("tools/list", {}).pipe(
                Effect.map((body) =>
                  (body.result?.tools ?? []).map((listed) => listed.name).sort(),
                ),
              ),
              call: (name: string) => rpc("tools/call", { name, arguments: {} }),
              proxied: (name: string) =>
                rpc("tools/call", { name: "tool_call", arguments: { name, arguments: {} } }),
            };
          });

        const rootSession = yield* session("rootToken");
        const otherSession = yield* session("otherToken");
        expect(yield* rootSession.listed).toEqual(["delegate_task", "tool_call", "tool_search"]);
        expect(yield* otherSession.listed).toEqual(["delegate_task", "tool_call", "tool_search"]);
        expect((yield* rootSession.call("delegate_task")).result?.structuredContent).toEqual({
          ok: true,
        });
        expect((yield* rootSession.proxied("delegate_task")).result?.structuredContent).toEqual({
          ok: true,
        });
        expect(
          (yield* rootSession.call("t3_thread_send")).result?.structuredContent,
        ).toBeUndefined();
        const proxied = yield* rootSession.proxied("t3_thread_send");
        expect(proxied.error?.message).toContain("Cannot invoke 't3_thread_send' here");
        for (const launcher of ["delegate_task", "t3_thread_send"]) {
          expect((yield* otherSession.proxied(launcher)).result?.structuredContent).toEqual({
            ok: true,
          });
        }
        expect((yield* rootSession.proxied("t3_thread_list")).result?.structuredContent).toEqual({
          ok: true,
        });
      }),
    ).pipe(Effect.provide(Layer.mergeAll(NodeHttpServer.layerTest, NodeServices.layer))),
);

it.effect(
  "G3.C3 a Codex or Claude reviewer or planner reaches no T3 tool that starts work, directly or through tool_call",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const projectRoot = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "bridgecode-child-",
        });
        const children = [
          { driver: "codex", role: "reviewer" },
          { driver: "codex", role: "planner" },
          { driver: "claudeAgent", role: "reviewer" },
          { driver: "claudeAgent", role: "planner" },
        ].map((child) => ({ ...child, token: `${child.driver}-${child.role}` }));
        const scopeFor = (
          token: string,
          driver: string,
        ): McpInvocationContext.McpThreadInvocationScope => ({
          environmentId,
          requestNamespace: token,
          thread: {
            threadId: ThreadId.make(`thread-${token}`),
            providerSessionId: token,
            providerInstanceId: ProviderInstanceId.make(driver),
            subagent: true,
          },
          client: undefined,
          capabilities: new Set(["orchestration"]),
          issuedAt: 1,
        });
        const scopes = new Map([
          ...children.map((child) => [child.token, scopeFor(child.token, child.driver)] as const),
          ["otherToken", scopeFor("otherToken", "codex")] as const,
        ]);
        // Each child's call as the engine lays it out: its checkout and its run's dispatch journal.
        for (const child of children) {
          const threadId = `thread-${child.token}`;
          const worktree = `${projectRoot}/temporary/demo/wt/${child.token}`;
          const runDir = `${projectRoot}/temporary/demo/runs/${child.token}`;
          yield* fileSystem.makeDirectory(worktree, { recursive: true });
          yield* fileSystem.makeDirectory(runDir, { recursive: true });
          yield* fileSystem.writeFileString(
            `${runDir}/dispatch.json`,
            JSON.stringify({
              call: child.token,
              role: child.role,
              requestKey: child.token,
              commit: "commit",
              worktree,
              phase: "acknowledged",
              child: threadId,
              requested: { instance: child.driver, model: "model", effort: "medium" },
              sandbox: { interactionMode: "plan", sandbox: { type: "readOnly" } },
            }),
          );
          // the thread's working directory: the call's checkout, or none once the thread is gone
          const policy = (cwd: string | null) =>
            BridgecodeSpine.childRuntimePolicy({
              threadId,
              cwd,
              worktreePath: cwd,
              driver: child.driver,
              runtimeMode: "full-access",
              interactionMode: "default",
            });
          // the policy T3's RuntimePolicy resolves for the child's turn, before the turn starts
          expect(policy(worktree), child.token).not.toBeNull();
          yield* Effect.addFinalizer(() => Effect.sync(() => policy(null)));
        }
        const tool = (name: string) =>
          Tool.make(name, {
            description: `${name} probe.`,
            success: Schema.Struct({ ok: Schema.Boolean }),
            failure: OrchestratorMcpFailure,
            failureMode: "return",
          });
        const LaunchToolkit = Toolkit.make(
          tool("delegate_task"),
          tool("t3_thread_send"),
          tool("t3_thread_list"),
        );
        const reads = McpToolAccess.reads(() => Effect.succeed({ ok: true }));
        const serverLayer = McpHttpServer.layerMcpTransport(
          Layer.mergeAll(
            McpHttpServer.toolkitRegistration(
              LaunchToolkit,
              McpToolAccess.toLayer(LaunchToolkit, {
                delegate_task: reads,
                t3_thread_send: reads,
                t3_thread_list: reads,
              }),
            ),
            McpHttpServer.layerToolSearch,
            McpHttpServer.layerBridgecodeVisibility,
          ),
        ).pipe(
          Layer.provide(ServerSettings.layerTest()),
          Layer.provide(McpToolAccessTestkit.liveThreadsLayer),
          Layer.provide(Layer.mock(ProjectService.ProjectService)({})),
          Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-mcp-child-test-" })),
          Layer.provide(
            Layer.mock(McpSessionRegistry.McpSessionRegistry)({
              resolve: (token) => Effect.succeed(scopes.get(token)),
            }),
          ),
        );
        yield* HttpRouter.serve(serverLayer, { disableListenLog: true, disableLogger: true }).pipe(
          Layer.build,
        );
        const httpClient = yield* HttpClient.HttpClient;
        const session = (token: string) =>
          Effect.gen(function* () {
            const headers = {
              accept: "application/json, text/event-stream",
              authorization: `Bearer ${token}`,
              "t3-tool-exposure": "deferred-proxy",
            };
            const initialize = yield* httpClient.post("/mcp", {
              headers,
              body: HttpBody.text(
                `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"1.0.0"}}}`,
                "application/json",
              ),
            });
            const rpc = (method: string, params: object) =>
              httpClient
                .post("/mcp", {
                  headers: {
                    ...headers,
                    "mcp-session-id": initialize.headers["mcp-session-id"]!,
                    "mcp-protocol-version": "2025-06-18",
                  },
                  body: HttpBody.text(
                    JSON.stringify({ jsonrpc: "2.0", id: 2, method, params }),
                    "application/json",
                  ),
                })
                .pipe(
                  Effect.flatMap((response) => response.text),
                  Effect.map(
                    (text) =>
                      text
                        .split("\n")
                        .filter((line) => line.startsWith("data: ") || line.startsWith("{"))
                        .map(
                          (line) =>
                            JSON.parse(line.replace(/^data: /u, "")) as {
                              readonly id?: number;
                              readonly result?: {
                                readonly tools?: ReadonlyArray<{ readonly name: string }>;
                                readonly structuredContent?: unknown;
                              };
                              readonly error?: { readonly message: string };
                            },
                        )
                        .find((message) => message.id === 2) ?? {},
                  ),
                );
            return {
              listed: rpc("tools/list", {}).pipe(
                Effect.map((body) =>
                  (body.result?.tools ?? []).map((listed) => listed.name).sort(),
                ),
              ),
              call: (name: string) => rpc("tools/call", { name, arguments: {} }),
              proxied: (name: string) =>
                rpc("tools/call", { name: "tool_call", arguments: { name, arguments: {} } }),
            };
          });

        for (const child of children) {
          const childSession = yield* session(child.token);
          expect(yield* childSession.listed, child.token).toEqual(["tool_call", "tool_search"]);
          for (const launcher of ["delegate_task", "t3_thread_send"]) {
            const name = `${child.token} ${launcher}`;
            expect((yield* childSession.call(launcher)).result?.structuredContent, name).toBe(
              undefined,
            );
            const proxied = yield* childSession.proxied(launcher);
            expect(proxied.result?.structuredContent, `${name} via tool_call`).toBe(undefined);
            expect(proxied.error?.message, `${name} via tool_call`).toContain(
              `Cannot invoke '${launcher}' here`,
            );
          }
          // reading stays: the refusal is of work, not of T3
          expect(
            (yield* childSession.proxied("t3_thread_list")).result?.structuredContent,
            child.token,
          ).toEqual({ ok: true });
        }
        // a thread that is no Bridgecode reviewer or planner keeps T3's launchers
        const otherSession = yield* session("otherToken");
        expect(yield* otherSession.listed).toEqual(["delegate_task", "tool_call", "tool_search"]);
        for (const launcher of ["delegate_task", "t3_thread_send"])
          expect((yield* otherSession.proxied(launcher)).result?.structuredContent).toEqual({
            ok: true,
          });
      }),
    ).pipe(Effect.provide(Layer.mergeAll(NodeHttpServer.layerTest, NodeServices.layer))),
);
