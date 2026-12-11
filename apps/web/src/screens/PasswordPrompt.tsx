import { useEffect, useRef, useState, type FormEvent } from "react";
import { Actions, Button, Notice, TextField } from "@foodcost/ui";
import { setPasswordAsker } from "../api.ts";

/**
 * "Type your password again": shown when an action needs it (backups, team changes, temporary passwords). One per app; api.ts opens it.
 */
export function PasswordPrompt() {
  const dialog = useRef<HTMLDialogElement>(null);
  const resolver = useRef<((v: string | null) => void) | null>(null);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    setPasswordAsker(
      (why) =>
        new Promise((resolve) => {
          resolver.current = resolve;
          setProblem(why);
          setPassword("");
          if (!dialog.current?.open) dialog.current?.showModal();
        }),
    );
    return () => setPasswordAsker(null);
  }, []);

  const finish = (value: string | null) => {
    dialog.current?.close();
    const r = resolver.current;
    resolver.current = null;
    r?.(value);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    finish(password);
  };

  return (
    <dialog
      ref={dialog}
      className="fc-ask"
      aria-labelledby="fc-ask-title"
      onCancel={(e) => {
        e.preventDefault();
        finish(null);
      }}
    >
      <form onSubmit={submit}>
        <h2 id="fc-ask-title" className="fc-h2">
          Type your password again
        </h2>
        <p className="fc-lead">This change matters for the whole business, so we check it's really you. It counts for 10 minutes.</p>
        {problem && <Notice tone="error">{problem}</Notice>}
        <TextField label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" required />
        <Actions>
          <Button type="submit" disabled={!password}>
            Go on
          </Button>
          <Button variant="secondary" onClick={() => finish(null)}>
            Cancel
          </Button>
        </Actions>
      </form>
    </dialog>
  );
}
