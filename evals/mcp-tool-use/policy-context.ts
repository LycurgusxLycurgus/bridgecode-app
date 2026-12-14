/** Add the policy as project context, without replacing a case's own context. */
export const policyContext = (context: string | undefined, policy: string | undefined) =>
  policy === undefined
    ? context
    : [context, `Project CLAUDE.md:\n${policy}`].filter(Boolean).join("\n\n");
