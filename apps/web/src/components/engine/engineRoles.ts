import type { ServerProvider } from "@t3tools/contracts/server";
import { msg } from "gt-react";

import { advertises, profiles, type Choice } from "../BridgecodeSetup";

export const ROLES = [
  ["planner", msg`Planner`],
  ["reviewer", msg`Reviewer`],
  ["loop-breaker", msg`Loop-breaker`],
  ["explorer", msg`Explorer`],
  ["builder-dynamic", msg`Builder`],
  ["builder-mechanical", msg`Builder, simple work`],
] as const;
export type RoleId = (typeof ROLES)[number][0];
export type RoleModel = { readonly model: string; readonly effort: string };
/** The roles whose model the user chose; every other role keeps the setup's own. */
export type RoleModels = Readonly<Partial<Record<RoleId, RoleModel>>>;

/** "Opus 5.5", "Claude Opus 5.5" and "claude-opus-5-5" are one model. */
const plainModel = (name: string) =>
  name
    .toLowerCase()
    .replace(/^claude/, "")
    .replace(/[^a-z0-9]/g, "");
const sameModel = (a: string, b: string) => plainModel(a) === plainModel(b);

/** What the setup itself gives a role, one entry per seat. Empty: the lead's own model. */
export function recommendedFor(choice: Choice, role: RoleId): readonly RoleModel[] {
  if (choice.edition === "custom") return [];
  for (const profile of [choice.council, choice.cheap]) {
    if (profile === "off") continue;
    const rows = profiles[profile].editions[choice.edition].rows.filter((row) => row.role === role);
    if (rows.length > 0) return rows.map(({ model, effort }) => ({ model, effort }));
  }
  return [];
}

export function rolesOf(part: "cheap" | "council", choice: Choice): readonly RoleId[] {
  const ids = ROLES.map(([id]) => id);
  if (part === "council") return ids.filter((id) => !id.startsWith("builder"));
  return ids.filter(
    (id) => id.startsWith("builder") || (choice.council === "off" && id !== "explorer"),
  );
}

export type EngineModel = {
  readonly model: string;
  readonly name: string;
  readonly driver: ServerProvider["driver"];
  readonly efforts: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly defaultEffort: string | null;
};

/**
 * The signed-in models an edition can give to a role. The engine runs roles on Claude and Codex,
 * and always at an effort, so a model that offers none is left out.
 */
export function engineModels(
  providers: readonly ServerProvider[],
  edition: Choice["edition"],
): readonly EngineModel[] {
  const models = new Map<string, EngineModel>();
  for (const provider of providers) {
    const codex = provider.driver === "codex";
    if (
      (!codex && provider.driver !== "claudeAgent") ||
      (codex ? edition === "claude" : edition === "codex") ||
      !provider.enabled ||
      provider.auth.status !== "authenticated"
    )
      continue;
    for (const model of provider.models) {
      if (model.slug.startsWith("gpt-") !== codex || models.has(model.slug)) continue;
      const effort = (model.capabilities?.optionDescriptors ?? []).find(
        (option) =>
          option.type === "select" &&
          (option.id === "effort" ||
            option.id === "reasoningEffort" ||
            option.role === "reasoning"),
      );
      if (effort?.type !== "select") continue;
      // Ultrathink is a word added to the user's prompt, not a level a role can run at.
      const efforts = effort.options.filter(({ id }) => !effort.promptInjectedValues?.includes(id));
      if (efforts.length === 0) continue;
      models.set(model.slug, {
        model: model.slug,
        name: model.name,
        driver: provider.driver,
        efforts: efforts.map(({ id, label }) => ({ id, label })),
        defaultEffort: efforts.find((option) => option.isDefault)?.id ?? null,
      });
    }
  }
  return [...models.values()];
}

export const findModel = (models: readonly EngineModel[], model: string) =>
  models.find((entry) => sameModel(entry.model, model) || sameModel(entry.name, model)) ?? null;

export const roleRuns = (providers: readonly ServerProvider[], { model, effort }: RoleModel) =>
  advertises(providers, model, effort);

/** The roles the user changed, as the engine reports them: its rows name what overrode them. */
export function customRoles(reported: Readonly<Record<string, unknown>>): RoleModels {
  const roles: Partial<Record<RoleId, RoleModel>> = {};
  for (const [id] of ROLES) {
    const rows = reported[id];
    const row = (Array.isArray(rows) ? rows[0] : rows) as
      | { readonly model?: string; readonly effort?: string; readonly source?: string }
      | undefined;
    if (row?.source?.endsWith("+override") && row.model && row.effort)
      roles[id] = { model: row.model, effort: row.effort };
  }
  return roles;
}

/**
 * The user's models after the setup changes. A role the change gives another model starts again
 * from the recommended one, and no role keeps a model the new edition cannot use.
 */
export function rolesAfterChange(before: Choice, after: Choice, roles: RoleModels): RoleModels {
  // Custom does not use them; they wait for the edition they were chosen for.
  if (after.edition === "custom") return roles;
  return Object.fromEntries(
    Object.entries(roles).filter(([role, { model }]) => {
      const codex = model.startsWith("gpt-");
      if (codex ? after.edition === "claude" : after.edition === "codex") return false;
      const id = role as RoleId;
      // Custom recommends nothing, so leaving it says nothing of what the user had before it.
      return (
        before.edition === "custom" ||
        JSON.stringify(recommendedFor(before, id)) === JSON.stringify(recommendedFor(after, id))
      );
    }),
  );
}

export const sameRoles = (a: RoleModels, b: RoleModels) =>
  ROLES.every(([id]) => a[id]?.model === b[id]?.model && a[id]?.effort === b[id]?.effort);
