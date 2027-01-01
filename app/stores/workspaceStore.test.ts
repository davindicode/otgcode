import { afterEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "./authStore";
import { useWorkspaceStore } from "./workspaceStore";

/**
 * The one that matters: a write refused by an expired session is kept and
 * replayed, rather than cleared before the request and forgotten. The lock
 * screen reloads the page, so the proof is that a fresh hydrate puts the
 * unsaved value back and sends it again.
 */
const signedInAs = (id: string) => useAuthStore.setState({ account: { id, name: id, role: "user", createdAt: 0 } });

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("workspace writes across a lapsed session", () => {
  it("keeps a 401'd patch and replays it over the host's copy", async () => {
    vi.useFakeTimers();
    signedInAs("u1");

    const fetchMock = vi.fn(async () => new Response("{}", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    useWorkspaceStore.getState().setSplit(0.7);
    await vi.advanceTimersByTimeAsync(700);
    await vi.waitFor(() => expect(sessionStorage.getItem("otg.workspace.pending")).toBeTruthy());

    // The reload the lock screen forces, then a host that answers again with
    // the older split it was never told about.
    const posted: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          posted.push(JSON.parse(String(init.body)));
          return new Response("{}", { status: 200 });
        }
        return new Response(JSON.stringify({ split: 0.5, theme: "dark" }), { status: 200 });
      }),
    );
    await useWorkspaceStore.getState().hydrate();

    expect(useWorkspaceStore.getState().split).toBe(0.7);
    await vi.advanceTimersByTimeAsync(700);
    expect(posted).toEqual([{ split: 0.7 }]);
  });

  it("does not replay one account's unsaved workspace into another's", async () => {
    vi.useFakeTimers();
    signedInAs("u1");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 401 })),
    );
    useWorkspaceStore.getState().setSplit(0.7);
    await vi.advanceTimersByTimeAsync(700);
    await vi.waitFor(() => expect(sessionStorage.getItem("otg.workspace.pending")).toBeTruthy());

    signedInAs("u2");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ split: 0.5 }), { status: 200 })),
    );
    await useWorkspaceStore.getState().hydrate();

    expect(useWorkspaceStore.getState().split).toBe(0.5);
  });
});
