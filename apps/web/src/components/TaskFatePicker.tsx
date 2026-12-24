import { useId } from "react";
import { T, msg, useMessages } from "gt-react";

export type HeldTask = { readonly slug: string; readonly goal: string; readonly state: string };
export type Fate = "now" | "later" | "not-needed";
export type Fates = Record<string, Fate>;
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
    <div>
      <p>
        <T>Choose what to do with each open task before continuing.</T>
      </p>
      {tasks.map((task) => (
        <fieldset key={task.slug} className="my-3 border-t border-current py-2">
          <legend>{task.slug}</legend>
          <p>{task.goal}</p>
          <p>
            <T>Current state:</T> {task.state}
          </p>
          {(
            [
              ["now", msg`Continue now in a new session`],
              ["later", msg`Archive and add to Backlog`],
              ["not-needed", msg`Delete task`],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="mr-3 inline-flex items-center gap-1">
              <input
                type="radio"
                name={`${id}-${task.slug}`}
                checked={fates[task.slug] === value}
                onChange={() => onChange({ ...fates, [task.slug]: value })}
              />
              {m(label)}
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}
