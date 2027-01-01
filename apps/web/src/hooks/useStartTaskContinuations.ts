import { type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { useNavigate } from "@tanstack/react-router";
import { newMessageId, newThreadId } from "../lib/utils";
import {
  NO_PROVIDER_MODEL_SELECTION,
  resolveProjectDefaultProviderModelSelection,
} from "../providerInstances";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readProjects } from "../state/entities";
import { environmentServerConfigsAtom } from "../state/server";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "../types";

export function useStartTaskContinuations() {
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn);
  const navigate = useNavigate();
  return async (
    environmentId: EnvironmentId,
    projectRoot: string,
    continuations: readonly { readonly firstMessage: string; readonly slug: string }[],
    modelSelection?: ModelSelection,
  ) => {
    if (!continuations.length) return;
    const project = readProjects().find(
      (p) => p.environmentId === environmentId && p.workspaceRoot === projectRoot,
    );
    if (!project) throw new Error("Project is unavailable.");
    const config = appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId);
    const settings = config?.settings ?? DEFAULT_SERVER_SETTINGS;
    const providers = config?.providers ?? [];
    const projectSettings = resolveProjectSettings(settings, project.id, project).settings;
    const selection =
      modelSelection ??
      resolveNewThreadModelSelection({
        defaultSelection:
          projectSettings.defaultModelSelection ??
          resolveProjectDefaultProviderModelSelection(providers, settings, project.id),
        fallbackSelection: settings.fallbackModelSelection,
        providers,
        settings,
        projectId: project.id,
        now: Date.now(),
      }).selection ??
      NO_PROVIDER_MODEL_SELECTION;
    let first: ReturnType<typeof newThreadId> | null = null;
    const failed: string[] = [];
    for (const continuation of continuations) {
      const threadId = newThreadId();
      const createdAt = new Date().toISOString();
      const title = continuation.slug;
      const result = await startTurn({
        environmentId,
        input: {
          threadId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text: continuation.firstMessage,
            attachments: [],
          },
          modelSelection: selection,
          titleSeed: title,
          runtimeMode: projectSettings.defaultRuntimeMode,
          interactionMode: DEFAULT_INTERACTION_MODE,
          bootstrap: {
            createThread: {
              projectId: project.id,
              title,
              modelSelection: selection,
              runtimeMode: projectSettings.defaultRuntimeMode,
              interactionMode: DEFAULT_INTERACTION_MODE,
              branch: null,
              worktreePath: null,
              createdAt,
            },
          },
          createdAt,
        },
      });
      if (result._tag === "Failure") failed.push(continuation.slug);
      else first ??= threadId;
    }
    if (first)
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environmentId, first)),
      });
    if (failed.length > 0) throw new Error(`Could not start ${failed.join(", ")}.`);
  };
}
