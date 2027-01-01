import { type ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, ChevronUpIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { BridgecodeMark } from "../BridgecodeMark";
import { choiceOptions, shownPart, type ChoicePart } from "../BridgecodeSetup";
import {
  engineModels,
  findModel,
  recommendedFor,
  roleRuns,
  ROLES,
  rolesOf,
  type EngineModel,
  type RoleId,
  type RoleModel,
} from "../engine/engineRoles";
import type { EngineSetup } from "../engine/useEngineSetup";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

/** The mark is lit where the engine is installed and dim where it is not. */
const markState = (setup: EngineSetup) =>
  setup.installed ? "text-foreground!" : "text-muted-foreground! opacity-45";

function useEngineStatus(setup: EngineSetup) {
  const gt = useGT();
  if (setup.report === null)
    return setup.loading ? gt`Checking the engine…` : gt`Engine: no project open`;
  return setup.installed ? gt`Engine: installed` : gt`Engine: not installed`;
}

/** In the model menu's footer, at the left of permissions: turns the menu into the engine view. */
export function EngineFooterButton(props: { setup: EngineSetup; onClick: () => void }) {
  const status = useEngineStatus(props.setup);
  return (
    <button
      type="button"
      aria-label={status}
      data-engine-footer-button
      onClick={props.onClick}
      className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-muted-foreground text-xs outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <BridgecodeMark aria-hidden="true" className={cn("size-3.5", markState(props.setup))} />
      <T>Engine</T>
      <ChevronUpIcon aria-hidden="true" className="size-3" />
    </button>
  );
}

type Section = "engine" | ChoicePart;
const ROW =
  "flex w-full shrink-0 cursor-pointer gap-2 rounded-sm px-2 text-left text-sm text-foreground outline-none hover:bg-foreground/[0.09] focus-visible:bg-foreground/[0.09] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed disabled:opacity-64 aria-checked:bg-foreground/[0.06] aria-pressed:bg-foreground/[0.09]";

/** Up and Down move between the rows of one column, like the model list and its levels. */
function moveInColumn(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const rows = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
  );
  const index = rows.findIndex((row) => row === event.currentTarget.ownerDocument.activeElement);
  const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
  if (index < 0) return;
  event.preventDefault();
  next?.focus();
}

function ColumnHeader(props: { children: ReactNode }) {
  return (
    <div className="shrink-0 px-3 pt-2.5">
      <div className="flex h-8.25 items-center gap-1.5 border-b border-border/70 pb-1.5 text-sm">
        {props.children}
      </div>
    </div>
  );
}

function OptionRow(props: {
  label: ReactNode;
  description?: ReactNode;
  selected: boolean;
  disabled?: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={props.selected}
      disabled={props.disabled}
      className={cn(ROW, "items-start py-1.5")}
      onClick={props.onPick}
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">{props.label}</span>
        {props.description ? (
          <span className="mt-0.5 block text-muted-foreground text-xs leading-snug">
            {props.description}
          </span>
        ) : null}
      </span>
      {props.selected ? (
        <CheckIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
      ) : null}
    </button>
  );
}

/**
 * The model menu turned into the engine's: its parts where the providers were, the options of one
 * part where the models were, and who does each role where the reasoning levels were.
 */
export function ComposerEngineView(props: {
  setup: EngineSetup;
  /** The thread's own model, which leads the work. */
  leadModel: string;
  leadDriver: ProviderDriverKind;
  hasProject: boolean;
  onBack: () => void;
}) {
  const { setup } = props;
  const gt = useGT();
  const m = useMessages();
  const [section, setSection] = useState<Section>(setup.installed ? "edition" : "engine");
  const [role, setRole] = useState<RoleId | null>(null);
  const { choice, roles, providers, report } = setup;
  const models = engineModels(providers, choice.edition);

  const effortLabel = ({ model, effort }: RoleModel) =>
    findModel(models, model)?.efforts.find((level) => level.id === effort)?.label ?? effort;
  const describe = (row: RoleModel) =>
    `${(findModel(models, row.model)?.name ?? row.model).replace(/^Claude /, "")} · ${effortLabel(row)}`;
  const partLabel = (part: ChoicePart) =>
    choiceOptions(m, providers, choice, part).find(
      (option) => option.value === shownPart(choice, part),
    )?.label ?? choice[part];

  const sections: ReadonlyArray<readonly [Section, string, string]> = [
    ["engine", gt`Engine`, setup.installed ? gt`Installed` : gt`Not installed`],
    ["edition", gt`Edition`, partLabel("edition")],
    ["cheap", gt`Cheap`, partLabel("cheap")],
    ["council", gt`Council`, partLabel("council")],
  ];
  const openSection = (next: Section) => {
    setSection(next);
    setRole(null);
  };
  const customEdition = choice.edition === "custom";
  const leads =
    customEdition || props.leadDriver === (choice.edition === "codex" ? "codex" : "claudeAgent");
  const unusable = report === null;
  const hasCustom = !customEdition && Object.keys(roles).length > 0;
  // Without extensions or models of the user's, every reviewer is the lead's own model.
  const allAsLead =
    customEdition || (choice.cheap === "off" && choice.council === "off" && !hasCustom);
  const whole = section === "engine" || section === "edition";
  const notice: { text: string; alert: boolean } | null = setup.held
    ? null
    : setup.message
      ? { text: setup.message, alert: setup.failed }
      : setup.reason
        ? { text: setup.reason, alert: true }
        : customEdition && (setup.action === "change" || setup.action === "install")
          ? {
              text: gt`A new conversation will open and send ${{ model: props.leadModel }} a first message: make Bridgecode work in its app. To use another model, choose it first.`,
              alert: false,
            }
          : setup.harness === "unfinished"
            ? {
                text: gt`Not finished: its agent has not confirmed that Bridgecode works. Continue that conversation, or send the first message again.`,
                alert: true,
              }
            : setup.customizing
              ? {
                  text: gt`These are not our recommended models. Bridgecode works with them, but it was tuned for the recommended ones.`,
                  alert: false,
                }
              : !leads
                ? {
                    text:
                      choice.edition === "codex"
                        ? gt`This edition is led by Codex. Choose a Codex model for this thread to use it.`
                        : gt`This edition is led by Claude. Choose a Claude model for this thread to use it.`,
                    alert: true,
                  }
                : null;

  return (
    <div className="flex max-h-(--available-height) w-screen max-w-138 flex-col">
      <div
        data-model-picker-content="true"
        className="flex h-86.5 min-h-0 max-sm:h-auto max-sm:max-h-[70dvh] max-sm:flex-col max-sm:overflow-y-auto"
      >
        <nav
          aria-label={gt`Engine setup`}
          className="flex w-30 shrink-0 flex-col gap-1 border-r border-border/70 bg-muted/30 p-1 max-sm:w-full max-sm:flex-row max-sm:border-r-0 max-sm:border-b"
          onKeyDown={moveInColumn}
        >
          {sections.map(([id, label, value]) => (
            <button
              key={id}
              type="button"
              aria-pressed={section === id}
              disabled={unusable || (customEdition && (id === "cheap" || id === "council"))}
              className={cn(
                ROW,
                "relative flex-col gap-0 rounded-md py-1.5 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1 max-sm:shrink",
              )}
              onClick={() => openSection(id)}
            >
              <span>{label}</span>
              <span className="max-w-full truncate text-muted-foreground text-xs">{value}</span>
              {section === id ? (
                <span
                  aria-hidden="true"
                  className="absolute top-1/2 right-1 h-5 w-0.75 -translate-y-1/2 rounded-full bg-primary max-sm:hidden"
                />
              ) : null}
            </button>
          ))}
        </nav>
        <div className="flex min-w-0 flex-1 flex-col">
          {unusable ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-muted-foreground text-sm">
              <BridgecodeMark aria-hidden="true" className="size-8 opacity-40" />
              {!props.hasProject ? (
                <T>Bridgecode is installed in a project. Open this thread in one to set it up.</T>
              ) : setup.loading ? (
                <T>Checking the engine…</T>
              ) : (
                <>
                  <T>Could not read the engine of this project.</T>
                  <Button size="sm" variant="outline" onClick={setup.refresh}>
                    <T>Retry</T>
                  </Button>
                </>
              )}
            </div>
          ) : role !== null ? (
            <RoleModels
              key={role}
              setup={setup}
              role={role}
              models={models}
              describe={describe}
              onBack={() => setRole(null)}
            />
          ) : section === "engine" ? (
            <EngineSummary setup={setup} />
          ) : (
            <>
              <ColumnHeader>
                <span className="min-w-0 truncate text-muted-foreground">
                  {section === "edition"
                    ? gt`Who leads`
                    : section === "cheap"
                      ? gt`Cheaper models to build`
                      : gt`Second opinion`}
                </span>
              </ColumnHeader>
              <div
                role="radiogroup"
                aria-label={gt`Options`}
                className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 pt-2.5 pb-1.5"
                onKeyDown={moveInColumn}
              >
                {choiceOptions(m, providers, choice, section).map((option) => (
                  <OptionRow
                    key={option.value}
                    label={option.label}
                    // A profile that misses a model still opens: its roles can take another one.
                    description={
                      section === "edition" ? (option.unavailable ?? undefined) : option.description
                    }
                    selected={choice[section] === option.value}
                    disabled={setup.busy || (section === "edition" && option.unavailable !== null)}
                    onPick={() => setup.setPart(section, option.value)}
                  />
                ))}
              </div>
            </>
          )}
          {notice ? (
            <div
              role={notice.alert ? "alert" : "status"}
              className={cn(
                "max-h-28 shrink-0 overflow-y-auto border-t border-border/70 px-3 py-2 text-xs leading-snug wrap-anywhere",
                notice.alert ? "text-warning-foreground" : "text-muted-foreground",
              )}
            >
              {notice.text}
            </div>
          ) : null}
        </div>
        <div className="flex w-48 shrink-0 flex-col border-l border-border/70 bg-muted/40 max-sm:w-full max-sm:border-t max-sm:border-l-0">
          {unusable ? null : role !== null ? (
            <RoleEffort setup={setup} role={role} models={models} />
          ) : (
            <>
              <ColumnHeader>
                <span className="text-muted-foreground">
                  <T>Roles</T>
                </span>
                {hasCustom ? (
                  <button
                    type="button"
                    disabled={setup.busy}
                    className="ms-auto cursor-pointer rounded-sm px-1 text-muted-foreground text-xs outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    onClick={setup.resetRoles}
                  >
                    <T>Use recommended</T>
                  </button>
                ) : null}
              </ColumnHeader>
              <div
                className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 pt-1.5 pb-1.5"
                onKeyDown={moveInColumn}
              >
                {section === "engine" || section === "edition" ? (
                  <div className="px-2 py-1">
                    <div className="text-muted-foreground text-xs">
                      <T>Lead</T>
                    </div>
                    <div className={cn("truncate text-sm", !leads && "text-warning-foreground")}>
                      {props.leadModel}
                    </div>
                  </div>
                ) : null}
                {whole && allAsLead
                  ? [gt`Reviewer (fast)`, gt`Reviewer (full)`].map((label) => (
                      <div key={label} className="px-2 py-1">
                        <div className="text-muted-foreground text-xs">{label}</div>
                        <div className="text-sm">
                          <T>Same as the lead</T>
                        </div>
                      </div>
                    ))
                  : (whole ? ROLES.map(([id]) => id) : rolesOf(section, choice)).map((id) => {
                      const custom = roles[id];
                      const rows = custom ? [custom] : recommendedFor(choice, id);
                      const missing = rows.some((row) => !roleRuns(providers, row));
                      return (
                        <button
                          key={id}
                          type="button"
                          disabled={setup.busy}
                          data-engine-role={id}
                          className={cn(ROW, "items-center py-1")}
                          onClick={() => setRole(id)}
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex gap-1 text-muted-foreground text-xs">
                              <span className="truncate">
                                {m(ROLES.find(([known]) => known === id)![1])}
                              </span>
                              {custom ? (
                                <span className="shrink-0 text-foreground">
                                  <T context="a role whose model the user chose">· yours</T>
                                </span>
                              ) : null}
                            </span>
                            {rows.length === 0 ? (
                              <span className="block truncate">
                                <T>Same as the lead</T>
                              </span>
                            ) : (
                              rows.map((row) => (
                                <span
                                  key={describe(row)}
                                  className={cn(
                                    "block text-balance",
                                    missing && "text-warning-foreground",
                                  )}
                                >
                                  {describe(row)}
                                </span>
                              ))
                            )}
                          </span>
                          <ChevronRightIcon
                            aria-hidden="true"
                            className="-me-1 size-3.5 shrink-0 text-muted-foreground"
                          />
                        </button>
                      );
                    })}
              </div>
            </>
          )}
        </div>
      </div>
      <div className="flex min-h-11 flex-wrap items-center gap-2 border-t border-border/70 bg-muted/40 px-3 py-2">
        <button
          type="button"
          data-engine-back
          className="flex h-7 cursor-pointer items-center gap-1 rounded-md pe-2 ps-1 text-muted-foreground text-xs outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={props.onBack}
        >
          <ChevronLeftIcon aria-hidden="true" className="size-3.5" />
          <T>Models</T>
        </button>
        <div className="ms-auto flex items-center gap-2">
          {setup.pending !== null ? (
            <span role="status" className="flex items-center gap-2 text-muted-foreground text-xs">
              <Spinner className="size-3.5" />
              <T>Working…</T>
            </span>
          ) : (
            <>
              {setup.harness !== null ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={setup.busy}
                  onClick={() => setup.run("change")}
                >
                  <T>Send first message again</T>
                </Button>
              ) : null}
              {setup.action !== null ? (
                <>
                  {setup.action === "change" ||
                  setup.action === "remove" ||
                  (setup.action === "install" && setup.changed) ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={setup.busy}
                      onClick={setup.discard}
                    >
                      {setup.action === "remove" ? <T>Keep it</T> : <T>Discard</T>}
                    </Button>
                  ) : null}
                  <Button
                    size="xs"
                    variant={setup.action === "remove" ? "destructive" : "default"}
                    disabled={setup.busy || setup.reason !== null}
                    onClick={() => setup.run(setup.action!)}
                  >
                    {setup.action === "install" ? (
                      <T>Install</T>
                    ) : setup.action === "remove" ? (
                      <T>Remove</T>
                    ) : setup.action === "update" ? (
                      <T>Update</T>
                    ) : (
                      <T>Apply</T>
                    )}
                  </Button>
                </>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Whether this project has the engine, in one place: its version, its health and the way out. */
function EngineSummary({ setup }: { setup: EngineSetup }) {
  const gt = useGT();
  const report = setup.report!;
  const healthy = (report.doctor as { readonly ok?: boolean } | null)?.ok === true;
  return (
    <div className="flex min-h-0 flex-1 flex-col items-start gap-3 overflow-y-auto p-4">
      <div className="flex items-center gap-3">
        <BridgecodeMark aria-hidden="true" className={cn("size-9 shrink-0", markState(setup))} />
        <div className="min-w-0">
          <div className="font-medium text-sm">
            {setup.installed ? gt`Installed` : gt`Not installed`}
          </div>
          <div className="text-muted-foreground text-xs">
            {setup.installed
              ? setup.outdated
                ? gt`${{ version: report.installedVersion! }}; the app brings ${{ next: report.bundledVersion }}`
                : report.installedVersion
              : gt`The app brings ${{ version: report.bundledVersion }}`}
          </div>
        </div>
      </div>
      <p className="text-muted-foreground text-xs leading-relaxed">
        {!setup.installed ? (
          <T>
            Bridgecode guides the agent in this project: it agrees on the goal with you, builds, and
            checks the result by using it. Choose its setup at the left, then install it.
          </T>
        ) : setup.action === "remove" ? (
          <T>
            Bridgecode's files leave this project. Your code and the agentic folder, with your goals
            and tasks, stay. You can install it again at any time.
          </T>
        ) : healthy ? (
          <T>It is working in this project. Every thread here uses this setup.</T>
        ) : (
          <T>The engine's check found a problem. Repair puts its files back in place.</T>
        )}
      </p>
      {setup.installed && setup.action !== "remove" ? (
        <div className="mt-auto flex gap-2">
          {healthy ? null : (
            <Button
              size="xs"
              variant="outline"
              disabled={setup.busy}
              onClick={() => setup.run("repair")}
            >
              <T>Repair</T>
            </Button>
          )}
          <Button size="xs" variant="ghost" disabled={setup.busy} onClick={setup.askRemove}>
            <T>Remove from this project</T>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The model list for one role: what the setup recommends first, then the user's own models. */
function RoleModels(props: {
  setup: EngineSetup;
  role: RoleId;
  models: readonly EngineModel[];
  describe: (row: RoleModel) => string;
  onBack: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { setup, role, models } = props;
  const recommended = recommendedFor(setup.choice, role);
  const custom = setup.roles[role];
  const selected = custom ? findModel(models, custom.model) : null;
  const pick = (entry: EngineModel) => {
    const wanted = custom?.effort ?? recommended[0]?.effort;
    const effort = entry.efforts.some((level) => level.id === wanted)
      ? wanted!
      : (entry.defaultEffort ?? entry.efforts[0]!.id);
    setup.setRole(role, { model: entry.model, effort });
  };
  return (
    <>
      <ColumnHeader>
        <button
          type="button"
          autoFocus
          aria-label={gt`Back to the setup`}
          className="-ms-1 flex cursor-pointer items-center gap-1 rounded-sm pe-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          onClick={props.onBack}
        >
          <ChevronLeftIcon aria-hidden="true" className="size-3.5" />
          {m(ROLES.find(([id]) => id === role)![1])}
        </button>
      </ColumnHeader>
      <div
        role="radiogroup"
        aria-label={gt`Models`}
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 pt-2.5 pb-1.5"
        onKeyDown={moveInColumn}
      >
        <OptionRow
          label={gt`Recommended`}
          description={
            recommended.length === 0
              ? gt`Same as the lead`
              : recommended.map(props.describe).join(" + ")
          }
          selected={custom === undefined}
          disabled={setup.busy}
          onPick={() => setup.setRole(role, null)}
        />
        {models.map((entry) => (
          <OptionRow
            key={entry.model}
            label={
              <>
                <ProviderInstanceIcon
                  driverKind={entry.driver as ProviderDriverKind}
                  displayName={entry.name}
                  className="size-4"
                  iconClassName="size-4"
                />
                <span className="truncate">{entry.name}</span>
              </>
            }
            selected={selected === entry}
            disabled={setup.busy}
            onPick={() => pick(entry)}
          />
        ))}
        {recommended.length > 1 ? (
          <p className="px-2 pt-1.5 text-muted-foreground text-xs leading-snug">
            <T>
              The council gives this role to two different models. A model of yours takes both
              places.
            </T>
          </p>
        ) : null}
      </div>
    </>
  );
}

/** The levels of the model a role uses, where the thread's own model shows its levels. */
function RoleEffort(props: { setup: EngineSetup; role: RoleId; models: readonly EngineModel[] }) {
  const gt = useGT();
  const { setup, role } = props;
  const custom = setup.roles[role];
  const entry = custom ? findModel(props.models, custom.model) : null;
  return (
    <>
      <ColumnHeader>
        <span className="text-muted-foreground">
          <T>Reasoning</T>
        </span>
        {entry ? (
          <span className="ms-auto min-w-0 truncate text-muted-foreground text-xs">
            {entry.name}
          </span>
        ) : null}
      </ColumnHeader>
      <div
        role="radiogroup"
        aria-label={gt`Reasoning`}
        className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain px-2 pt-2.5 pb-1.5"
        onKeyDown={moveInColumn}
      >
        {custom && entry ? (
          entry.efforts.map((level) => (
            <OptionRow
              key={level.id}
              label={level.label}
              selected={custom.effort === level.id}
              disabled={setup.busy}
              onPick={() => setup.setRole(role, { model: custom.model, effort: level.id })}
            />
          ))
        ) : (
          <p className="px-2 text-muted-foreground text-xs leading-snug">
            <T>The recommended setup brings its own level. Choose a model to set another.</T>
          </p>
        )}
      </div>
    </>
  );
}
