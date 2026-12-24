import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { useState, type ReactNode } from "react";
import { T, Var, msg, useGT, useMessages } from "gt-react";
import { useStartTaskContinuations } from "../../hooks/useStartTaskContinuations";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import {
  CHOICE_PARTS,
  choiceOptions,
  choiceUnavailable,
  defaultChoice,
  extensionsOf,
  withChoice,
  type Choice,
  type ChoicePart,
} from "../BridgecodeSetup";
import { ProjectFavicon } from "../ProjectFavicon";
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
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

type EngineReport = {
  readonly installedVersion: string | null;
  readonly bundledVersion: string;
  readonly edition: string | null;
  readonly extensions: readonly string[];
  readonly roles: Record<string, unknown>;
  readonly doctor: unknown;
  readonly tasks: string;
};
type RoleRow = { readonly model?: string; readonly effort?: string; readonly source?: string };
type Doctor = {
  readonly ok?: boolean;
  readonly error?: string;
  readonly checks?: ReadonlyArray<{ readonly ok?: boolean; readonly detail?: string }>;
  readonly warnings?: readonly string[];
};

const ROLES = [
  ["planner", msg`Planner`],
  ["reviewer", msg`Reviewer`],
  ["loop-breaker", msg`Loop-breaker`],
  ["explorer", msg`Explorer`],
  ["builder-dynamic", msg`Builder`],
  ["builder-mechanical", msg`Builder, simple work`],
] as const;
const PART_TITLES = {
  edition: msg`Edition`,
  cheap: msg`cheapGPT`,
  council: msg`Council (cLoop)`,
} as const;
const PART_DESCRIPTIONS = {
  edition: msg`Who leads the work and which models can take the other roles.`,
  cheap: msg`Gives the building to models that cost less.`,
  council: msg`Asks for a second opinion on plans and reviews.`,
} as const;

/** The installed setup, as the choices that produce it. */
function installedChoice({ installedVersion, edition, extensions }: EngineReport): Choice {
  if (installedVersion === null) return defaultChoice;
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
const editionLabel = (m: ReturnType<typeof useMessages>, edition: string | null) =>
  edition === "claude"
    ? m(msg`Claude only`)
    : edition === "codex"
      ? m(msg`Codex only`)
      : edition === "fusion" || edition === "exp"
        ? m(msg`Fusion`)
        : (edition ?? "?");
/** "4.6.7-app.12 · Fusion · cheapgpt-cheap": what a folder runs now, in one line. */
function useInstalledSummary() {
  const m = useMessages();
  return (report: EngineReport) =>
    report.installedVersion === null
      ? m(msg`Not installed`)
      : [report.installedVersion, editionLabel(m, report.edition), ...report.extensions].join(
          " · ",
        );
}

export function EngineSettings() {
  const { scope, groups, search, selectScope } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const gt = useGT();
  return (
    <SettingsPageContainer>
      {scope.members.length > 0 ? (
        scope.members.map((member) => (
          <EngineProject
            key={`${member.environmentId}:${member.id}`}
            environmentId={member.environmentId}
            projectRoot={member.workspaceRoot}
          />
        ))
      ) : scope.kind === "all" || scope.kind === "environment" ? (
        <>
          <SettingsSection title={gt`New projects`}>
            <SettingsRow
              title={gt`Install Bridgecode automatically`}
              description={gt`When you open a folder without it, a 5-second countdown lets you cancel. Off: you install it from here.`}
              settingKeys={["installBridgecodeAutomatically"]}
              control={
                <Switch
                  checked={settings.installBridgecodeAutomatically}
                  onCheckedChange={(checked) =>
                    updateSettings({ installBridgecodeAutomatically: checked })
                  }
                  aria-label={gt`Install Bridgecode automatically`}
                />
              }
            />
          </SettingsSection>
          <SettingsSection title={gt`Projects`}>
            {groups
              .filter((group) => !group.archived)
              .flatMap((group) =>
                group.memberProjects
                  .filter((member) => scope.environmentIds.includes(member.environmentId))
                  .map((member) => (
                    <EngineProjectRow
                      key={`${member.environmentId}:${member.id}`}
                      environmentId={member.environmentId}
                      projectRoot={member.workspaceRoot}
                      title={
                        <span className="flex min-w-0 items-center gap-2">
                          <ProjectFavicon project={group} className="size-3.5 shrink-0" />
                          <span className="truncate">{group.displayName}</span>
                        </span>
                      }
                      name={group.displayName}
                      onOpen={() =>
                        selectScope({
                          project: group.projectKey,
                          ...(search.machine ? { machine: search.machine } : {}),
                        })
                      }
                    />
                  )),
              )}
          </SettingsSection>
        </>
      ) : null}
    </SettingsPageContainer>
  );
}

function useEngineReport(environmentId: EnvironmentId, projectRoot: string) {
  const atom = serverEnvironment.engineReport({ environmentId, input: { projectRoot } });
  const result = useAtomValue(atom);
  return {
    report: AsyncResult.getOrElse(result, () => null) as EngineReport | null,
    loading: result._tag === "Initial" || result.waiting,
    refresh: () => appAtomRegistry.refresh(atom),
  };
}

/** One project in the list: what it runs, and the way to its own page. */
function EngineProjectRow({
  environmentId,
  projectRoot,
  title,
  name,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectRoot: string;
  readonly title: ReactNode;
  readonly name: string;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const summary = useInstalledSummary();
  const { report, loading } = useEngineReport(environmentId, projectRoot);
  return (
    <SettingsRow
      title={title}
      description={
        report !== null
          ? summary(report)
          : loading
            ? gt`Checking…`
            : gt`Could not read this project's engine.`
      }
      control={
        <Button size="sm" variant="outline" aria-label={gt`Open ${{ name }}`} onClick={onOpen}>
          <T>Open</T>
        </Button>
      }
    />
  );
}

function EngineProject({
  environmentId,
  projectRoot,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectRoot: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { report, loading, refresh } = useEngineReport(environmentId, projectRoot);
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const [selectedChoice, setChoice] = useState<Choice | null>(null);
  const current = report === null ? defaultChoice : installedChoice(report);
  const choice = selectedChoice ?? current;
  const [pending, setPending] = useState("");
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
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
    if (response._tag === "Failure") {
      setFailed(true);
      setMessage(gt`The operation failed. Try again.`);
    } else {
      setFailed(!["ready", "update-held"].includes(response.value.state));
      setMessage(response.value.notice);
      if (response.value.state === "update-held" && action !== "install") {
        setHeld({ action, tasks: response.value.tasks ?? [] });
        setFates({});
      } else {
        setHeld(null);
        if (response.value.state === "ready") setChoice(null);
        try {
          await startContinuations(environmentId, projectRoot, response.value.continuations ?? []);
        } catch {
          setMessage(gt`The change finished, but a new session could not be started.`);
        }
      }
    }
    setPending("");
    refresh();
  };
  if (report === null)
    return (
      <SettingsSection title={gt`Engine in this project`}>
        <SettingsRow
          title={loading ? gt`Checking the engine…` : gt`Could not read this project's engine`}
          description={projectRoot}
          status={
            loading ? undefined : (
              <span role="alert">
                <T>Engine report is unavailable. Check the connection or bundled method.</T>
              </span>
            )
          }
          control={
            loading ? undefined : (
              <Button size="sm" variant="outline" onClick={refresh}>
                <T>Retry</T>
              </Button>
            )
          }
        />
      </SettingsSection>
    );
  const installed = report.installedVersion !== null;
  const outdated = installed && report.installedVersion !== report.bundledVersion;
  const changed = CHOICE_PARTS.some((part) => choice[part] !== current[part]);
  const reason = choiceUnavailable(m, providers, choice);
  const busy = pending !== "" || held !== null;
  // One main action at a time: install what is missing, apply what was changed, or update what is old.
  const action = !installed ? "install" : changed ? "change" : outdated ? "update" : null;
  return (
    <>
      <EngineReportView
        report={report}
        projectRoot={projectRoot}
        repair={
          installed || failed ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run("repair")}>
              <T>Repair</T>
            </Button>
          ) : undefined
        }
      >
        {CHOICE_PARTS.map((part) => (
          <ChoiceRow
            key={part}
            part={part}
            choice={choice}
            providers={providers}
            disabled={busy}
            onChange={setChoice}
          />
        ))}
        {action !== null || pending !== "" || message !== "" ? (
          <SettingsRow
            title={
              pending !== ""
                ? gt`Working…`
                : action === "install"
                  ? gt`Ready to install`
                  : action === "change"
                    ? gt`You changed the setup`
                    : action === "update"
                      ? gt`Update available`
                      : failed
                        ? gt`Could not finish`
                        : gt`Done`
            }
            description={
              action === "install"
                ? gt`Adds Bridgecode to this project with the choices above.`
                : action === "change"
                  ? gt`Applying installs it again here with the choices above.`
                  : action === "update"
                    ? gt`The app brings ${{ version: report.bundledVersion }}.`
                    : undefined
            }
            status={
              (message && !held) || (action !== null && action !== "update" && reason) ? (
                <span role={failed ? "alert" : "status"}>{message || reason}</span>
              ) : undefined
            }
            control={
              action === null ? undefined : (
                <span className="flex items-center justify-end gap-2">
                  {action === "change" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setChoice(null)}
                    >
                      <T>Discard</T>
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    disabled={busy || (action !== "update" && reason !== null)}
                    onClick={() => void run(action)}
                  >
                    {action === "install" ? (
                      <T>Install</T>
                    ) : action === "change" ? (
                      <T>Apply</T>
                    ) : (
                      <T>Update</T>
                    )}
                  </Button>
                </span>
              )
            }
          />
        ) : null}
      </EngineReportView>
      <Dialog
        open={held !== null}
        onOpenChange={(open) => {
          if (!open && pending === "") setHeld(null);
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
              <TaskFatePicker tasks={held.tasks} fates={fates} onChange={setFates} />
            </DialogPanel>
            <DialogFooter variant="bare">
              <Button variant="outline" disabled={pending !== ""} onClick={() => setHeld(null)}>
                <T>Cancel</T>
              </Button>
              <Button
                disabled={pending !== "" || held.tasks.some((task) => !fates[task.slug])}
                onClick={() => void run(held.action, held.tasks)}
              >
                <T>Confirm change</T>
              </Button>
            </DialogFooter>
          </DialogPopup>
        ) : null}
      </Dialog>
    </>
  );
}

function ChoiceRow({
  part,
  choice,
  providers,
  disabled,
  onChange,
}: {
  readonly part: ChoicePart;
  readonly choice: Choice;
  readonly providers: Parameters<typeof choiceOptions>[1];
  readonly disabled: boolean;
  readonly onChange: (choice: Choice) => void;
}) {
  const m = useMessages();
  const options = choiceOptions(m, providers, choice, part);
  const selected = options.find((option) => option.value === choice[part]);
  return (
    <SettingsRow
      title={m(PART_TITLES[part])}
      description={
        part !== "edition" && choice[part] !== "off"
          ? selected?.description
          : m(PART_DESCRIPTIONS[part])
      }
      control={
        <Select
          value={choice[part] as string}
          disabled={disabled}
          onValueChange={(value) => {
            if (value !== null) onChange(withChoice(choice, part, value));
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={m(PART_TITLES[part])}>
            <SelectValue>{() => selected?.label ?? choice[part]}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {options.map((option) => (
              <SelectItem
                key={option.value}
                hideIndicator
                value={option.value}
                disabled={option.unavailable !== null}
              >
                <span className="block max-w-72 whitespace-normal">
                  {option.label}
                  <span className="block text-xs text-muted-foreground">
                    {option.unavailable ?? option.description}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}

/** Everything the engine and its doctor report about a project; `children` are the rows that change it. */
export function EngineReportView({
  report,
  projectRoot,
  repair,
  children,
}: {
  readonly report: EngineReport;
  readonly projectRoot?: string;
  readonly repair?: ReactNode;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const summary = useInstalledSummary();
  const [details, setDetails] = useState(false);
  const installed = report.installedVersion !== null;
  const doctor = (report.doctor ?? {}) as Doctor;
  const problems =
    doctor.ok === true
      ? []
      : [
          ...(doctor.checks ?? [])
            .filter((check) => check.ok !== true)
            .map((check) => check.detail),
          doctor.error,
        ].filter((problem): problem is string => Boolean(problem));
  const notes = [
    ...(doctor.checks ?? []).filter((check) => check.ok === true).map((check) => check.detail),
    ...(doctor.warnings ?? []),
  ].filter((note): note is string => Boolean(note));
  return (
    <>
      <SettingsSection title={gt`Setup`} description={projectRoot}>
        <SettingsRow
          title={gt`Installed now`}
          description={summary(report)}
          status={
            !installed ? undefined : report.installedVersion === report.bundledVersion ? (
              <T>
                Same version as the app: <Var>{report.bundledVersion}</Var>
              </T>
            ) : (
              <T>
                The app brings <Var>{report.bundledVersion}</Var>
              </T>
            )
          }
        />
        {children}
      </SettingsSection>
      <SettingsSection title={gt`Status`}>
        <SettingsRow
          title={
            doctor.ok === true ? gt`Everything is in place` : gt`The engine's check found a problem`
          }
          description={
            problems.length > 0 ? (
              problems.map((problem) => (
                <span key={problem} className="block wrap-anywhere">
                  {problem}
                </span>
              ))
            ) : (
              <T>Bridgecode's files match what was installed.</T>
            )
          }
          control={
            <span className="flex items-center justify-end gap-2">
              {notes.length > 0 ? (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={details}
                  onClick={() => setDetails(!details)}
                >
                  {details ? <T>Hide details</T> : <T>Details</T>}
                </Button>
              ) : null}
              {repair}
            </span>
          }
        >
          {details ? (
            <ul className="space-y-1.5 pt-2 text-xs text-muted-foreground wrap-anywhere">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}
        </SettingsRow>
        {installed ? (
          <SettingsRow
            title={gt`Current task`}
            description={<span className="wrap-anywhere">{report.tasks.trim() || gt`None`}</span>}
          />
        ) : null}
      </SettingsSection>
      {Object.keys(report.roles).length > 0 ? (
        <SettingsSection
          title={gt`Models by role`}
          description={gt`Set by the edition, cheapGPT and the council.`}
        >
          {Object.entries(report.roles).map(([role, value]) => {
            const rows = (Array.isArray(value) ? value : [value]) as readonly RoleRow[];
            const models = [
              ...new Set(
                rows.map((row) =>
                  [
                    row.model === "root" ? gt`Same as the lead` : row.model,
                    row.effort === "root" ? null : row.effort,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                ),
              ),
            ];
            const known = ROLES.find(([id]) => id === role);
            const overridden = rows.find((row) => row.source?.endsWith("+override"))?.source;
            return (
              <SettingsRow
                key={role}
                title={known ? m(known[1]) : role}
                description={
                  overridden ? (
                    <span data-source={overridden}>
                      <T>Changed by this project's roles.override.json</T>
                    </span>
                  ) : undefined
                }
                control={
                  <span className="text-sm text-muted-foreground sm:text-end">
                    {models.map((model) => (
                      <span key={model} className="block">
                        {model}
                      </span>
                    ))}
                  </span>
                }
              />
            );
          })}
        </SettingsSection>
      ) : null}
    </>
  );
}
