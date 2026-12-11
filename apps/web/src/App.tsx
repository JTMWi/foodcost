import { useCallback, useEffect, useState } from "react";
import { Body, BottomNav, Notice, Screen } from "@foodcost/ui";
import { api, ApiError, type Me } from "./api.ts";
import { Account } from "./screens/Account.tsx";
import { BackupLocationForm, BackupScreen } from "./screens/Backups.tsx";
import { MenuDetail, MenuEditor, MenuList, MenuSettingsForm } from "./screens/Menu.tsx";
import { NewCompany } from "./screens/NewCompany.tsx";
import { IngredientForm, PriceList } from "./screens/Prices.tsx";
import { RecipeDetail, RecipeEditor, RecipeList } from "./screens/Recipes.tsx";
import { SignIn } from "./screens/SignIn.tsx";
import { Join } from "./screens/Join.tsx";
import { TeamScreen } from "./screens/Team.tsx";
import { PasswordPrompt } from "./screens/PasswordPrompt.tsx";
import { UndoBar } from "./undo.tsx";
import { ChangesScreen } from "./screens/Changes.tsx";
import { PasswordScreen, TwoStepScreen } from "./screens/SignInSettings.tsx";
import { SecurityLog } from "./screens/SecurityLog.tsx";
import { ApiTokens } from "./screens/ApiTokens.tsx";
import { StockUse } from "./screens/StockUse.tsx";
import { ImportScreen } from "./screens/Import.tsx";
import { VendorForm, VendorList } from "./screens/Vendors.tsx";
import { PriceChanges } from "./screens/PriceHistory.tsx";
import { NutritionSettingsForm } from "./screens/Nutrition.tsx";
import { BarcodeServicesForm, ScanScreen } from "./screens/Barcodes.tsx";
import { InvoiceHistory, InvoiceImport, InvoiceReaderSettings, SupplierComparison } from "./screens/Invoices.tsx";
import { LocationForm, StockCount, StockSetup, TrackForm } from "./screens/Stock.tsx";

type State =
  | { kind: "loading" }
  | { kind: "offline"; message: string }
  | { kind: "signin"; firstRun: boolean }
  | { kind: "company"; me: Me }
  | { kind: "ready"; me: Me & { activeCompany: NonNullable<Me["activeCompany"]> } };

const NAV = [
  { id: "recipes", label: "Recipes", href: "#recipes" },
  { id: "prices", label: "Prices", href: "#prices" },
  { id: "menu", label: "Menu", href: "#menu" },
  { id: "stock", label: "Stock", href: "#stock" },
  { id: "account", label: "You", href: "#account" },
];

const LAST_COMPANY = "foodcost.company";
const readHash = () => window.location.hash.replace(/^#\/?/, "") || "recipes";

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [path, setPath] = useState(readHash);

  const load = useCallback(async () => {
    try {
      let me = await api<Me>("/me");
      // A new sign-in has no business open yet: open the one used last on this phone, or the first.
      if (!me.activeCompany && me.companies.length) {
        const last = localStorage.getItem(LAST_COMPANY);
        const pick = me.companies.find((c) => c.id === last) ?? me.companies[0]!;
        await api("/auth/organization/set-active", { method: "POST", body: { organizationId: pick.id } });
        me = await api<Me>("/me");
      }
      if (me.activeCompany) {
        try {
          localStorage.setItem(LAST_COMPANY, me.activeCompany.id);
        } catch {
          /* private mode */
        }
      }
      setState(me.activeCompany ? { kind: "ready", me: me as Extract<State, { kind: "ready" }>["me"] } : { kind: "company", me });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        const setup = await api<{ needsFirstUser: boolean }>("/setup").catch(() => ({ needsFirstUser: false }));
        setState({ kind: "signin", firstRun: setup.needsFirstUser });
      } else {
        setState({ kind: "offline", message: e instanceof Error ? e.message : "Something went wrong." });
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const onHash = () => {
      setPath(readHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const go = useCallback((p: string) => {
    window.location.hash = p;
  }, []);

  return <div className="fc-app">{content()}</div>;

  function content() {
    if (state.kind === "loading")
      return (
        <Screen>
          <Body>
            <p>Loading…</p>
          </Body>
        </Screen>
      );
    if (state.kind === "offline")
      return (
        <Screen>
          <Body>
            <Notice tone="error">{state.message}</Notice>
          </Body>
        </Screen>
      );
    // An invitation link works signed in or not: it makes the account or joins with the one signed in.
    if (path.startsWith("join/") && (state.kind === "signin" || state.kind === "company" || state.kind === "ready")) {
      return (
        <Screen>
          <Join id={path.slice(5)} me={state.kind === "signin" ? null : state.me} onDone={() => void load()} />
        </Screen>
      );
    }
    if (state.kind === "signin")
      return (
        <Screen>
          <SignIn firstRun={state.firstRun} onDone={() => void load()} />
        </Screen>
      );
    if (state.kind === "company")
      return (
        <Screen>
          <NewCompany onDone={() => void load()} />
        </Screen>
      );

    const { me } = state;
    const { role, currency } = me.activeCompany;
    const [section = "recipes", id, action] = path.split("/");
    const isNew = id === "new";
    let screen;
    if (section === "prices" && id === "vendors") {
      screen = action ? <VendorForm key={action} id={action === "new" ? null : action} go={go} /> : <VendorList role={role} go={go} />;
    } else if (section === "prices" && id === "nutrition") {
      screen = <NutritionSettingsForm go={go} />;
    } else if (section === "prices" && id === "invoices") {
      screen = action === "history" ? <InvoiceHistory go={go} /> : <InvoiceImport currency={currency} role={role} go={go} />;
    } else if (section === "prices" && id === "suppliers") {
      screen = <SupplierComparison currency={currency} go={go} />;
    } else if (section === "prices" && id === "invoice-readers") {
      screen = <InvoiceReaderSettings go={go} />;
    } else if (section === "prices" && id === "changes") {
      screen = <PriceChanges currency={currency} go={go} />;
    } else if (section === "prices") {
      screen = id ? (
        <IngredientForm key={id} id={isNew ? null : id} currency={currency} role={role} go={go} />
      ) : (
        <PriceList currency={currency} role={role} go={go} />
      );
    } else if (section === "menu") {
      screen =
        id === "settings" ? (
          <MenuSettingsForm go={go} />
        ) : id && (isNew || action === "edit") ? (
          <MenuEditor key={id} id={isNew ? null : id} go={go} />
        ) : id ? (
          <MenuDetail key={id} id={id} currency={currency} role={role} go={go} />
        ) : (
          <MenuList currency={currency} role={role} go={go} />
        );
    } else if (section === "stock") {
      screen =
        id === "scan" ? (
          <ScanScreen role={role} currency={currency} go={go} />
        ) : id === "barcode-services" ? (
          <BarcodeServicesForm go={go} />
        ) : id === "setup" ? (
          <StockSetup go={go} />
        ) : id === "locations" ? (
          <LocationForm key={action ?? "new"} id={!action || action === "new" ? null : action} go={go} />
        ) : id === "items" ? (
          <TrackForm key={action ?? "new"} id={!action || action === "new" ? null : action} go={go} />
        ) : id === "used" ? (
          <StockUse role={role} go={go} />
        ) : (
          <StockCount role={role} go={go} />
        );
    } else if (section === "account" && id === "api-tokens") {
      screen = <ApiTokens />;
    } else if (section === "account" && id === "team") {
      screen = <TeamScreen company={me.activeCompany.name} go={go} />;
    } else if (section === "account" && id === "password") {
      screen = <PasswordScreen go={go} />;
    } else if (section === "account" && id === "two-step") {
      screen = <TwoStepScreen me={me} onChanged={() => void load()} go={go} />;
    } else if (section === "account" && id === "changes") {
      screen = <ChangesScreen role={role} />;
    } else if (section === "account" && id === "security") {
      screen = <SecurityLog />;
    } else if (section === "account" && id === "backups") {
      screen = action ? <BackupLocationForm key={action} id={action === "new" ? null : action} go={go} /> : <BackupScreen go={go} />;
    } else if (section === "account") {
      screen = (
        <Account
          me={me}
          onSignedOut={() => {
            go("recipes");
            void load();
          }}
          onSwitched={() => {
            go("recipes");
            void load();
          }}
        />
      );
    } else if (id === "import") {
      screen = <ImportScreen go={go} />;
    } else if (id && (isNew || action === "edit")) {
      screen = <RecipeEditor key={id} id={isNew ? null : id} go={go} />;
    } else if (id) {
      screen = <RecipeDetail key={id} id={id} currency={currency} role={role} go={go} />;
    } else {
      screen = <RecipeList currency={currency} role={role} go={go} />;
    }

    return (
      <Screen>
        <div className="app-main">{screen}</div>
        <PasswordPrompt />
        <UndoBar />
        <BottomNav items={NAV} current={NAV.some((n) => n.id === section) ? section : "recipes"} onNavigate={go} />
      </Screen>
    );
  }
}
