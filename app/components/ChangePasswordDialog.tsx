import { useState } from "react";
import { MIN_PASSWORD_LENGTH } from "~/lib/workspace.shared";
import { type Account, useAuthStore } from "~/stores/authStore";
import { useToastStore } from "~/stores/toastStore";
import Dialog from "./Dialog";
import PasswordField from "./PasswordField";

/**
 * Setting a password — yours from the account menu, or somebody else's from
 * the accounts list.
 *
 * One dialog for all three cases: they differ only in whose current password
 * is asked for, which is the target's own unless an admin is setting a normal
 * account's. The server decides it for real in `needsCurrentPassword`; this
 * only draws the field.
 *
 * No way to show the password an account already has — what is stored is a
 * scrypt hash. The reveal toggle on each field shows what is typed into it.
 */
export default function ChangePasswordDialog({
  target,
  mine,
  onClose,
}: {
  target: Account;
  /** Whether `target` is the signed-in account. */
  mine: boolean;
  onClose: () => void;
}) {
  const setPassword = useAuthStore((s) => s.setPassword);
  const showToast = useToastStore((s) => s.show);

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const needsCurrent = mine || target.role === "admin";

  const submit = async () => {
    setError(null);
    if (next.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
      return;
    }
    if (next !== confirm) {
      setError("Passwords do not match");
      return;
    }
    setBusy(true);
    const message = await setPassword(target.id, next, needsCurrent ? current : undefined);
    setBusy(false);
    if (message) {
      setError(message);
      return;
    }
    showToast(mine ? "Password changed" : `Changed ${target.name}'s password`, "info");
    onClose();
  };

  const field = (
    value: string,
    set: (v: string) => void,
    placeholder: string,
    autoComplete: "current-password" | "new-password",
  ) => (
    <PasswordField
      value={value}
      onChange={(v) => {
        set(v);
        setError(null);
      }}
      placeholder={placeholder}
      autoComplete={autoComplete}
      disabled={busy}
    />
  );

  return (
    <Dialog
      title={mine ? "Change password" : `New password for ${target.name}`}
      // Who gets signed out, which is now one account rather than everybody.
      note={mine ? "Signs out your other devices." : `Signs out ${target.name} only.`}
      submitLabel={mine ? "Change" : "Set password"}
      busy={busy}
      canSubmit={next.length > 0 && (!needsCurrent || current.length > 0)}
      error={error}
      onSubmit={submit}
      onCancel={onClose}
    >
      {needsCurrent &&
        field(current, setCurrent, mine ? "Current password" : `${target.name}'s current password`, "current-password")}
      {field(next, setNext, "New password", "new-password")}
      {field(confirm, setConfirm, "Confirm new password", "new-password")}
    </Dialog>
  );
}
