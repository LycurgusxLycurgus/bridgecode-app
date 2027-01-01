import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
// G9.C1 for a folder in no Git repository: before anything is written, the countdown lists the local
// repository among what the install writes and says it stays on this computer; Cancel still writes nothing.
const state = vi.hoisted(() => ({ calls: [] as string[] }));
vi.mock("@effect/atom-react", async (original) => ({
  ...(await original()),
  useAtomValue: () => [],
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (original) => ({
  ...(await original()),
  runAtomCommand: async (_registry: unknown, command: string) => {
    state.calls.push(command);
    return { _tag: "Success", value: { state: "ready", notice: "", next: "" } };
  },
}));
vi.mock("../state/server", () => ({
  serverEnvironment: {
    providersValueAtom: () => ({}),
    bridgecodeInstallNotice: () => ({}),
    installBridgecode: "install",
    declineBridgecode: "decline",
    changeBridgecodeChoice: "change",
  },
}));
import { render } from "../../test/render";
import { BridgecodeSetup } from "./BridgecodeSetup";
const environmentId = EnvironmentId.make("environment:test");
const offer = (gitContext: "none" | "root") => (
  <BridgecodeSetup
    environmentId={environmentId}
    notice={{ projectRoot: "C:\\exports\\quest", state: "offer", notice: "", gitContext }}
    onClose={() => {}}
  />
);
describe("Bridgecode setup in a folder without Git", () => {
  it("G9.C1 lists the local repository it creates, says it stays on this computer, and Cancel writes nothing", async () => {
    state.calls = [];
    await using _screen = await render(offer("none"), { router: false });
    await expect.element(page.getByText("In 5 s, Bridgecode installs in quest")).toBeVisible();
    await expect.element(page.getByText(/^\+ \.git\//u)).toBeVisible();
    await expect.element(page.getByText("+ .gitignore")).toBeVisible();
    await expect.element(page.getByText(/stays on this computer/u)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Cancel: write nothing" }));
    expect(state.calls).toEqual(["decline"]);
  });
  it("G9.C1 a repository's root gets no repository line", async () => {
    await using _screen = await render(offer("root"), { router: false });
    await expect.element(page.getByText("+ README_HUMAN.txt")).toBeVisible();
    await expect.element(page.getByText(/^\+ \.git\//u)).not.toBeInTheDocument();
  });
});
