import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useStartTaskContinuations } from "../../hooks/useStartTaskContinuations";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import {
  CHOICE_PARTS,
  choiceUnavailable,
  defaultChoice,
  extensionsOf,
  withChoice,
  type Choice,
  type ChoicePart,
} from "../BridgecodeSetup";
import { TaskFatePicker, type Fates, type HeldTask } from "../TaskFatePicker";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import {
  customRoles,
  rolesAfterChange,
  sameRoles,
  type RoleId,
  type RoleModel,
  type RoleModels,
} from "./engineRoles";

export type EngineReport = {
  readonly installedVersion: string | null;
  readonly bundledVersion: string;
  readonly edition: string | null;
  readonly extensions: readonly string[];
  readonly roles: Record<string, unknown>;
  readonly doctor: unknown;
  readonly tasks: string;
  /** With Custom: whether its agent finished adapting Bridgecode. */
  readonly harness?: "unfinished" | "finished" | null | undefined;
};
export type EngineAction = "install" | "repair" | "update" | "change" | "remove";

/** The installed setup, as the choices that produce it. */
export function installedChoice({ installedVersion, edition, extensions }: EngineReport): Choice {
  if (installedVersion === null) return defaultChoice;
  if (edition === "custom") return withChoice(defaultChoice, "edition", edition);
  return {
    edition: edition === "claude" || edition === "codex" ? edition : "fusion",
    cheap: extensions.includes("cheapgpt-cheap-100")
      ? "cheap-100"
      : extensions.includes("cheapgpt-cheap")
        ? "cheap"
        : "off",
    council: extensions.includes("cloop-high")
      ? "high"
      : extensions.includes("cloop-town")
        ? "town"
        : "off",
  };
}

const NO_REPORT = Atom.make(AsyncResult.success(null));
const NO_PROVIDERS = Atom.make(null);
const reportAtom = (environmentId: EnvironmentId, projectRoot: string) =>
  serverEnvironment.engineReport({ environmentId, input: { projectRoot } });
/** Asks the engine again what a project runs; every screen that shows it follows. */
export const refreshEngineReport = (environmentId: EnvironmentId, projectRoot: string) =>
  appAtomRegistry.refresh(reportAtom(environmentId, projectRoot));

export function useEngineReport(environmentId: EnvironmentId | null, projectRoot: string | null) {
  const open = environmentId !== null && projectRoot !== null;
  const result = useAtomValue(open ? reportAtom(environmentId, projectRoot) : NO_REPORT);
  return {
    report: AsyncResult.getOrElse(result, () => null) as EngineReport | null,
    loading: open && (result._tag === "Initial" || result.waiting),
    refresh: () => {
      if (open) refreshEngineReport(environmentId, projectRoot);
    },
  };
}

type SetupState = {
  /** The project this state is about: another one starts clean. */
  readonly key: string;
  readonly draft: { readonly choice: Choice; readonly roles: RoleModels } | null;
  readonly removing: boolean;
  /** The report an applied change replaces. The draft stays on screen until the next one comes. */
  readonly applied: EngineReport | null;
  readonly pending: EngineAction | null;
  readonly message: string;
  readonly failed: boolean;
  readonly held: { readonly action: EngineAction; readonly tasks: readonly HeldTask[] } | null;
  readonly fates: Fates;
};
const clean = (key: string): SetupState => ({
  key,
  draft: null,
  removing: false,
  applied: null,
  pending: null,
  message: "",
  failed: false,
  held: null,
  fates: {},
});

/**
 * One project's engine: what it runs, the changes being prepared, and the operations that apply
 * them. Settings > Engine and the model menu's engine view are two faces of it.
 */
export function useEngineSetup(
  environmentId: EnvironmentId | null,
  projectRoot: string | null,
  leadSelection?: ModelSelection,
) {
  const gt = useGT();
  const m = useMessages();
  const { report, loading, refresh } = useEngineReport(environmentId, projectRoot);
  const providers =
    useAtomValue(
      environmentId === null ? NO_PROVIDERS : serverEnvironment.providersValueAtom(environmentId),
    ) ?? [];
  const startContinuations = useStartTaskContinuations();
  const key = `${environmentId}:${projectRoot}`;
  const [stored, setStored] = useState(() => clean(key));
  const state = stored.key === key ? stored : clean(key);
  const update = (patch: Partial<SetupState>) =>
    setStored((previous) => ({ ...(previous.key === key ? previous : clean(key)), ...patch }));

  const current = report === null ? defaultChoice : installedChoice(report);
  const currentRoles =
    report === null || current.edition === "custom" ? {} : customRoles(report.roles);
  const settling = state.applied !== null && state.applied === report;
  const draft = state.applied !== null && !settling ? null : state.draft;
  const choice = draft?.choice ?? current;
  const roles: RoleModels = choice.edition === "custom" ? {} : (draft?.roles ?? currentRoles);
  const installed = report !== null && report.installedVersion !== null;
  const changed =
    !settling &&
    (CHOICE_PARTS.some((part) => choice[part] !== current[part]) ||
      !sameRoles(roles, currentRoles));
  const outdated = installed && report.installedVersion !== report.bundledVersion;
  const busy = state.pending !== null || state.held !== null;
  // One main action at a time: install what is missing, apply what changed, or update what is old.
  const action: EngineAction | null =
    report === null || settling
      ? null
      : !installed
        ? "install"
        : state.removing
          ? "remove"
          : changed
            ? "change"
            : outdated
              ? "update"
              : null;
  // Only a setup about to be written has to run; an update or a removal keeps or ends this one.
  const reason =
    action === "install" || action === "change"
      ? choiceUnavailable(m, providers, choice, roles)
      : null;

  const run = async (next: EngineAction, tasks?: readonly HeldTask[]) => {
    if (environmentId === null || projectRoot === null) return;
    const fates = tasks?.map(({ slug }) => ({ slug, fate: state.fates[slug]! }));
    update({ pending: next, message: "", failed: false });
    const target = { environmentId, input: { projectRoot, ...(fates ? { fates } : {}) } };
    const setup = {
      projectRoot,
      edition: choice.edition,
      extensions: extensionsOf(choice),
      roles: roles as Record<string, RoleModel>,
    };
    const response =
      next === "install"
        ? await runAtomCommand(appAtomRegistry, serverEnvironment.installBridgecode, {
            environmentId,
            input: setup,
          })
        : next === "repair"
          ? await runAtomCommand(appAtomRegistry, serverEnvironment.repairBridgecode, target)
          : next === "update"
            ? await runAtomCommand(
                appAtomRegistry,
                serverEnvironment.confirmBridgecodeUpdate,
                target,
              )
            : next === "remove"
              ? await runAtomCommand(appAtomRegistry, serverEnvironment.uninstallBridgecode, target)
              : await runAtomCommand(appAtomRegistry, serverEnvironment.changeBridgecodeChoice, {
                  environmentId,
                  input: { ...setup, ...(fates ? { fates } : {}) },
                });
    if (response._tag === "Failure") {
      update({
        pending: null,
        failed: true,
        message: gt`The operation failed. Try again.`,
      });
      refresh();
      return;
    }
    const { value } = response;
    if (value.state === "update-held" && next !== "install") {
      update({
        pending: null,
        message: value.notice,
        held: { action: next, tasks: value.tasks ?? [] },
        fates: {},
      });
      return;
    }
    const ready = value.state === "ready";
    update({
      pending: null,
      held: null,
      failed: !ready,
      message: value.notice,
      ...(ready ? { applied: report, removing: false } : {}),
    });
    refresh();
    try {
      const continuations = value.continuations ?? [];
      if (choice.edition === "custom" && leadSelection && (next === "install" || next === "change"))
        await startContinuations(environmentId, projectRoot, continuations, leadSelection);
      else await startContinuations(environmentId, projectRoot, continuations);
    } catch {
      update({ message: gt`The change finished, but a new session could not be started.` });
    }
  };

  const prepare = (next: NonNullable<SetupState["draft"]>) =>
    update({ draft: next, applied: null, removing: false, message: "", failed: false });
  return {
    report,
    loading,
    refresh,
    providers,
    current,
    choice,
    roles,
    installed,
    outdated,
    changed,
    action,
    /** With Custom applied and nothing else being prepared: where its adaptation stands. */
    harness: changed || settling || state.removing ? null : (report?.harness ?? null),
    reason,
    /** Custom has no Claude or Codex lead for these to serve, so choosing it ends them. */
    customEnds:
      changed &&
      choice.edition === "custom" &&
      (current.cheap !== "off" || current.council !== "off" || Object.keys(currentRoles).length > 0)
        ? gt`Cheap, the council and your own models by role are turned off.`
        : null,
    busy,
    /** The user's own models are about to replace recommended ones. */
    customizing: changed && !sameRoles(roles, currentRoles) && Object.keys(roles).length > 0,
    pending: state.pending,
    message: state.message,
    failed: state.failed,
    held: state.held,
    fates: state.fates,
    run: (next: EngineAction) => void run(next),
    setPart: (part: ChoicePart, value: string) => {
      const next = withChoice(choice, part, value);
      prepare({ choice: next, roles: rolesAfterChange(choice, next, roles) });
    },
    /** Null gives the role back to the setup's own model. */
    setRole: (role: RoleId, model: RoleModel | null) => {
      const { [role]: _previous, ...others } = roles;
      prepare({ choice, roles: model === null ? others : { ...others, [role]: model } });
    },
    resetRoles: () => prepare({ choice, roles: {} }),
    askRemove: () => update({ removing: true, draft: null, applied: null, message: "" }),
    discard: () => update({ draft: null, applied: null, removing: false, message: "" }),
    setFates: (fates: Fates) => update({ fates }),
    cancelHeld: () => update({ held: null, message: "" }),
    confirmHeld: () => {
      if (state.held) void run(state.held.action, state.held.tasks);
    },
  };
}
export type EngineSetup = ReturnType<typeof useEngineSetup>;

/** Open tasks run on the setup a change replaces, so the user decides what happens to each. */
export function HeldTasksDialog({ setup }: { readonly setup: EngineSetup }) {
  const { held, fates, message, pending } = setup;
  return (
    <Dialog
      open={held !== null}
      onOpenChange={(open) => {
        if (!open && pending === null) setup.cancelHeld();
      }}
    >
      {held ? (
        <DialogPopup showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              <T>You have open tasks</T>
            </DialogTitle>
            <DialogDescription>{message}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <TaskFatePicker tasks={held.tasks} fates={fates} onChange={setup.setFates} />
          </DialogPanel>
          <DialogFooter variant="bare">
            <Button variant="outline" disabled={pending !== null} onClick={setup.cancelHeld}>
              <T>Cancel</T>
            </Button>
            <Button
              disabled={pending !== null || held.tasks.some((task) => !fates[task.slug])}
              onClick={setup.confirmHeld}
            >
              <T>Confirm change</T>
            </Button>
          </DialogFooter>
        </DialogPopup>
      ) : null}
    </Dialog>
  );
}
