import { useState } from "react";
import { Actions, Body, Button, ButtonLink, FilterChips, loadInstall, Notice, ScreenHeader, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import en from "../locales/en/serverSetup.json";

const t = textsOf("web", en);

/** What the wizard still has to ask: only what nobody set in the server's own .env. */
export interface SetupNeeds {
  address: boolean;
  database: boolean;
  product: boolean;
  name: boolean;
}
interface Done {
  sealKey: string | null;
  baseURL: string;
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A new server's first screen: the set-up code from its log, then what it needs to know before anyone can
 * have an account. When the answers are in, the server restarts itself as the real one and this screen waits for it.
 */
export function ServerSetup({ needs, onDone }: { needs: SetupNeeds; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [baseURL, setBaseURL] = useState(() => window.location.origin);
  const [database, setDatabase] = useState<"sqlite" | "postgres">("sqlite");
  const [databaseUrl, setDatabaseUrl] = useState("");
  const [startApp, setStartApp] = useState<"kitchen" | "shifts">("kitchen");
  const [productName, setProductName] = useState("");
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [starting, setStarting] = useState(false);

  async function send() {
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api<Done>("/setup/server", {
        method: "POST",
        body: { code, baseURL, database, databaseUrl: database === "postgres" ? databaseUrl : "", startApp, productName },
      });
      setDone(answer);
      // With no key to show there is nothing to read first: straight on.
      if (!answer.sealKey) void open(answer);
    } catch (e) {
      setProblem(
        e instanceof ApiError
          ? { message: e.message, field: e.field }
          : { message: t("serverSetup.somethingWentWrongTryAgain"), field: null },
      );
    } finally {
      setBusy(false);
    }
  }

  /** Waits until the real server answers (it migrates its database first), then goes on to the first account. */
  async function open(answer: Done) {
    setStarting(true);
    // Set up under another address than the one typed (a test from the server itself, say): go there.
    if (answer.baseURL !== window.location.origin) return;
    for (let i = 0; i < 60; i++) {
      await wait(1000);
      try {
        const res = await fetch("/api/setup", { credentials: "same-origin" });
        const setup = (await res.json()) as { serverSetup?: unknown };
        if (res.ok && !setup.serverSetup) {
          await loadInstall();
          return onDone();
        }
      } catch {
        // Between the two servers nothing answers for a moment.
      }
    }
    setProblem({ message: t("serverSetup.theServerIsTakingLongToStart"), field: null });
    setStarting(false);
  }
  const at = (field: string) => (problem?.field === field ? problem.message : null);

  if (done) {
    const elsewhere = done.baseURL !== window.location.origin;
    return (
      <>
        <ScreenHeader kicker={t("serverSetup.setUp")} title={t("serverSetup.theServerIsSetUp")} />
        <Body>
          {problem ? <Notice tone="error">{problem.message}</Notice> : null}
          {done.sealKey ? (
            <>
              <p>{t("serverSetup.thisIsTheKeyThatEncrypts")}</p>
              <p className="fc-code fc-code--wrap" aria-label={t("serverSetup.sealKey")}>
                {done.sealKey}
              </p>
              <p className="fc-line__sub">{t("serverSetup.itIsAlsoInTheSettings")}</p>
            </>
          ) : null}
          {elsewhere ? (
            <>
              <p>{t("serverSetup.openTheAddressYouGaveTo", { address: done.baseURL })}</p>
              <Actions>
                <ButtonLink href={done.baseURL} variant="primary">
                  {t("serverSetup.openAddress", { address: done.baseURL })}
                </ButtonLink>
              </Actions>
            </>
          ) : starting ? (
            <p role="status">{t("serverSetup.startingTheServer")}</p>
          ) : (
            <Actions>
              <Button onClick={() => void open(done)}>{t("serverSetup.iHaveSavedTheKeyGoOn")}</Button>
            </Actions>
          )}
        </Body>
      </>
    );
  }

  return (
    <>
      <ScreenHeader kicker={t("serverSetup.setUp")} title={t("serverSetup.setUpThisServer")} />
      <Body>
        {problem && !["code", "baseURL", "databaseUrl", "productName"].includes(problem.field ?? "") ? (
          <Notice tone="error">{problem.message}</Notice>
        ) : null}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <p className="fc-lead">{t("serverSetup.aFewQuestionsThenYouMake")}</p>
          <TextField
            label={t("serverSetup.setUpCode")}
            value={code}
            onChange={setCode}
            hint={t("serverSetup.theServerPrintedItInIts")}
            autoComplete="off"
            error={at("code")}
            required
          />
          {needs.address ? (
            <TextField
              label={t("serverSetup.addressPeopleOpen")}
              value={baseURL}
              onChange={setBaseURL}
              hint={t("serverSetup.theAddressInYourBrowserNow")}
              error={at("baseURL")}
              required
            />
          ) : null}
          {needs.product ? (
            <>
              <h2 className="fc-h2">{t("serverSetup.whatIsThisServerFor")}</h2>
              <FilterChips
                label={t("serverSetup.whatIsThisServerFor")}
                value={startApp}
                onChange={setStartApp}
                options={[
                  { value: "kitchen", label: t("serverSetup.foodCosting") },
                  { value: "shifts", label: t("serverSetup.shiftPlanning") },
                ]}
              />
              <p className="fc-line__sub">
                {startApp === "kitchen" ? t("serverSetup.recipesPricesMenuAndStockShift") : t("serverSetup.rostersOnlyNobodySeesRecipesOr")}
              </p>
            </>
          ) : null}
          {needs.name ? (
            <TextField
              label={t("serverSetup.nameOnTheScreensOptional")}
              value={productName}
              onChange={setProductName}
              hint={t("serverSetup.leaveEmptyFor", { name: startApp === "shifts" ? "Shifty" : "Foodcost" })}
              error={at("productName")}
            />
          ) : null}
          {needs.database ? (
            <>
              <h2 className="fc-h2">{t("serverSetup.database")}</h2>
              <FilterChips
                label={t("serverSetup.database")}
                value={database}
                onChange={setDatabase}
                options={[
                  { value: "sqlite", label: t("serverSetup.sqlite") },
                  { value: "postgres", label: t("serverSetup.postgresql") },
                ]}
              />
              <p className="fc-line__sub">
                {database === "sqlite" ? t("serverSetup.aFileInTheDataFolderNothing") : t("serverSetup.forAServerWithManyBusinesses")}
              </p>
              {database === "postgres" ? (
                <TextField
                  label={t("serverSetup.postgresqlAddress")}
                  value={databaseUrl}
                  onChange={setDatabaseUrl}
                  hint={t("serverSetup.postgresUserPasswordHostDatabase")}
                  autoComplete="off"
                  error={at("databaseUrl")}
                />
              ) : null}
              <p className="fc-line__sub">{t("serverSetup.thisIsChosenOnce")}</p>
            </>
          ) : null}
          <Actions>
            <Button type="submit" disabled={busy}>
              {t("serverSetup.setUpThisServer")}
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
