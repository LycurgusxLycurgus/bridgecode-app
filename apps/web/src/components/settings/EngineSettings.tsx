import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useState, type ReactNode } from "react";
import { T, Var, msg, useGT, useMessages } from "gt-react";
import {
  CHOICE_PARTS,
  choiceOptions,
  shownPart,
  type Choice,
  type ChoicePart,
} from "../BridgecodeSetup";
import { ROLES } from "../engine/engineRoles";
import {
  HeldTasksDialog,
  useEngineReport,
  useEngineSetup,
  type EngineReport,
} from "../engine/useEngineSetup";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

type RoleRow = { readonly model?: string; readonly effort?: string; readonly source?: string };
type Doctor = {
  readonly ok?: boolean;
  readonly error?: string;
  readonly checks?: ReadonlyArray<{ readonly ok?: boolean; readonly detail?: string }>;
  readonly warnings?: readonly string[];
};

const PART_TITLES = {
  edition: msg`Edition`,
  cheap: msg`Cheap`,
  council: msg`Council (cLoop)`,
} as const;
const PART_DESCRIPTIONS = {
  cheap: msg`Gives the building to models that cost less.`,
  council: msg`Asks for a second opinion on plans and reviews.`,
} as const;

const editionLabel = (m: ReturnType<typeof useMessages>, edition: string | null) =>
  edition === "custom"
    ? m(msg`Custom`)
    : edition === "claude"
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
  const setup = useEngineSetup(environmentId, projectRoot);
  const { report, loading, refresh, providers, choice, installed, action, reason } = setup;
  const { busy, pending, message, failed, held } = setup;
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
  return (
    <>
      <EngineReportView
        report={report}
        projectRoot={projectRoot}
        repair={
          installed || failed ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setup.run("repair")}>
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
            onChange={(value) => setup.setPart(part, value)}
          />
        ))}
        {setup.harness !== null ? (
          <SettingsRow
            title={gt`Custom`}
            description={
              setup.harness === "finished"
                ? gt`Its agent confirmed that Bridgecode works. What it connected, and what it cannot do there, is in agentic/harness.md.`
                : gt`Not finished: its agent has not confirmed that Bridgecode works. Continue that conversation, or send the first message again.`
            }
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setup.run("change")}
              >
                <T>Send first message again</T>
              </Button>
            }
          />
        ) : null}
        {action !== null || pending !== null || message !== "" ? (
          <SettingsRow
            title={
              pending !== null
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
                  ? choice.edition === "custom"
                    ? gt`Applying opens a new conversation with this project's default model and sends its first message, which asks it to make Bridgecode work in its own app.`
                    : gt`Applying installs it again here with the choices above.`
                  : action === "update"
                    ? gt`The app brings ${{ version: report.bundledVersion }}.`
                    : undefined
            }
            status={
              (message && !held) || reason ? (
                <span role={failed ? "alert" : "status"}>{message || reason}</span>
              ) : undefined
            }
            control={
              action === null ? undefined : (
                <span className="flex items-center justify-end gap-2">
                  {action === "change" ? (
                    <Button size="sm" variant="outline" disabled={busy} onClick={setup.discard}>
                      <T>Discard</T>
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    disabled={busy || reason !== null}
                    onClick={() => setup.run(action)}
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
      <HeldTasksDialog setup={setup} />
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
  readonly onChange: (value: string) => void;
}) {
  const m = useMessages();
  const options = choiceOptions(m, providers, choice, part);
  const shown = shownPart(choice, part);
  const selected = options.find((option) => option.value === shown);
  return (
    <SettingsRow
      title={m(PART_TITLES[part])}
      description={
        part !== "edition" && shown === "off" ? m(PART_DESCRIPTIONS[part]) : selected?.description
      }
      control={
        <Select
          value={shown as string}
          // Custom uses neither Cheap nor the council.
          disabled={disabled || (choice.edition === "custom" && part !== "edition")}
          onValueChange={(value) => {
            if (value !== null) onChange(value);
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={m(PART_TITLES[part])}>
            <SelectValue>{() => selected?.label ?? shown}</SelectValue>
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
  const simpleRoles =
    installed &&
    (report.edition === "custom" ||
      (report.extensions.length === 0 &&
        !Object.values(report.roles).some((value) =>
          ((Array.isArray(value) ? value : [value]) as readonly RoleRow[]).some((row) =>
            row.source?.endsWith("+override"),
          ),
        )));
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
      {simpleRoles ? (
        <SettingsSection title={gt`Models by role`}>
          <SettingsRow title={gt`Lead`} description={gt`The thread's model`} />
          <SettingsRow title={gt`Reviewer (fast)`} description={gt`Same as the lead`} />
          <SettingsRow title={gt`Reviewer (full)`} description={gt`Same as the lead`} />
        </SettingsSection>
      ) : Object.keys(report.roles).length > 0 ? (
        <SettingsSection
          title={gt`Models by role`}
          description={gt`Set by the edition, Cheap and the council. Change one from Engine, in the model menu.`}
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
                      <T>Chosen by you</T>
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
