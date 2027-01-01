import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import {
  EmptyState,
  Actions,
  Arranged,
  Body,
  Button,
  ButtonLink,
  Line,
  LinkLine,
  Notice,
  parseDecimal,
  ScreenHeader,
  SelectField,
  TextField,
  textsOf,
  ToggleChips,
} from "@foodcost/ui";
import {
  api,
  arrangesPeople,
  changesPeople,
  changesSettings,
  correctsClock,
  plansRoster,
  problemOf,
  type Contract,
  type ContractKind,
  type Login,
  type PeopleList as PeopleAnswer,
  type Person,
  type Position,
  type Site,
} from "../api.ts";
import type { Company } from "../App.tsx";
import { addDays, today } from "../days.ts";
import { Check, day, dayBefore, TwoTap } from "../form.tsx";
import { PersonPinSection } from "./Pin.tsx";
import en from "../locales/en/people.json";

// What is to be declared for a person is fetched with the profile, not with the list.
const PersonManagers = lazy(() => import("./Managers.tsx").then((m) => ({ default: m.PersonManagers })));
const DimonaLines = lazy(() => import("./Dimona.tsx").then((m) => ({ default: m.DimonaLines })));

const t = textsOf("shifts", en);
type Problem = { message: string; field: string | null };

const kindNames = (): Record<ContractKind, string> => ({
  fixed: t("people.fixedStaff"),
  student: t("people.student"),
  flexi: t("people.flexiJob"),
  extra: t("people.extra"),
});
/** "Student, from 1 Sept 2026 until 30 June 2027", as one sentence per case. */
function contractLine(c: Contract): string {
  const kind = kindNames()[c.kind];
  return c.endsOn
    ? t("people.kindFromUntil", { kind, from: day(c.startsOn), until: day(c.endsOn) })
    : t("people.kindFrom", { kind, from: day(c.startsOn) });
}

/** Who has given which sealed detail, yes or no (ADR 0043, phase 3). A failure only leaves the status out. */
interface DetailsRow {
  id: string;
  nationalNumber: boolean;
  iban: boolean;
  address: boolean;
}
interface DetailsAnswer {
  required: boolean;
  canSeal: boolean;
  people: DetailsRow[];
}
function useDetailsStatus() {
  const [status, setStatus] = useState<DetailsAnswer | null>(null);
  useEffect(() => {
    api<DetailsAnswer>("/kitchen/people/details-status").then(setStatus, () => setStatus(null));
  }, []);
  return [status, setStatus] as const;
}
/** "Details: done", "Details: 2 of 3" or "Details: not yet"; nothing where the server can't keep them. */
const detailsLine = (r: DetailsRow | undefined, canSeal: boolean) => {
  if (!r || !canSeal) return null;
  const given = Number(r.nationalNumber) + Number(r.iban) + Number(r.address);
  return given === 3 ? t("people.detailsDone") : given === 0 ? t("people.detailsNotYet") : t("people.detailsSome", { given });
};

export function PeopleList({ company, go }: { company: Company; go: (path: string) => void }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const edits = changesPeople(company.role);
  const [status, setStatus] = useDetailsStatus();
  const [settingError, setSettingError] = useState<string | null>(null);
  const setRequired = (required: boolean) =>
    api<{ required: boolean }>("/kitchen/people/details-required", { method: "PUT", body: { required } }).then(
      (r) => setStatus((s) => (s ? { ...s, required: r.required } : s)),
      (e: Error) => setSettingError(e.message),
    );

  const load = useCallback(
    () =>
      Promise.all([
        api<PeopleAnswer>(`/kitchen/people${archived ? "?archived=1" : ""}`),
        api<Position[]>("/kitchen/positions?archived=1"),
      ]).then(
        ([got, pos]) => {
          setPeople(got.people);
          setPositions(pos);
        },
        (e: Error) => setError(e.message),
      ),
    [archived],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const nameOf = new Map(positions.map((p) => [p.id, p.name]));
  return (
    <>
      <ScreenHeader
        kicker={company.name}
        title={t("people.people")}
        actionMenu={
          <>
            {edits ? <Button onClick={() => go("people/new")}>{t("people.addAPerson")}</Button> : null}
            <Button variant="secondary" onClick={() => go("people/chart")}>
              {t("people.whoReportsToWhom")}
            </Button>
          </>
        }
      />
      <Arranged kind="staff" page="list">
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {!people ? (
          <p>{t("people.loading")}</p>
        ) : (
          <>
            {people.length === 0 ? <EmptyState>{edits ? t("people.nobodyYetAddThePeopleWho") : t("people.nobodyYet")}</EmptyState> : null}
            {people.map((p) => {
              const jobs = p.positionIds.map((id) => nameOf.get(id) ?? "").filter(Boolean);
              const base = p.archived ? t("people.archived") : jobs.length > 0 ? jobs.join(", ") : t("people.noPositionYet");
              const details = p.archived
                ? null
                : detailsLine(
                    status?.people.find((r) => r.id === p.id),
                    status?.canSeal ?? false,
                  );
              const sub = details ? `${base} · ${details}` : base;
              // The contract is only in the answer for those who may see HR data.
              const value = p.contract ? kindNames()[p.contract.kind] : p.contract === null ? t("people.noContract") : (p.phone ?? "");
              return edits ? (
                <LinkLine key={p.id} href={`#people/${p.id}`} label={p.name} sub={sub} value={value} onOpen={() => go(`people/${p.id}`)} />
              ) : (
                <Line key={p.id} label={p.name} sub={sub} value={value} />
              );
            })}
            <Check label={t("people.showArchivedPeople")} checked={archived} onChange={setArchived} />
            {status?.canSeal && changesSettings(company.role) ? (
              <>
                <h2 className="fc-h2">{t("people.detailsSetting")}</h2>
                <Check label={t("people.detailsRequired")} checked={status.required} onChange={(v) => void setRequired(v)} />
                <p className="fc-muted">{t("people.detailsRequiredHint")}</p>
                {settingError ? <Notice tone="error">{settingError}</Notice> : null}
              </>
            ) : null}
          </>
        )}
      </Arranged>
    </>
  );
}

/** What this person has given so far, field by field, never the values. */
function PersonDetailsLine({ id }: { id: string }) {
  const [status] = useDetailsStatus();
  const row = status?.people.find((r) => r.id === id);
  if (!status?.canSeal || !row) return null;
  const mark = (ok: boolean) => (ok ? t("people.given") : t("people.notYet"));
  return (
    <>
      <h2 className="fc-h2">{t("people.detailsHeading")}</h2>
      <p>{t("people.detailsFields", { number: mark(row.nationalNumber), address: mark(row.address), iban: mark(row.iban) })}</p>
      <p className="fc-muted">{t("people.detailsTheyTypeThem")}</p>
    </>
  );
}

const PERSON_FIELDS = ["name", "legalName", "email", "phone", "birthDate", "userId", "positionIds"];

export function PersonForm({
  id,
  go,
  role = "owner",
  dimona = true,
}: {
  id: string | null;
  go: (path: string) => void;
  role?: string;
  /** False when the business hides the Dimona list. */
  dimona?: boolean;
}) {
  const [person, setPerson] = useState<Person | null>(null);
  const [positions, setPositions] = useState<Position[]>([]);
  const [logins, setLogins] = useState<Login[]>([]);
  const [name, setName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [userId, setUserId] = useState("");
  const [positionIds, setPositionIds] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      id === null ? null : api<Person>(`/kitchen/people/${id}`),
      api<Position[]>("/kitchen/positions?archived=1"),
      api<PeopleAnswer>("/kitchen/people?archived=1"),
    ]).then(
      ([found, pos, all]) => {
        setPositions(pos);
        // A login belongs to one person: the ones others already have are left out of the list.
        const taken = new Set(all.people.filter((p) => p.id !== id && p.userId).map((p) => p.userId));
        setLogins((all.logins ?? []).filter((l) => !taken.has(l.userId)));
        if (found) {
          setPerson(found);
          setName(found.name);
          setLegalName(found.legalName ?? "");
          setEmail(found.email ?? "");
          setPhone(found.phone ?? "");
          setBirthDate(found.birthDate ?? "");
          setUserId(found.userId ?? "");
          setPositionIds(found.positionIds);
        }
        setReady(true);
      },
      (e: unknown) => setProblem(problemOf(e)),
    );
  }, [id]);

  async function send(extra: { archived?: boolean } = {}) {
    setBusy(true);
    setProblem(null);
    try {
      const body = { name, legalName, email, phone, birthDate, userId: userId || null, positionIds, ...extra };
      if (id === null) {
        const made = await api<Person>("/kitchen/people", { method: "POST", body });
        // Straight on to the new person, where the contract is added.
        go(`people/${made.id}`);
      } else {
        await api(`/kitchen/people/${id}`, { method: "PUT", body });
        go("people");
      }
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
    }
  }
  const at = (field: string) => (problem?.field === field ? problem.message : null);
  // Archived positions stay on the people who have them, and aren't offered to anyone else.
  const choices = positions.filter((p) => !p.archived || positionIds.includes(p.id));

  return (
    <>
      <ScreenHeader kicker={t("people.people")} title={id === null ? t("people.newPerson") : (person?.name ?? t("people.person"))} />
      <Body>
        {problem && !(problem.field && PERSON_FIELDS.includes(problem.field) && problem.field !== "positionIds") ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        {ready ? (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <TextField
                label={t("people.name")}
                value={name}
                onChange={setName}
                hint={t("people.asItShowsOnTheRoster")}
                error={at("name")}
                required
              />
              <TextField
                label={t("people.fullNameOptional")}
                value={legalName}
                onChange={setLegalName}
                hint={t("people.asOnTheirIdentityCard")}
                error={at("legalName")}
              />
              <TextField label={t("people.emailOptional")} type="email" value={email} onChange={setEmail} error={at("email")} />
              <TextField
                label={t("people.phoneOptional")}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={phone}
                onChange={setPhone}
                error={at("phone")}
              />
              <TextField
                label={t("people.dateOfBirthOptional")}
                type="date"
                value={birthDate}
                onChange={setBirthDate}
                error={at("birthDate")}
              />
              {choices.length > 0 ? (
                <ToggleChips
                  label={t("people.positions")}
                  options={choices.map((p) => ({ value: p.id, label: p.name }))}
                  value={positionIds}
                  onChange={setPositionIds}
                />
              ) : (
                <p className="fc-muted">{t("people.thereAreNoPositionsYetAdd")}</p>
              )}
              <SelectField
                label={t("people.login")}
                value={userId}
                onChange={setUserId}
                options={[
                  { value: "", label: t("people.noLogin") },
                  ...logins.map((l) => ({ value: l.userId, label: `${l.name} (${l.email})` })),
                ]}
                error={at("userId")}
              />
              <p className="fc-muted">{t("people.aLoginLetsThisPersonSee")}</p>
              <p className="fc-muted">{t("people.loginNotInList")}</p>
              {id !== null && !userId ? (
                <ButtonLink href={`/admin/#team/${id}`} variant="secondary">
                  {t("people.inviteThisPerson")}
                </ButtonLink>
              ) : (
                <ButtonLink href="/admin/#team" variant="secondary">
                  {t("people.inviteUnderTeam")}
                </ButtonLink>
              )}
              <Actions>
                <Button type="submit" disabled={busy}>
                  {id === null ? t("people.addThisPerson") : t("people.save")}
                </Button>
                {person ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void send({ archived: !person.archived })}>
                    {person.archived ? t("people.bringBack") : t("people.archive")}
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => go("people")}>
                  {t("people.back")}
                </Button>
              </Actions>
            </form>
            {person ? <PersonDetailsLine id={person.id} /> : null}
            {person && (changesPeople(role) || arrangesPeople(role)) ? (
              <Suspense fallback={null}>
                <PersonManagers personId={person.id} />
              </Suspense>
            ) : null}
            {person?.contracts ? (
              <>
                <h2 className="fc-h2">{t("people.contracts")}</h2>
                {person.contracts.length === 0 ? <EmptyState>{t("people.noContractYetAddOneTo")}</EmptyState> : null}
                {person.contracts.map((c) => (
                  <LinkLine
                    key={c.id}
                    href={`#people/${person.id}/contract/${c.id}`}
                    label={contractLine(c)}
                    sub={c.id === person.contract?.id ? t("people.runningNow") : undefined}
                    value={c.weeklyHours == null ? "" : t("people.hoursAWeek", { hours: c.weeklyHours })}
                    onOpen={() => go(`people/${person.id}/contract/${c.id}`)}
                  />
                ))}
                <Actions>
                  <Button variant="secondary" onClick={() => go(`people/${person.id}/contract/new`)}>
                    {person.contracts.length === 0 ? t("people.addAContract") : t("people.newContractFromADate")}
                  </Button>
                  <Button variant="secondary" onClick={() => go(`people/${person.id}/papers`)}>
                    {t("people.papers")}
                  </Button>
                </Actions>
              </>
            ) : null}
            {person && correctsClock(role) ? <PersonPinSection staffId={person.id} hasLogin={Boolean(person.userId)} /> : null}
            {person && plansRoster(role) && dimona ? (
              <>
                <h2 className="fc-h2">{t("people.dimona")}</h2>
                <p className="fc-muted">{t("people.dimonaLead")}</p>
                <Suspense fallback={null}>
                  <DimonaLines from={addDays(today(), -14)} to={addDays(today(), 90)} staffId={person.id} />
                </Suspense>
                <Actions>
                  <Button variant="secondary" onClick={() => go(`dimona/${today()}`)}>
                    {t("people.dimonaAll")}
                  </Button>
                </Actions>
              </>
            ) : null}
          </>
        ) : !problem ? (
          <p>{t("people.loading")}</p>
        ) : null}
      </Body>
    </>
  );
}

const CONTRACT_FIELDS = ["kind", "startsOn", "endsOn", "weeklyHours", "hourlyWage", "siteId"];
const KINDS: ContractKind[] = ["fixed", "student", "flexi", "extra"];

/** New terms from a date, or a correction of terms that were typed wrong. The hourly wage is optional and for HR eyes only. */
export function ContractForm({ personId, id, go }: { personId: string; id: string | null; go: (path: string) => void }) {
  const [person, setPerson] = useState<Person | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [kind, setKind] = useState<ContractKind>("fixed");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [weekly, setWeekly] = useState("");
  const [wage, setWage] = useState("");
  const [siteId, setSiteId] = useState("");
  const [variableRoster, setVariableRoster] = useState(false);
  const [written, setWritten] = useState(true);
  const [viaAgency, setViaAgency] = useState(false);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const back = `people/${personId}`;

  useEffect(() => {
    Promise.all([api<Person>(`/kitchen/people/${personId}`), api<Site[]>("/kitchen/sites")]).then(
      ([found, places]) => {
        setPerson(found);
        setSites(places);
        if (id !== null) {
          const c = found.contracts?.find((x) => x.id === id);
          if (!c) return setProblem({ message: t("people.thatContractIsntInTheList"), field: null });
          setKind(c.kind);
          setStartsOn(c.startsOn);
          setEndsOn(c.endsOn ?? "");
          setWeekly(c.weeklyHours == null ? "" : String(c.weeklyHours));
          setWage(c.hourlyWageCents == null ? "" : String(c.hourlyWageCents / 100));
          setSiteId(c.siteId ?? "");
          setVariableRoster(c.variableRoster);
          setWritten(c.written);
          setViaAgency(c.viaAgency);
        }
        setReady(true);
      },
      (e: unknown) => setProblem(problemOf(e)),
    );
  }, [personId, id]);

  async function send(method: "POST" | "PUT" | "DELETE") {
    setBusy(true);
    setProblem(null);
    try {
      const hours = weekly.trim() === "" ? null : (parseDecimal(weekly) ?? weekly);
      const body =
        method === "DELETE"
          ? undefined
          : {
              kind,
              startsOn,
              endsOn,
              weeklyHours: hours,
              hourlyWage: wage.trim() === "" ? null : (parseDecimal(wage) ?? wage),
              siteId: siteId || null,
              variableRoster,
              written: kind === "flexi" ? written : true,
              viaAgency,
            };
      await api(`/kitchen/people/${personId}/contracts${id === null ? "" : `/${id}`}`, { method, ...(body ? { body } : {}) });
      go(back);
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
    }
  }
  const at = (field: string) => (problem?.field === field ? problem.message : null);
  // What a new contract does to the one that is running on its first day.
  const running =
    id === null && startsOn
      ? person?.contracts?.find((c) => c.startsOn < startsOn && (c.endsOn == null || c.endsOn >= startsOn))
      : undefined;

  return (
    <>
      <ScreenHeader kicker={person?.name ?? t("people.people")} title={id === null ? t("people.newContract") : t("people.contract")} />
      <Body>
        {problem && !(problem.field && CONTRACT_FIELDS.includes(problem.field)) ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        {ready ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(id === null ? "POST" : "PUT");
            }}
          >
            {id !== null ? <p className="fc-muted">{t("people.changeThisOnlyToCorrectA")}</p> : null}
            <SelectField
              label={t("people.kindOfContract")}
              value={kind}
              onChange={setKind}
              options={KINDS.map((k) => ({ value: k, label: kindNames()[k] }))}
              error={at("kind")}
            />
            <div className="fc-row">
              <TextField
                label={t("people.startDate")}
                type="date"
                value={startsOn}
                onChange={setStartsOn}
                error={at("startsOn")}
                required
              />
              <TextField label={t("people.endDateOptional")} type="date" value={endsOn} onChange={setEndsOn} error={at("endsOn")} />
            </div>
            {running ? (
              <Notice>{t("people.theContractThatRunsNowWill", { kind: kindNames()[running.kind], day: day(dayBefore(startsOn)) })}</Notice>
            ) : null}
            <TextField
              label={t("people.hoursAWeekOptional")}
              value={weekly}
              onChange={setWeekly}
              inputMode="decimal"
              hint={t("people.leaveEmptyForSomeoneWhoWorks")}
              error={at("weeklyHours")}
            />
            <TextField
              label={t("people.hourlyWageOptional")}
              value={wage}
              onChange={setWage}
              inputMode="decimal"
              hint={t("people.hourlyWageHint")}
              error={at("hourlyWage")}
            />
            <SelectField
              label={t("people.site")}
              value={siteId}
              onChange={setSiteId}
              options={[{ value: "", label: t("people.noFixedSite") }, ...sites.map((s) => ({ value: s.id, label: s.name }))]}
              error={at("siteId")}
            />
            <Check
              label={t("people.variableRoster")}
              hint={t("people.theDaysAndHoursChangeFrom")}
              checked={variableRoster}
              onChange={setVariableRoster}
            />
            {kind === "flexi" ? (
              <Check
                label={t("people.eachJobIsAgreedInWriting")}
                hint={t("people.switchOffWhenTheJobsAre")}
                checked={written}
                onChange={setWritten}
              />
            ) : null}
            <Check
              label={t("people.throughAnAgency")}
              hint={t("people.theAgencyIsTheEmployerAnd")}
              checked={viaAgency}
              onChange={setViaAgency}
            />
            <Actions>
              <Button type="submit" disabled={busy}>
                {id === null ? t("people.addThisContract") : t("people.saveTheCorrection")}
              </Button>
              {id !== null ? (
                <TwoTap again={t("people.tapAgainToRemoveIt")} onConfirm={() => void send("DELETE")}>
                  {t("people.removeThisContract")}
                </TwoTap>
              ) : null}
              <Button variant="secondary" onClick={() => go(back)}>
                {t("people.back")}
              </Button>
            </Actions>
          </form>
        ) : !problem ? (
          <p>{t("people.loading")}</p>
        ) : null}
      </Body>
    </>
  );
}
