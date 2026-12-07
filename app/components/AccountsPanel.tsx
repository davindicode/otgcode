import { useCallback, useEffect, useState } from "react";
import { signedInSince } from "~/lib/format";
import { MIN_PASSWORD_LENGTH } from "~/lib/workspace.shared";
import { type Account, type Role, useAuthStore } from "~/stores/authStore";
import { useToastStore } from "~/stores/toastStore";
import ChangePasswordDialog from "./ChangePasswordDialog";
import ConfirmDialog from "./ConfirmDialog";
import Dialog from "./Dialog";
import PasswordField from "./PasswordField";

/**
 * The accounts on this host, one collapsible card each. Admin only.
 *
 * Collapsed, a card is the overview — who exists, who is signed in, which one
 * is you. Opened, it is that account's operations, and opening one closes the
 * last, so only one set of buttons is ever on screen.
 *
 * Nothing is shown to a plain account: its own password is in the account
 * menu, which is the only thing this ever gave it. Your own card does not
 * open either, because everything inside one is something you may not do to
 * yourself — the server refuses your own removal and your own role.
 */
export default function AccountsPanel() {
  const account = useAuthStore((s) => s.account);
  const osUser = useAuthStore((s) => s.osUser);
  const listUsers = useAuthStore((s) => s.listUsers);
  const createUser = useAuthStore((s) => s.createUser);
  const deleteUser = useAuthStore((s) => s.deleteUser);
  const setUserRole = useAuthStore((s) => s.setUserRole);
  const showToast = useToastStore((s) => s.show);

  const [users, setUsers] = useState<Account[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The one open card, by id. Opening another closes this one. */
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Account | null>(null);
  const [changing, setChanging] = useState<Account | null>(null);

  const isAdmin = account?.role === "admin";

  const load = useCallback(async () => {
    const result = await listUsers();
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setError(null);
    setUsers(result.users);
  }, [listUsers]);

  useEffect(() => {
    if (!isAdmin) return;
    load();
    // Re-read while the panel is open: the dots say who is connected *now*,
    // and a dot that was right when Settings opened is worse than no dot.
    // Cheap, and bounded to however long this stays on screen.
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, [isAdmin, load]);

  if (!account || !isAdmin) return null;

  /** Run one of the mutations, then re-read: the server decides what stuck. */
  const run = async (action: () => Promise<string | null>, success: string) => {
    setBusy(true);
    const message = await action();
    setBusy(false);
    if (message) {
      showToast(message, "error");
      return false;
    }
    showToast(success, "info");
    await load();
    return true;
  };

  return (
    <div className="border-t border-line px-3 py-3">
      <h3 className="text-xs font-medium text-ink">Accounts</h3>
      <p className="mt-0.5 text-[10px] text-ink-ghost">
        {osUser ? `All accounts log in with OS user "${osUser}".` : "All accounts log in with the same OS user."}
      </p>

      {error && (
        <p role="alert" className="mt-2 text-[11px] text-red-400">
          {error}
        </p>
      )}

      {users === null && !error ? (
        <div className="mt-3 flex justify-center">
          <span className="spinner spinner-sm" aria-hidden="true" />
        </div>
      ) : (
        <ul className="mt-2 space-y-1">
          {users?.map((u) => {
            const mine = u.id === account.id;
            const summary = (
              <>
                <span
                  aria-hidden="true"
                  className={`size-1.5 shrink-0 rounded-full ${u.online ? "bg-green-400" : "bg-ink-ghost"}`}
                />
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium text-ink">{u.name}</span>
                  {/* The dot is decoration; this is what a screen reader gets. */}
                  <span className="sr-only">{u.online ? " — signed in now" : " — not signed in"}</span>
                  {mine && <span className="ml-1 text-ink-faint">(you)</span>}
                  {u.role === "admin" && <span className="ml-1 text-blue-400">admin</span>}
                </span>
              </>
            );
            return (
              <li key={u.id} className="overflow-hidden rounded-control border border-line bg-raised">
                {mine ? (
                  <div className="flex w-full items-center gap-2 px-2 py-1.5 text-[11px]">{summary}</div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setOpenId((id) => (id === u.id ? null : u.id))}
                    aria-expanded={openId === u.id}
                    className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-[11px] transition-colors hover:bg-hover"
                  >
                    {summary}
                    <svg
                      aria-hidden="true"
                      className={`h-3 w-3 shrink-0 text-ink-ghost transition-transform ${openId === u.id ? "rotate-180" : ""}`}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      viewBox="0 0 24 24"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </button>
                )}

                {!mine && openId === u.id && (
                  <div className="border-t border-line px-2 py-2">
                    {/* "Online since", not "signed in since": what the server
                      knows about somebody else is when their device took the
                      session, which is also the useful number — a cookie that
                      reconnects the next morning was issued days ago. */}
                    <p className="text-[10px] text-ink-faint">
                      {u.online && u.onlineSince
                        ? `Online since ${signedInSince(u.onlineSince)}`
                        : u.online
                          ? "Signed in now"
                          : "Not signed in"}
                    </p>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setChanging(u)}
                        disabled={busy}
                        title={
                          u.role === "admin" ? `Needs ${u.name}'s current password` : `Set a new password for ${u.name}`
                        }
                        className="relief rounded-control px-2 py-1 text-[11px] text-ink-muted transition-colors hover:text-ink disabled:opacity-40"
                      >
                        Change password
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          run(
                            () => setUserRole(u.id, u.role === "admin" ? "user" : "admin"),
                            `${u.name} is now ${u.role === "admin" ? "a normal account" : "an admin"}`,
                          )
                        }
                        disabled={busy}
                        title={
                          u.role === "admin" ? `Stop ${u.name} managing accounts` : `Let ${u.name} manage accounts`
                        }
                        className="relief rounded-control px-2 py-1 text-[11px] text-ink-muted transition-colors hover:text-ink disabled:opacity-40"
                      >
                        {u.role === "admin" ? "Demote" : "Promote"}
                      </button>

                      <button
                        type="button"
                        onClick={() => setRemoving(u)}
                        disabled={busy}
                        title={`Remove ${u.name}`}
                        aria-label={`Remove ${u.name}`}
                        className="relief ml-auto rounded-control px-2 py-1 text-red-400/70 transition-colors hover:text-red-400 disabled:opacity-40"
                      >
                        <svg
                          aria-hidden="true"
                          className="h-3.5 w-3.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth={2}
                          viewBox="0 0 24 24"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                          />
                        </svg>
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* Under the cards, not beside the heading: it adds to the end of the
          list, and it was the only thing making that heading a row. */}
      <div className="mt-2 flex justify-center">
        <button
          type="button"
          onClick={() => setAdding(true)}
          disabled={busy}
          className="relief rounded-control px-3 py-1 text-[11px] text-ink-muted transition-colors hover:text-ink disabled:opacity-40"
        >
          Add account
        </button>
      </div>

      {/* All of these portal out of this panel — see Dialog and ConfirmDialog. */}
      {adding && (
        <AddAccount
          busy={busy}
          onAdd={async (name, password, role) => {
            if (await run(() => createUser(name, password, role), `Added ${name}`)) setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      )}

      {changing && (
        <ChangePasswordDialog
          target={changing}
          mine={false}
          onClose={() => {
            setChanging(null);
            load();
          }}
        />
      )}

      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.name}?`}
          body={`Signs out ${removing.name} only. Their tmux sessions keep running.`}
          confirmLabel="Remove account"
          danger
          onConfirm={() => {
            const target = removing;
            setRemoving(null);
            run(() => deleteUser(target.id), `Removed ${target.name}`);
          }}
          onCancel={() => setRemoving(null)}
        />
      )}
    </div>
  );
}

/** Username, password, and whether they can manage accounts. */
function AddAccount({
  busy,
  onAdd,
  onCancel,
}: {
  busy: boolean;
  onAdd: (name: string, password: string, role: Role) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [error, setError] = useState<string | null>(null);

  return (
    <Dialog
      title="Add an account"
      note="They sign in with these, on any device."
      submitLabel="Add"
      busy={busy}
      canSubmit={name.trim().length > 0 && password.length > 0}
      error={error}
      onSubmit={() => {
        // The server checks both again; this says so without a round trip.
        if (password.length < MIN_PASSWORD_LENGTH) {
          setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
          return;
        }
        setError(null);
        onAdd(name.trim(), password, role);
      }}
      onCancel={onCancel}
    >
      <input
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        placeholder="Username"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        disabled={busy}
        className="field w-full px-2 py-1 text-[11px]"
        aria-label="Username"
      />
      <PasswordField
        value={password}
        onChange={(v) => {
          setPassword(v);
          setError(null);
        }}
        placeholder="Their password"
        autoComplete="new-password"
        disabled={busy}
        className="px-2 py-1 text-[11px]"
      />
      <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-dim">
        <input
          type="checkbox"
          checked={role === "admin"}
          onChange={(e) => setRole(e.target.checked ? "admin" : "user")}
          disabled={busy}
          className="accent-blue-500"
        />
        Can manage accounts
      </label>
    </Dialog>
  );
}
