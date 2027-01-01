import { type ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { T, useGT, useMessages } from "gt-react";
import { CheckIcon, ChevronLeftIcon, ChevronUpIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import { BridgecodeMark } from "../BridgecodeMark";
import { choiceOptions } from "../BridgecodeSetup";
import type { EngineSetup } from "../engine/useEngineSetup";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";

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
  const { choice, providers, report } = setup;
  const customEdition = choice === "custom";
  const leads =
    customEdition || props.leadDriver === (choice === "codex" ? "codex" : "claudeAgent");
  const unusable = report === null;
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
            : !leads
              ? {
                  text:
                    choice === "codex"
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
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <EngineSummary setup={setup} />
              <ColumnHeader>
                <span className="min-w-0 truncate text-muted-foreground">
                  <T>Edition</T>
                </span>
              </ColumnHeader>
              <div
                role="radiogroup"
                aria-label={gt`Options`}
                className="flex flex-col gap-0.5 px-2 pt-2.5 pb-1.5"
                onKeyDown={moveInColumn}
              >
                {choiceOptions(m, providers).map((option) => (
                  <OptionRow
                    key={option.value}
                    label={option.label}
                    description={option.unavailable ?? undefined}
                    selected={choice === option.value}
                    disabled={setup.busy || option.unavailable !== null}
                    onPick={() => setup.setChoice(option.value)}
                  />
                ))}
              </div>
            </div>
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
          {unusable ? null : (
            <div className="space-y-2 p-3">
              <div>
                <div className="text-muted-foreground text-xs">
                  <T>Lead</T>
                </div>
                <div className={cn("truncate text-sm", !leads && "text-warning-foreground")}>
                  {props.leadModel}
                </div>
              </div>
              {[gt`Reviewer (fast)`, gt`Reviewer (full)`].map((label) => (
                <div key={label}>
                  <div className="text-muted-foreground text-xs">{label}</div>
                  <div className="text-sm">
                    <T>Same as the lead</T>
                  </div>
                </div>
              ))}
            </div>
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
  const status = useEngineStatus(setup);
  const report = setup.report!;
  const healthy = (report.doctor as { readonly ok?: boolean } | null)?.ok === true;
  return (
    <div className="flex flex-col items-start gap-3 px-4 pt-3">
      <div className="flex items-center gap-3">
        <BridgecodeMark aria-hidden="true" className={cn("size-9 shrink-0", markState(setup))} />
        <div className="min-w-0">
          <div className="font-medium text-sm">{status}</div>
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
            checks the result by using it.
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
