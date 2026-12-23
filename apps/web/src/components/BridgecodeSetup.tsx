/* oxlint-disable shadcn/no-arbitrary-values -- The approved Bridgecode direction specifies these dimensions as design tokens. */
import { TaskFatePicker, type HeldTask, type Fates } from "./TaskFatePicker";
import { useStartTaskContinuations } from "../hooks/useStartTaskContinuations";
import { BridgecodeMark } from "./BridgecodeMark";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ServerProvider } from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { Cause } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useId, useRef, useState } from "react";
import { T, msg, useGT } from "gt-react";
import { m } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { serverEnvironment } from "../state/server";
import cheap from "../../../desktop/resources/bridgecode/roles/cheapgpt-cheap.json";
import cheap100 from "../../../desktop/resources/bridgecode/roles/cheapgpt-cheap-100.json";
import town from "../../../desktop/resources/bridgecode/roles/cloop-town.json";
import high from "../../../desktop/resources/bridgecode/roles/cloop-high.json";

export type Choice = {
  edition: "fusion" | "claude" | "codex";
  cheap: "off" | "cheap" | "cheap-100";
  council: "off" | "town" | "high";
};
export const defaultChoice: Choice = { edition: "fusion", cheap: "cheap", council: "off" };
export const extensionsOf = (c: Choice) => [
  ...(c.cheap === "off" ? [] : [`cheapgpt:${c.cheap}`]),
  ...(c.council === "off" ? [] : [`cloop:${c.council}`]),
];
const profiles = { cheap, "cheap-100": cheap100, town, high };
function advertises(providers: readonly ServerProvider[], model: string, effort: string): boolean {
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
  providers: readonly ServerProvider[],
  edition: Choice["edition"],
): string | null {
  if (edition === "codex")
    return codexSignedIn(providers)
      ? null
      : m(
          msg("Codex only needs a signed-in Codex instance; there is no signed-in Codex instance."),
        );
  return advertises(providers, "Opus 5.5", "medium")
    ? null
    : m(msg("Opus 5.5 at medium is not advertised by a signed-in Claude instance."));
}
function unavailable(
  providers: readonly ServerProvider[],
  edition: Choice["edition"],
  profile: keyof typeof profiles,
): string | null {
  for (const row of profiles[profile].editions[edition].rows) {
    if (!advertises(providers, row.model, row.effort))
      return m(
        msg("{model} at {effort} is not advertised by a signed-in {provider} instance.", {
          model: row.model,
          effort: row.effort,
          provider: row.model.startsWith("gpt-") ? "codex" : "claude",
        }),
      );
  }
  return null;
}
export function choiceUnavailable(
  providers: readonly ServerProvider[],
  choice: Choice,
): string | null {
  return (
    rootUnavailable(providers, choice.edition) ??
    (choice.cheap === "off" ? null : unavailable(providers, choice.edition, choice.cheap)) ??
    (choice.council === "off" ? null : unavailable(providers, choice.edition, choice.council))
  );
}
export function ChoicePicker({
  value,
  onChange,
  providers,
}: {
  readonly value: Choice;
  readonly onChange: (value: Choice) => void;
  readonly providers: readonly ServerProvider[];
}) {
  const groupId = useId();
  const gt = useGT();
  return (
    <div className="[&_fieldset]:my-3.5 [&_fieldset]:border-0 [&_fieldset]:border-t [&_fieldset]:border-solid [&_fieldset]:border-current [&_fieldset]:py-2.5 [&_label]:mr-3 [&_label]:my-1 [&_label]:inline-flex [&_label]:items-center [&_label]:gap-1 [&_label:has(:disabled)]:opacity-60 [&_small]:block [&_small]:max-w-[200px] [&_small]:text-2xs [&_input]:accent-bridgecode-ink">
      <fieldset>
        <legend>
          <T>Edition</T>
        </legend>
        {(["fusion", "claude", "codex"] as const).map((edition) => {
          const reason = rootUnavailable(providers, edition);
          return (
            <label key={edition}>
              <input
                type="radio"
                name={`${groupId}-edition`}
                checked={value.edition === edition}
                disabled={reason !== null}
                onChange={() => onChange({ ...value, edition })}
              />
              {edition === "fusion" ? (
                <T>Fusion</T>
              ) : edition === "claude" ? (
                gt("Claude only")
              ) : (
                gt("Codex only")
              )}
              {reason !== null && <small>{reason}</small>}
            </label>
          );
        })}
      </fieldset>
      <fieldset>
        <legend>
          <T>cheapGPT</T>
        </legend>
        {(["off", "cheap", "cheap-100"] as const).map((option) => {
          const reason = option === "off" ? null : unavailable(providers, value.edition, option);
          return (
            <label key={option}>
              <input
                type="radio"
                name={`${groupId}-cheap`}
                checked={value.cheap === option}
                disabled={!!reason}
                onChange={() => onChange({ ...value, cheap: option })}
              />
              {option === "off" ? gt("off") : option}
              {reason && <small>{reason}</small>}
            </label>
          );
        })}
      </fieldset>
      <fieldset>
        <legend>
          <T>council (cLoop)</T>
        </legend>
        {(["off", "town", "high"] as const).map((option) => {
          const reason = option === "off" ? null : unavailable(providers, value.edition, option);
          return (
            <label key={option}>
              <input
                type="radio"
                name={`${groupId}-council`}
                checked={value.council === option}
                disabled={!!reason}
                onChange={() => onChange({ ...value, council: option })}
              />
              {option}
              {reason && <small>{reason}</small>}
            </label>
          );
        })}
      </fieldset>
    </div>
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
/** Every notice but "ready" opens the popup; a cancelled folder's notice is never published (the server). */
export const opensBridgecodePopup = (state: string): boolean => state !== "ready";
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
  const files = [
    ...(notice.gitContext === "none"
      ? [gt(".git/ (a local repository: your files as its first commit)"), ".gitignore"]
      : []),
    "CLAUDE.md",
    ".bridgecode/engine/",
    gt("bridgecode/ (specialists)"),
    gt("agentic/ (rubric, spec, architecture)"),
    "README_HUMAN.txt",
  ];
  const providers = useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? [];
  const [phase, setPhase] = useState<
    "countdown" | "cancelling" | "installing" | "choice" | "changing" | "held" | "done" | "failed"
  >(notice.state === "offer" ? "countdown" : "failed");
  const [seconds, setSeconds] = useState(5);
  const [choice, setChoice] = useState<Choice>(defaultChoice);
  // Set only where the preselection falls back: the reason belongs to that event, not to the current choice.
  const [fellBack, setFellBack] = useState(false);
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
    if (result._tag === "Failure") {
      setMessage(gt("Could not change the choice. Open Settings > Engine."));
      setPhase("failed");
    } else if (result.value.state === "ready") {
      try {
        await startContinuations(
          environmentId,
          notice.projectRoot,
          result.value.continuations ?? [],
        );
      } catch {
        setMessage(gt("The change finished, but a new session could not be started."));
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
            edition: "fusion",
            extensions: ["cheapgpt:cheap"],
          },
        }).then((result) => {
          if (result._tag === "Success" && result.value.state === "ready") {
            const edition =
              rootUnavailable(providers, "fusion") && codexSignedIn(providers) ? "codex" : "fusion";
            const fallback = unavailable(providers, edition, "cheap")
              ? unavailable(providers, edition, "cheap-100")
                ? "off"
                : "cheap-100"
              : "cheap";
            setChoice({ ...defaultChoice, edition, cheap: fallback });
            setFellBack(fallback !== "cheap");
            setPhase("choice");
          } else {
            setMessage(
              result._tag === "Success"
                ? result.value.notice
                : gt("Installation failed. Try repairing this folder."),
            );
            setPhase("failed");
          }
        });
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [phase, environmentId, notice.projectRoot, providers, gt]);
  const [pending, setPending] = useState<"repair" | "leave" | null>(null);
  const repair = async () => {
    setPending("repair");
    const result = await runAtomCommand(appAtomRegistry, serverEnvironment.repairBridgecode, {
      environmentId,
      input: { projectRoot: notice.projectRoot },
    });
    if (result._tag === "Success" && result.value.state === "ready") {
      onClose();
      return;
    }
    setPending(null);
    const reason =
      result._tag === "Failure" ? String(Cause.squash(result.cause)) : result.value.notice;
    setMessage(`${gt("Repair could not finish:")} ${reason}`);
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
        setMessage(gt("Could not save your choice. Try again."));
        setPhase("failed");
      }
    });
  };
  const noEdition = rootUnavailable(providers, "fusion") !== null && !codexSignedIn(providers);
  const canApply = choiceUnavailable(providers, choice) === null;
  const folder = notice.projectRoot.split(/[\\/]/).filter(Boolean).at(-1) ?? notice.projectRoot;
  return (
    <div className="fixed inset-0 z-[1000] grid place-items-center bg-black/60 p-5">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="bc-title"
        className="max-h-[90vh] w-full max-w-[620px] overflow-auto rounded-sm [border-width:var(--bridgecode-border)] border-current bg-bridgecode-paper font-bridgecode-sans text-bridgecode-ink dark:bg-bridgecode-ink dark:text-bridgecode-paper motion-reduce:[&_*]:transition-none motion-reduce:[&_*]:animate-none"
      >
        <header className="flex items-center gap-3 bg-bridgecode-ink px-5 py-3.5 font-semibold text-bridgecode-paper dark:bg-bridgecode-paper dark:text-bridgecode-ink">
          <BridgecodeMark width={32} height={32} aria-hidden="true" /> <T>Bridgecode</T>
        </header>
        <div className="p-5 [&_h2]:text-xl [&_h2]:font-semibold [&_p]:my-3 [&_button]:min-h-[44px] [&_button]:rounded-sm [&_button]:[border-width:var(--bridgecode-border)] [&_button]:border-current [&_button]:px-4 [&_button]:py-2.5">
          {(phase === "countdown" || phase === "cancelling" || phase === "installing") && (
            <>
              <h2 id="bc-title">
                {phase === "installing"
                  ? gt("Installing Bridgecode in {folder}", { folder })
                  : gt("In {seconds} s, Bridgecode installs in {folder}", { seconds, folder })}
              </h2>
              {notice.gitContext === "none" && (
                <p>
                  <T>
                    No Git repository here: Bridgecode creates one so each task can keep its best
                    version. It stays on this computer. If this project has a repository elsewhere,
                    open that folder instead.
                  </T>
                </p>
              )}
              {notice.gitContext === "inside" && (
                <p>
                  <T>
                    Branches and commits belong to the parent repository. We recommend opening its
                    root folder.
                  </T>
                </p>
              )}
              <div
                className={`my-3 [border-left-width:var(--bridgecode-preview-rule)] border-current bg-bridgecode-preview px-3 py-2.5 font-bridgecode-mono [font-size:var(--bridgecode-preview-size)] [line-height:var(--bridgecode-preview-leading)] dark:bg-bridgecode-preview-dark ${phase === "cancelling" ? "line-through opacity-45" : ""}`}
              >
                {files.map((file) => (
                  <div key={file}>+ {file}</div>
                ))}
              </div>
              {phase === "countdown" ? (
                <button onClick={cancel}>
                  <T>Cancel: write nothing</T>
                </button>
              ) : (
                <p role="status">
                  {phase === "cancelling"
                    ? gt("Cancelling…")
                    : gt("Installing and checking the engine…")}
                </p>
              )}
            </>
          )}
          {(phase === "choice" || phase === "changing" || phase === "held") && (
            <>
              <h2 id="bc-title">
                <T>Choose your setup</T>
              </h2>
              <div className="my-3 [border-left-width:var(--bridgecode-preview-rule)] border-current bg-bridgecode-preview px-3 py-2.5 font-bridgecode-mono [font-size:var(--bridgecode-preview-size)] [line-height:var(--bridgecode-preview-leading)] dark:bg-bridgecode-preview-dark">
                {files.map((file) => (
                  <div key={file}>+ {file}</div>
                ))}
              </div>
              {noEdition && phase === "choice" && (
                <p role="status">
                  <T>
                    Bridgecode is installed. Connect an agent in Settings → Providers, then choose
                    your setup in Settings → Engine.
                  </T>
                </p>
              )}
              {fellBack && canApply && (
                <p>
                  <T>
                    cheapGPT cheap is unavailable for the signed-in providers; a runnable fallback
                    is selected.
                  </T>
                </p>
              )}
              {phase !== "held" && !noEdition && (
                <ChoicePicker value={choice} onChange={setChoice} providers={providers} />
              )}
              {phase === "held" && (
                <>
                  <p>{message}</p>
                  <TaskFatePicker tasks={tasks} fates={fates} onChange={setFates} />
                </>
              )}
              {phase === "choice" && noEdition ? null : phase === "changing" ? (
                <p role="status">
                  <T>Applying your choice…</T>
                </p>
              ) : (
                <button
                  className="bg-bridgecode-ink text-bridgecode-paper dark:bg-bridgecode-paper dark:text-bridgecode-ink"
                  disabled={
                    !canApply || (phase === "held" && tasks.some((task) => !fates[task.slug]))
                  }
                  onClick={() =>
                    phase === "held"
                      ? void apply(true, closeAfterChange.current)
                      : choice.edition === "fusion" &&
                          choice.cheap === "cheap" &&
                          choice.council === "off"
                        ? setPhase("done")
                        : void apply()
                  }
                >
                  {phase === "held" ? gt("Confirm change") : gt("Continue")}
                </button>
              )}
              {phase === "held" && (
                <button onClick={() => setPhase("choice")}>
                  <T>Cancel</T>
                </button>
              )}
              {phase === "choice" && (
                <button
                  className={
                    noEdition
                      ? "bg-bridgecode-ink text-bridgecode-paper dark:bg-bridgecode-paper dark:text-bridgecode-ink"
                      : "ml-2"
                  }
                  onClick={() =>
                    !canApply ||
                    (choice.edition === "fusion" &&
                      choice.cheap === "cheap" &&
                      choice.council === "off")
                      ? onClose()
                      : void apply(false, true)
                  }
                >
                  {canApply ? gt("Close") : gt("Finish later")}
                </button>
              )}
            </>
          )}
          {phase === "failed" && (
            <>
              <h2 id="bc-title">{gt("Bridgecode could not finish in {folder}", { folder })}</h2>
              <code className="font-bridgecode-mono [overflow-wrap:anywhere]">
                {notice.projectRoot}
              </code>
              <p role="alert">{message}</p>
              <button disabled={pending !== null} onClick={() => void repair()}>
                {pending === "repair" ? <T>Repairing...</T> : <T>Repair</T>}
              </button>
              <button disabled={pending !== null} onClick={cancel}>
                <T>Leave this folder as it is</T>
              </button>
            </>
          )}
          {phase === "done" && (
            <>
              <h2 id="bc-title">
                <T>Bridgecoded.</T>
              </h2>
              <p>
                {choice.edition === "codex"
                  ? gt("AGENTS.md is in place. Your project is ready to cross.")
                  : gt("CLAUDE.md is in place. Your project is ready to cross.")}
              </p>
              <button
                className="bg-bridgecode-ink text-bridgecode-paper dark:bg-bridgecode-paper dark:text-bridgecode-ink"
                onClick={() => {
                  onClose();
                  requestAnimationFrame(() =>
                    document
                      .querySelector<HTMLElement>('[data-composer-rich-text="true"]')
                      ?.focus(),
                  );
                }}
              >
                <T>Accept</T>
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
