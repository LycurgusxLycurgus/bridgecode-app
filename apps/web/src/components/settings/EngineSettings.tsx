/* oxlint-disable shadcn/no-arbitrary-values -- The approved Bridgecode direction specifies these dimensions as design tokens. */
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { T, useGT, useMessages } from "gt-react";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useProjects } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import {
  ChoicePicker,
  choiceUnavailable,
  defaultChoice,
  extensionsOf,
  type Choice,
} from "../BridgecodeSetup";
import { TaskFatePicker, type HeldTask, type Fates } from "../TaskFatePicker";
import { useStartTaskContinuations } from "../../hooks/useStartTaskContinuations";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function EngineSettings() {
  const projects = useProjects();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  return (
    <main className="overflow-auto bg-bridgecode-paper p-6 font-bridgecode-sans text-bridgecode-ink dark:bg-bridgecode-ink dark:text-bridgecode-paper">
      <h1 className="text-2xl font-semibold">
        <T>Engine</T>
      </h1>
      <label>
        <input
          type="checkbox"
          checked={settings.installBridgecodeAutomatically}
          onChange={(event) =>
            updateSettings({ installBridgecodeAutomatically: event.target.checked })
          }
        />{" "}
        <T>Install Bridgecode automatically</T>
      </label>
      {projects.map((project) => (
        <EngineProject
          key={`${project.environmentId}:${project.id}`}
          environmentId={project.environmentId}
          projectRoot={project.workspaceRoot}
          title={project.title}
        />
      ))}
    </main>
  );
}
function EngineProject({
  environmentId,
  projectRoot,
  title,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectRoot: string;
  readonly title: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const atom = serverEnvironment.engineReport({ environmentId, input: { projectRoot } });
  const result = useAtomValue(atom);
  const report = AsyncResult.getOrElse(result, () => null);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const [selectedChoice, setChoice] = useState<Choice | null>(null);
  const ids = report?.extensions ?? [];
  const choice: Choice =
    selectedChoice ??
    (report?.installedVersion == null
      ? defaultChoice
      : {
          edition:
            report.edition === "claude" || report.edition === "codex" ? report.edition : "fusion",
          cheap: ids.includes("cheapgpt-cheap-100")
            ? "cheap-100"
            : ids.includes("cheapgpt-cheap")
              ? "cheap"
              : "off",
          council: ids.includes("cloop-high")
            ? "high"
            : ids.includes("cloop-town")
              ? "town"
              : "off",
        });
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState("");
  const [held, setHeld] = useState<{
    action: "repair" | "update" | "change";
    tasks: readonly HeldTask[];
  } | null>(null);
  const [fates, setFates] = useState<Fates>({});
  const startContinuations = useStartTaskContinuations();
  const run = async (
    action: "install" | "repair" | "update" | "change",
    tasks?: readonly HeldTask[],
  ) => {
    const selected = tasks?.map(({ slug }) => ({ slug, fate: fates[slug]! }));
    setPending(action);
    setMessage("");
    const target = {
      environmentId,
      input: { projectRoot, ...(selected ? { fates: selected } : {}) },
    };
    const response =
      action === "install"
        ? await runAtomCommand(appAtomRegistry, serverEnvironment.installBridgecode, {
            environmentId,
            input: { projectRoot, edition: choice.edition, extensions: extensionsOf(choice) },
          })
        : action === "repair"
          ? await runAtomCommand(appAtomRegistry, serverEnvironment.repairBridgecode, target)
          : action === "update"
            ? await runAtomCommand(
                appAtomRegistry,
                serverEnvironment.confirmBridgecodeUpdate,
                target,
              )
            : await runAtomCommand(appAtomRegistry, serverEnvironment.changeBridgecodeChoice, {
                environmentId,
                input: {
                  projectRoot,
                  edition: choice.edition,
                  extensions: extensionsOf(choice),
                  ...(selected ? { fates: selected } : {}),
                },
              });
    if (response._tag === "Failure") setMessage(gt`The operation failed. Try again.`);
    else {
      setMessage(response.value.notice);
      if (response.value.state === "update-held" && action !== "install") {
        setHeld({ action, tasks: response.value.tasks ?? [] });
        setFates({});
      } else {
        setHeld(null);
        try {
          await startContinuations(environmentId, projectRoot, response.value.continuations ?? []);
        } catch {
          setMessage(gt`The change finished, but a new session could not be started.`);
        }
      }
    }
    setPending("");
    appAtomRegistry.refresh(atom);
  };
  return (
    <section className="mt-6 [border-top-width:var(--bridgecode-border)] border-current pt-4 [&_button]:m-1 [&_button]:min-h-[44px] [&_button]:rounded-sm [&_button]:[border-width:var(--bridgecode-border)] [&_button]:border-current [&_button]:px-3 [&_button]:py-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <code className="font-bridgecode-mono [overflow-wrap:anywhere]">{projectRoot}</code>
      {report === null ? (
        result._tag === "Initial" || result.waiting ? (
          <p>
            <T>Loading engine report…</T>
          </p>
        ) : (
          <div>
            <p role="alert">
              <T>Engine report is unavailable. Check the connection or bundled method.</T>
            </p>
            <button onClick={() => appAtomRegistry.refresh(atom)}>
              <T>Retry</T>
            </button>
          </div>
        )
      ) : (
        <>
          <EngineReportView report={report} />
          {!held && <ChoicePicker value={choice} onChange={setChoice} providers={providers} />}
          <div className="flex flex-wrap">
            <button
              disabled={!!pending || !!held || choiceUnavailable(m, providers, choice) !== null}
              onClick={() => void run("install")}
            >
              <T>Install</T>
            </button>
            <button disabled={!!pending} onClick={() => void run("repair")}>
              <T>Repair</T>
            </button>
            <button disabled={!!pending || !!held} onClick={() => void run("update")}>
              <T>Update</T>
            </button>
            <button
              disabled={!!pending || !!held || choiceUnavailable(m, providers, choice) !== null}
              onClick={() => void run("change")}
            >
              <T>Apply choice</T>
            </button>
          </div>
          {held && (
            <div>
              <p>{message}</p>
              <TaskFatePicker tasks={held.tasks} fates={fates} onChange={setFates} />
              <button
                disabled={!!pending || held.tasks.some((task) => !fates[task.slug])}
                onClick={() => void run(held.action, held.tasks)}
              >
                <T>Confirm change</T>
              </button>
              <button onClick={() => setHeld(null)}>
                <T>Cancel</T>
              </button>
            </div>
          )}
          {pending && (
            <p role="status">
              <T>Working…</T>
            </p>
          )}
          {message && !held && <p role="status">{message}</p>}
        </>
      )}
    </section>
  );
}

export function EngineReportView({
  report,
}: {
  readonly report: {
    readonly installedVersion: string | null;
    readonly bundledVersion: string;
    readonly edition: string | null;
    readonly extensions: readonly string[];
    readonly roles: Record<string, unknown>;
    readonly doctor: unknown;
    readonly tasks: string;
  };
}) {
  const gt = useGT();
  return (
    <dl className="my-4 grid grid-cols-[minmax(120px,200px)_minmax(0,1fr)] gap-2 [&_dt]:font-semibold [&_pre]:font-bridgecode-mono [&_pre]:whitespace-pre-wrap [&_pre]:[overflow-wrap:anywhere]">
      <dt>
        <T>Installed version</T>
      </dt>
      <dd>{report.installedVersion ?? gt`Not installed`}</dd>
      <dt>
        <T>Bundled version</T>
      </dt>
      <dd>{report.bundledVersion}</dd>
      <dt>
        <T>Edition</T>
      </dt>
      <dd>
        {report.edition === "exp" || report.edition === "fusion" ? (
          <T>Fusion</T>
        ) : (
          (report.edition ?? "?")
        )}
      </dd>
      <dt>
        <T>Extensions and profiles</T>
      </dt>
      <dd>{report.extensions.join(", ") || gt`None`}</dd>
      <dt>
        <T>Roles and overrides</T>
      </dt>
      <dd>
        <pre>{JSON.stringify(report.roles, null, 2)}</pre>
      </dd>
      <dt>
        <T>Doctor</T>
      </dt>
      <dd>
        <pre>{JSON.stringify(report.doctor, null, 2)}</pre>
      </dd>
      <dt>
        <T>Tasks</T>
      </dt>
      <dd>
        <pre>{report.tasks || gt`None`}</pre>
      </dd>
    </dl>
  );
}
