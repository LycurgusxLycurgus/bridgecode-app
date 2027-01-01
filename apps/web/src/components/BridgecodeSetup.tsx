import { TaskFatePicker, type HeldTask, type Fates } from "./TaskFatePicker";
import { refreshEngineReport } from "./engine/useEngineSetup";
import { useStartTaskContinuations } from "../hooks/useStartTaskContinuations";
import { BridgecodeMark } from "./BridgecodeMark";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { T, Var, msg, useGT, useMessages } from "gt-react";
import { cn } from "../lib/utils";
import type { MessageResolver } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { serverEnvironment } from "../state/server";
import { Button } from "./ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogPopup, DialogTitle } from "./ui/dialog";
import { Radio, RadioGroup } from "./ui/radio-group";
import { Spinner } from "./ui/spinner";
import { WizardFooter, WizardPanel, WizardSteps } from "./ui/wizard";
import cheap from "../../../desktop/resources/bridgecode/roles/cheapgpt-cheap.json";
import cheap100 from "../../../desktop/resources/bridgecode/roles/cheapgpt-cheap-100.json";
import town from "../../../desktop/resources/bridgecode/roles/cloop-town.json";
import high from "../../../desktop/resources/bridgecode/roles/cloop-high.json";

export type Choice = {
  edition: "fusion" | "claude" | "codex" | "custom";
  cheap: "off" | "cheap" | "cheap-100";
  council: "off" | "town" | "high";
};
export const defaultChoice: Choice = { edition: "fusion", cheap: "off", council: "off" };
export const extensionsOf = (c: Choice) => [
  ...(c.cheap === "off" ? [] : [`cheapgpt:${c.cheap}`]),
  ...(c.council === "off" ? [] : [`cloop:${c.council}`]),
];
export const profiles = { cheap, "cheap-100": cheap100, town, high };
export function advertises(
  providers: readonly ServerProvider[],
  model: string,
  effort: string,
): boolean {
  // The provider drivers and effort options as the server reports them (BridgecodeSpine's catalog).
  const driver = model.startsWith("gpt-") ? "codex" : "claudeAgent";
  const normalized = model.toLowerCase().replace(/[^a-z0-9]/g, "");
  return providers.some(
    (p) =>
      p.driver === driver &&
      p.enabled &&
      p.auth.status === "authenticated" &&
      p.models.some(
        (m) =>
          [m.slug, m.name, ...(m.aliases ?? [])].some(
            (name) => name.toLowerCase().replace(/[^a-z0-9]/g, "") === normalized,
          ) &&
          (m.capabilities?.optionDescriptors ?? []).some(
            (option) =>
              option.type === "select" &&
              (option.id === "effort" ||
                option.id === "reasoningEffort" ||
                option.role === "reasoning") &&
              option.options.some((value) => value.id === effort),
          ),
      ),
  );
}
const codexSignedIn = (providers: readonly ServerProvider[]) =>
  providers.some((p) => p.driver === "codex" && p.enabled && p.auth.status === "authenticated");
/** Why the edition's root cannot run: Claude editions need Opus 5.5, Codex only a signed-in Codex instance. */
function rootUnavailable(
  m: MessageResolver,
  providers: readonly ServerProvider[],
  edition: Choice["edition"],
): string | null {
  if (edition === "custom") return null;
  if (edition === "codex")
    return codexSignedIn(providers)
      ? null
      : m(msg`Codex only needs a signed-in Codex instance; there is no signed-in Codex instance.`);
  return advertises(providers, "Opus 5.5", "medium")
    ? null
    : m(msg`Opus 5.5 at medium is not advertised by a signed-in Claude instance.`);
}
const notAdvertised = (
  m: MessageResolver,
  row: { readonly model: string; readonly effort: string },
) =>
  m(
    msg`${{ model: row.model }} at ${{ effort: row.effort }} is not advertised by a signed-in ${{ provider: row.model.startsWith("gpt-") ? "codex" : "claude" }} instance.`,
  );
function unavailable(
  m: MessageResolver,
  providers: readonly ServerProvider[],
  edition: Exclude<Choice["edition"], "custom">,
  profile: keyof typeof profiles,
  replaced: Readonly<Record<string, unknown>> = {},
): string | null {
  for (const row of profiles[profile].editions[edition].rows) {
    if (replaced[row.role] === undefined && !advertises(providers, row.model, row.effort))
      return notAdvertised(m, row);
  }
  return null;
}
export function choiceUnavailable(
  m: MessageResolver,
  providers: readonly ServerProvider[],
  choice: Choice,
  /** The models the user gave to roles: what the setup would give those no longer matters. */
  roles: Readonly<Record<string, { readonly model: string; readonly effort: string }>> = {},
): string | null {
  if (choice.edition === "custom") return null;
  const custom = Object.values(roles).find(
    ({ model, effort }) => !advertises(providers, model, effort),
  );
  return (
    rootUnavailable(m, providers, choice.edition) ??
    (choice.cheap === "off"
      ? null
      : unavailable(m, providers, choice.edition, choice.cheap, roles)) ??
    (choice.council === "off"
      ? null
      : unavailable(m, providers, choice.edition, choice.council, roles)) ??
    (custom === undefined ? null : notAdvertised(m, custom))
  );
}
export const CHOICE_PARTS = ["edition", "cheap", "council"] as const;
export type ChoicePart = (typeof CHOICE_PARTS)[number];
export type ChoiceOption = {
  readonly value: string;
  readonly label: string;
  readonly description: string;
  /** Why the signed-in accounts cannot run it. */
  readonly unavailable: string | null;
};
/** Who does a role under a profile, as its own rows say: "gpt-6.1-terra (medium)". */
const runs = (
  edition: Exclude<Choice["edition"], "custom">,
  profile: keyof typeof profiles,
  role: string,
) =>
  profiles[profile].editions[edition].rows
    .filter((row) => row.role === role)
    .map((row) => `${row.model} (${row.effort})`)
    .join(" + ");
/** What one part of the setup offers, for the popup's steps and Settings > Engine alike. */
export function choiceOptions(
  m: MessageResolver,
  providers: readonly ServerProvider[],
  { edition }: Choice,
  part: ChoicePart,
): readonly ChoiceOption[] {
  if (part === "edition")
    return [
      {
        value: "fusion",
        label: m(msg`Fusion`),
        description: m(msg`Claude leads. Codex models can take some of the roles.`),
        unavailable: rootUnavailable(m, providers, "fusion"),
      },
      {
        value: "claude",
        label: m(msg`Claude only`),
        description: m(msg`Claude leads and Claude models take every role.`),
        unavailable: rootUnavailable(m, providers, "claude"),
      },
      {
        value: "codex",
        label: m(msg`Codex only`),
        description: m(msg`Codex leads and Codex models take every role.`),
        unavailable: rootUnavailable(m, providers, "codex"),
      },
      {
        value: "custom",
        label: m(msg`Custom`),
        description: m(
          msg`Another agent leads, such as OpenCode or Cursor. It adapts Bridgecode to itself first.`,
        ),
        unavailable: null,
      },
    ];
  if (part === "cheap")
    return [
      {
        value: "off",
        label: m(msg`Off`),
        description: m(msg`Building stays with the lead's model.`),
        unavailable: null,
      },
      ...(["cheap", "cheap-100"] as const).map((profile) => ({
        value: profile,
        label: profile,
        description:
          edition === "custom"
            ? ""
            : m(
                msg`Builds with ${{ builder: runs(edition, profile, "builder-dynamic") }}. Plans with ${{ planner: runs(edition, profile, "planner") }}.`,
              ),
        unavailable:
          edition === "custom"
            ? m(msg`Not available with Custom.`)
            : unavailable(m, providers, edition, profile),
      })),
    ];
  return [
    {
      value: "off",
      label: m(msg`Off`),
      description: m(msg`One planner and one reviewer.`),
      unavailable: null,
    },
    ...(["town", "high"] as const).map((profile) => ({
      value: profile,
      label: profile,
      description:
        edition === "custom"
          ? ""
          : m(msg`Plans and reviews with ${{ reviewers: runs(edition, profile, "reviewer") }}.`),
      unavailable:
        edition === "custom"
          ? m(msg`Not available with Custom.`)
          : unavailable(m, providers, edition, profile),
    })),
  ];
}
export const withChoice = (choice: Choice, part: ChoicePart, value: string) =>
  ({ ...choice, [part]: value }) as Choice;
/** What a part shows: Custom does not use Cheap or the council, and keeps them for the other editions. */
export const shownPart = (choice: Choice, part: ChoicePart) =>
  choice.edition === "custom" && part !== "edition" ? "off" : choice[part];
/** One part of the setup as a list to pick from. */
export function ChoiceStep({
  part,
  value,
  onChange,
  providers,
}: {
  readonly part: ChoicePart;
  readonly value: Choice;
  readonly onChange: (value: Choice) => void;
  readonly providers: readonly ServerProvider[];
}) {
  const id = useId();
  const m = useMessages();
  return (
    <RadioGroup
      name={`${id}-${part}`}
      aria-labelledby="bc-title"
      value={value[part]}
      onValueChange={(next) => onChange(withChoice(value, part, String(next)))}
    >
      {choiceOptions(m, providers, value, part).map((option) => (
        <label
          key={option.value}
          className="flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 hover:bg-accent/50 has-data-checked:border-primary has-data-checked:bg-accent/50 has-data-disabled:cursor-default has-data-disabled:hover:bg-transparent"
        >
          <Radio
            className="mt-0.5"
            value={option.value}
            disabled={option.unavailable !== null}
            aria-labelledby={`${id}-${option.value}`}
            aria-describedby={`${id}-${option.value}-about`}
          />
          <span className="min-w-0 space-y-0.5">
            <span id={`${id}-${option.value}`} className="block text-sm font-medium">
              {option.label}
            </span>
            <span
              id={`${id}-${option.value}-about`}
              className="block text-xs text-muted-foreground wrap-anywhere"
            >
              {option.unavailable ?? option.description}
            </span>
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}
const noticeAtom = Atom.make((get) => {
  const environmentId = get(primaryEnvironmentIdAtom);
  if (environmentId === null) return null;
  const notices = AsyncResult.getOrElse(
    get(serverEnvironment.bridgecodeInstallNotice({ environmentId, input: {} })),
    () => null,
  );
  return notices === null ? null : { environmentId, notices };
});
type Notice = {
  projectRoot: string;
  state: string;
  notice: string;
  next?: string | undefined;
  gitContext?: "root" | "inside" | "none" | undefined;
};
/** Every notice opens the popup but "ready" and "declined", a folder the user cancelled or left as it is. */
export const opensBridgecodePopup = (state: string): boolean =>
  state !== "ready" && state !== "declined";
export function BridgecodeSetupHost() {
  const incoming = useAtomValue(noticeAtom);
  const [active, setActive] = useState<{ environmentId: EnvironmentId; notice: Notice } | null>(
    null,
  );
  const seen = useRef(new Set<string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Queue offers arriving on the lifecycle stream while a dialog is open.
  useEffect(() => {
    if (!incoming || active) return;
    for (const notice of Object.values(incoming.notices)) {
      const key = `${incoming.environmentId}:${notice.projectRoot}`;
      if (opensBridgecodePopup(notice.state) && !seen.current.has(key)) {
        seen.current.add(key);
        setActive({ environmentId: incoming.environmentId, notice });
        break;
      }
    }
  }, [incoming, active]);
  return active ? (
    <BridgecodeSetup
      key={`${active.environmentId}:${active.notice.projectRoot}`}
      {...active}
      onClose={() => setActive(null)}
    />
  ) : null;
}
export function BridgecodeSetup({
  environmentId,
  notice,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly notice: Notice;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const files = [
    ...(notice.gitContext === "none"
      ? [gt`.git/ (a local repository: your files as its first commit)`, ".gitignore"]
      : []),
    "CLAUDE.md",
    ".bridgecode/engine/",
    gt`bridgecode/ (specialists)`,
    gt`agentic/ (rubric, spec, architecture)`,
    "README_HUMAN.txt",
  ];
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const [phase, setPhase] = useState<
    "countdown" | "cancelling" | "installing" | "choice" | "changing" | "held" | "done" | "failed"
  >(notice.state === "offer" ? "countdown" : "failed");
  const [seconds, setSeconds] = useState(5);
  const [step, setStep] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const [choice, setChoice] = useState<Choice>(defaultChoice);
  const [message, setMessage] = useState(notice.state === "offer" ? "" : notice.notice);
  const start = useRef(0);
  const running = useRef(false);
  const closeAfterChange = useRef(false);
  const [tasks, setTasks] = useState<readonly HeldTask[]>([]);
  const [fates, setFates] = useState<Fates>({});
  const startContinuations = useStartTaskContinuations();
  const apply = async (confirm = false, closeAfter = false) => {
    closeAfterChange.current = closeAfter;
    setPhase("changing");
    const result = await runAtomCommand(appAtomRegistry, serverEnvironment.changeBridgecodeChoice, {
      environmentId,
      input: {
        projectRoot: notice.projectRoot,
        edition: choice.edition,
        extensions: extensionsOf(choice),
        ...(confirm ? { fates: tasks.map(({ slug }) => ({ slug, fate: fates[slug]! })) } : {}),
      },
    });
    refreshEngineReport(environmentId, notice.projectRoot);
    if (result._tag === "Failure") {
      setMessage(gt`Could not change the choice. Open Settings > Engine.`);
      setPhase("failed");
    } else if (result.value.state === "ready") {
      try {
        await startContinuations(
          environmentId,
          notice.projectRoot,
          result.value.continuations ?? [],
        );
      } catch {
        setMessage(gt`The change finished, but a new session could not be started.`);
        setPhase("failed");
        return;
      }
      if (closeAfterChange.current) onClose();
      else setPhase("done");
    } else {
      setMessage(result.value.notice);
      if (result.value.state === "update-held") {
        setTasks(result.value.tasks ?? []);
        setFates({});
      }
      setPhase(result.value.state === "update-held" ? "held" : "failed");
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the countdown synchronized with the wall clock.
  useEffect(() => {
    if (phase !== "countdown") return;
    if (start.current === 0) start.current = Date.now();
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, 5 - Math.floor((Date.now() - start.current) / 1000));
      setSeconds(remaining);
      if (remaining === 0 && !running.current) {
        running.current = true;
        setPhase("installing");
        void runAtomCommand(appAtomRegistry, serverEnvironment.installBridgecode, {
          environmentId,
          input: {
            projectRoot: notice.projectRoot,
            edition: defaultChoice.edition,
            extensions: extensionsOf(defaultChoice),
          },
        }).then((result) => {
          refreshEngineReport(environmentId, notice.projectRoot);
          if (result._tag === "Success" && result.value.state === "ready") {
            setPhase("choice");
          } else {
            setMessage(
              result._tag === "Success"
                ? result.value.notice
                : gt`Installation failed. Try repairing this folder.`,
            );
            setPhase("failed");
          }
        });
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [phase, environmentId, notice.projectRoot, gt]);
  const [pending, setPending] = useState<"repair" | "leave" | null>(null);
  const repair = async () => {
    setPending("repair");
    const result = await runAtomCommand(appAtomRegistry, serverEnvironment.repairBridgecode, {
      environmentId,
      input: { projectRoot: notice.projectRoot },
    });
    refreshEngineReport(environmentId, notice.projectRoot);
    if (result._tag === "Success" && result.value.state === "ready") {
      onClose();
      return;
    }
    setPending(null);
    const reason =
      result._tag === "Failure" ? String(Cause.squash(result.cause)) : result.value.notice;
    setMessage(`${gt`Repair could not finish:`} ${reason}`);
  };
  const cancel = () => {
    running.current = true;
    if (phase === "failed") setPending("leave");
    else setPhase("cancelling");
    void runAtomCommand(appAtomRegistry, serverEnvironment.declineBridgecode, {
      environmentId,
      input: { projectRoot: notice.projectRoot },
    }).then((result) => {
      if (result._tag === "Success") onClose();
      else {
        setPending(null);
        setMessage(gt`Could not save your choice. Try again.`);
        setPhase("failed");
      }
    });
  };
  const folder = notice.projectRoot.split(/[\\/]/).filter(Boolean).at(-1) ?? notice.projectRoot;
  const part = CHOICE_PARTS[step] ?? "edition";
  const isDefault = CHOICE_PARTS.every((name) => choice[name] === defaultChoice[name]);
  const blocked = choiceUnavailable(m, providers, choice) !== null;
  const partBlocked =
    choiceOptions(m, providers, choice, part).find((option) => option.value === choice[part])
      ?.unavailable != null;
  const instructionFile = choice.edition === "codex" ? "AGENTS.md" : "CLAUDE.md";
  const accept = () => {
    onClose();
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('[data-composer-rich-text="true"]')?.focus(),
    );
  };
  const choosing = phase === "choice" || phase === "changing";
  // One thing per step: what the step says, its content and its buttons.
  const view: { title: string; description?: ReactNode; content?: ReactNode; footer?: ReactNode } =
    phase === "countdown" || phase === "cancelling" || phase === "installing"
      ? {
          title:
            phase === "installing"
              ? gt`Installing Bridgecode in ${{ folder }}`
              : gt`In ${{ seconds }} s, Bridgecode installs in ${{ folder }}`,
          description:
            notice.gitContext === "none" ? (
              <T>
                No Git repository here: Bridgecode creates one so each task can keep its best
                version. It stays on this computer. If this project has a repository elsewhere, open
                that folder instead.
              </T>
            ) : notice.gitContext === "inside" ? (
              <T>
                Branches and commits belong to the parent repository. We recommend opening its root
                folder.
              </T>
            ) : (
              <T>These files are added to the folder.</T>
            ),
          content: (
            <div
              className={cn(
                "space-y-1 font-mono text-xs text-muted-foreground",
                phase === "cancelling" && "line-through opacity-45",
              )}
            >
              {files.map((file) => (
                <div key={file}>+ {file}</div>
              ))}
            </div>
          ),
          footer:
            phase === "countdown" ? (
              <Button variant="outline" onClick={cancel}>
                <T>Cancel: write nothing</T>
              </Button>
            ) : (
              <Working>
                {phase === "cancelling" ? gt`Cancelling…` : gt`Installing and checking the engine…`}
              </Working>
            ),
        }
      : choosing
        ? {
            title:
              part === "edition"
                ? gt`Choose who leads`
                : part === "cheap"
                  ? gt`Use cheaper models to build?`
                  : gt`Add a council?`,
            description:
              part === "edition" ? (
                <T>Bridgecode is installed. The lead talks to you and directs the other roles.</T>
              ) : part === "cheap" ? (
                <T>Cheap gives the building to models that cost less.</T>
              ) : (
                <T>cLoop asks for a second opinion on plans and reviews.</T>
              ),
            content: (
              <>
                <ChoiceStep part={part} value={choice} onChange={setChoice} providers={providers} />
                {choice.edition === "custom" ? (
                  <p className="text-sm text-muted-foreground">
                    <T>
                      Applying opens a new conversation with this project's default model and sends
                      its first message, which asks it to make Bridgecode work in its own app.
                    </T>
                  </p>
                ) : null}
              </>
            ),
            footer:
              phase === "changing" ? (
                <Working>{gt`Applying your choice…`}</Working>
              ) : (
                <>
                  {step > 0 && (
                    <Button variant="outline" onClick={() => setStep(step - 1)}>
                      <T>Back</T>
                    </Button>
                  )}
                  <Button
                    disabled={step === CHOICE_PARTS.length - 1 ? blocked : partBlocked}
                    onClick={() => {
                      if (step < CHOICE_PARTS.length - 1) setStep(step + 1);
                      else if (isDefault) setPhase("done");
                      else void apply();
                    }}
                  >
                    <T>Continue</T>
                  </Button>
                </>
              ),
          }
        : phase === "held"
          ? {
              title: gt`You have open tasks`,
              description: message,
              content: <TaskFatePicker tasks={tasks} fates={fates} onChange={setFates} />,
              footer: (
                <>
                  <Button variant="outline" onClick={() => setPhase("choice")}>
                    <T>Cancel</T>
                  </Button>
                  <Button
                    disabled={blocked || tasks.some((task) => !fates[task.slug])}
                    onClick={() => void apply(true, closeAfterChange.current)}
                  >
                    <T>Confirm change</T>
                  </Button>
                </>
              ),
            }
          : phase === "failed"
            ? {
                title: gt`Bridgecode could not finish in ${{ folder }}`,
                description: (
                  <span className="font-mono text-xs wrap-anywhere">{notice.projectRoot}</span>
                ),
                content: (
                  <p role="alert" className="text-sm wrap-anywhere">
                    {message}
                  </p>
                ),
                footer: (
                  <>
                    <Button variant="outline" disabled={pending !== null} onClick={cancel}>
                      <T>Leave this folder as it is</T>
                    </Button>
                    <Button disabled={pending !== null} onClick={() => void repair()}>
                      {pending === "repair" ? <T>Repairing...</T> : <T>Repair</T>}
                    </Button>
                  </>
                ),
              }
            : {
                title: gt`Bridgecoded.`,
                description: (
                  <T>
                    <Var>{instructionFile}</Var> is in place. Your project is ready to cross.
                  </T>
                ),
                content: (
                  <div className="flex justify-center py-14">
                    <BridgecodeMark className="size-16 text-icon-muted" aria-hidden="true" />
                  </div>
                ),
                footer: (
                  <Button onClick={accept}>
                    <T>Accept</T>
                  </Button>
                ),
              };
  const currentStep = phase === "done" ? 4 : choosing || phase === "held" ? step + 1 : 0;
  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(open, { reason }) => {
        if (!open && reason === "escape-key" && phase === "countdown") cancel();
      }}
    >
      {/* One size for every step, so nothing moves under the pointer. */}
      <DialogPopup
        className="h-135 max-w-xl"
        showCloseButton={false}
        initialFocus={body}
        aria-labelledby="bc-title"
      >
        <div ref={body} tabIndex={-1} className="flex min-h-0 flex-1 flex-col outline-none">
          <DialogHeader className="shrink-0">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <BridgecodeMark className="size-4 text-icon-muted" aria-hidden="true" />
              Bridgecode
            </div>
            <DialogTitle id="bc-title">{view.title}</DialogTitle>
            <DialogDescription render={<div />} className="min-h-15">
              {view.description}
            </DialogDescription>
            <WizardSteps
              steps={[gt`Install`, gt`Edition`, gt`Cheap`, gt`Council`]}
              currentStep={currentStep}
            />
          </DialogHeader>
          <div className="min-h-0 flex-1 *:h-full">
            <WizardPanel>{view.content}</WizardPanel>
          </div>
          <div className="shrink-0">
            <WizardFooter
              leading={
                phase === "choice" ? (
                  <Button
                    variant="ghost"
                    disabled={blocked}
                    onClick={() => (isDefault ? onClose() : void apply(false, true))}
                  >
                    <T>Skip the rest</T>
                  </Button>
                ) : (
                  <span />
                )
              }
            >
              {view.footer}
            </WizardFooter>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
function Working({ children }: { readonly children: ReactNode }) {
  return (
    <p role="status" className="flex h-9 items-center gap-2 text-sm text-muted-foreground">
      <Spinner className="size-4" />
      {children}
    </p>
  );
}
