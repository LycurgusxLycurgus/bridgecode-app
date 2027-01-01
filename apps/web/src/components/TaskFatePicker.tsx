import { useId } from "react";
import { T, msg, useMessages } from "gt-react";
import { Radio, RadioGroup } from "./ui/radio-group";

export type HeldTask = { readonly slug: string; readonly goal: string; readonly state: string };
export type Fate = "now" | "later" | "not-needed";
export type Fates = Record<string, Fate>;
const FATES = [
  ["now", msg`Continue now in a new session`],
  ["later", msg`Keep it for later`],
  ["not-needed", msg`Not needed: delete its unfinished code`],
] as const;
export function TaskFatePicker({
  tasks,
  fates,
  onChange,
}: {
  readonly tasks: readonly HeldTask[];
  readonly fates: Fates;
  readonly onChange: (fates: Fates) => void;
}) {
  const id = useId();
  const m = useMessages();
  return (
    <div className="space-y-4 text-sm">
      <p>
        <T>Choose what to do with each open task before continuing.</T>
      </p>
      {tasks.map((task) => (
        <div key={task.slug} className="space-y-3 rounded-lg border px-3 py-3">
          <div className="space-y-0.5">
            <p id={`${id}-${task.slug}`} className="font-medium wrap-anywhere">
              {task.slug}
            </p>
            <p className="wrap-anywhere">{task.goal}</p>
            <p className="text-xs text-muted-foreground">
              <T>Current state:</T> {task.state}
            </p>
          </div>
          <RadioGroup
            name={`${id}-${task.slug}`}
            aria-labelledby={`${id}-${task.slug}`}
            value={fates[task.slug] ?? null}
            onValueChange={(value) => onChange({ ...fates, [task.slug]: value as Fate })}
          >
            {FATES.map(([value, label]) => (
              <label key={value} className="flex cursor-pointer items-center gap-2">
                <Radio value={value} />
                {m(label)}
              </label>
            ))}
          </RadioGroup>
        </div>
      ))}
    </div>
  );
}
