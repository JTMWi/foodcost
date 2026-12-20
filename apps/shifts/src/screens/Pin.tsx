import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Actions, Button, Notice, TextField, textsOf } from "@foodcost/ui";
import { api, problemOf } from "../api.ts";
import en from "../locales/en/pin.json";

const t = textsOf("shifts", en);
interface PinState {
  set: boolean;
  digits: number | null;
  mustChange: boolean;
}

/** On My shifts: the person's own PIN for the shared clock-in tablet. It is never shown again; a new one replaces it. */
export function MyPinSection() {
  const [state, setState] = useState<PinState | null>(null);
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<{ me: unknown; pin: PinState | null }>("/kitchen/my/pin").then(
        (r) => setState(r.me ? r.pin : null),
        () => setState(null),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!state) return null;
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (pin !== again) {
      setError(t("pin.differ"));
      return;
    }
    try {
      await api("/kitchen/my/pin", { method: "PUT", body: { pin } });
      setOpen(false);
      setPin("");
      setAgain("");
      setSaid(t("pin.saved"));
      await load();
    } catch (err) {
      setError(problemOf(err).message);
    }
  }
  return (
    <>
      <h2 className="fc-h2">{t("pin.title")}</h2>
      <p className="fc-muted">{state.set ? t("pin.has") : t("pin.none")}</p>
      {said ? <Notice toast>{said}</Notice> : null}
      {open ? (
        <form onSubmit={(e) => void save(e)}>
          <p className="fc-muted">{t("pin.rules")}</p>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : null}
          <TextField label={t("pin.new")} type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={setPin} />
          <TextField label={t("pin.again")} type="password" inputMode="numeric" autoComplete="off" value={again} onChange={setAgain} />
          <Actions>
            <Button type="submit">{t("pin.save")}</Button>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t("pin.cancel")}
            </Button>
          </Actions>
        </form>
      ) : (
        <Button
          variant="secondary"
          onClick={() => {
            setSaid(null);
            setOpen(true);
          }}
        >
          {state.set ? t("pin.change") : t("pin.choose")}
        </Button>
      )}
    </>
  );
}

/** On a person's page, for those who correct the clock: whether they have a PIN, clearing it, and a one-time PIN for someone with no login. */
export function PersonPinSection({ staffId, hasLogin }: { staffId: string; hasLogin: boolean }) {
  const [info, setInfo] = useState<{ digits: number; mustChange: boolean } | null | undefined>(undefined);
  const [given, setGiven] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<{ pins: { staffId: string; digits: number; mustChange: boolean }[] }>("/kitchen/clock/pins").then(
        (r) => setInfo(r.pins.find((p) => p.staffId === staffId) ?? null),
        () => setInfo(undefined),
      ),
    [staffId],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (info === undefined) return null;
  const run = async (fn: () => Promise<void>) => {
    setError(null);
    setSaid(null);
    setGiven(null);
    try {
      await fn();
    } catch (e) {
      setError(problemOf(e).message);
    }
  };
  return (
    <>
      <h2 className="fc-h2">{t("pin.managerTitle")}</h2>
      <p className="fc-muted">{info ? (info.mustChange ? t("pin.managerOneTime") : t("pin.managerHas")) : t("pin.managerNone")}</p>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {said ? <Notice toast>{said}</Notice> : null}
      {given ? <Notice>{t("pin.oneTimeIs", { pin: given })}</Notice> : null}
      <Actions>
        {info ? (
          <Button
            variant="secondary"
            onClick={() =>
              void run(async () => {
                await api(`/kitchen/clock/pins/${staffId}`, { method: "DELETE" });
                setInfo(null);
                setSaid(t("pin.cleared"));
              })
            }
          >
            {t("pin.clear")}
          </Button>
        ) : null}
        {!hasLogin ? (
          <Button
            variant="secondary"
            onClick={() =>
              void run(async () => {
                const made = await api<{ pin: string }>(`/kitchen/clock/pins/${staffId}/one-time`, { method: "POST" });
                // Say so at once: the text above must not wait for the list to be read again.
                setInfo({ digits: made.pin.length, mustChange: true });
                setGiven(made.pin);
              })
            }
          >
            {t("pin.giveOneTime")}
          </Button>
        ) : null}
      </Actions>
      {hasLogin && !info ? <p className="fc-muted">{t("pin.ownsTheirs")}</p> : null}
    </>
  );
}
