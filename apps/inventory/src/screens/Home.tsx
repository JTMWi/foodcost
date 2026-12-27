import { useEffect, useState } from "react";
import {
  Actions,
  Body,
  Button,
  ButtonLink,
  Figure,
  greeting,
  LinkLine,
  Notice,
  productName,
  ScreenHeader,
  secureConnection,
  textsOf,
  inStockGroup,
  unitShort,
  useStockGroup,
} from "@foodcost/ui";
import { GroupChips } from "../GroupChips.tsx";
import { api, ApiError, countsStock, seesNumbers, setsUpStock, type StockView, type StocktakeHead } from "../api.ts";
import type { Company } from "../App.tsx";
import { dayAndTime, money, packsAndLoose, qty } from "../format.ts";
import { cached, keep } from "../offline.ts";
import { cachedStock, keepStock, useSite } from "../site.ts";
import { SitePicker } from "../SitePicker.tsx";
import { SyncBar } from "./SyncBar.tsx";
import { recipesOn } from "../recipes.ts";
import en from "../locales/en/home.json";

const t = textsOf("inventory", en);

interface Takes {
  open: StocktakeHead | null;
  recent: StocktakeHead[];
}

export function Home({ company, go, person }: { company: Company; go: (path: string) => void; person?: string }) {
  const site = useSite(company);
  const [stock, setStock] = useState<StockView | null>(() => cachedStock(company.id, site.siteId));
  const [takes, setTakes] = useState<Takes | null>(() => cached(company.id, `stocktakes${site.siteId ? `.${site.siteId}` : ""}`));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<StockView>(`/kitchen/stock${site.query}`).then(
      (v) => {
        setStock(v);
        keepStock(company.id, site.siteId, v);
      },
      (e: Error) => {
        if (!(e instanceof ApiError && e.status === 0)) setError(e.message);
      },
    );
    api<Takes>(`/kitchen/stocktakes${site.query}`).then(
      (got) => {
        setTakes(got);
        keep(company.id, `stocktakes${site.siteId ? `.${site.siteId}` : ""}`, got);
      },
      () => {},
    );
  }, [company.id, site.siteId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ stocktake: StocktakeHead }>("/kitchen/stocktakes", {
        method: "POST",
        body: site.siteId ? { siteId: site.siteId } : {},
      });
      go(`take/${r.stocktake.id}`);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 0 ? t("home.startingAStocktakeNeedsSignalOnce") : (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const [group, setGroup] = useStockGroup("inventory");
  const low = stock?.items.filter((i) => i.low && inStockGroup(i.supply, group)) ?? [];
  const finished = takes?.recent.filter((take) => take.status === "finished") ?? [];
  return (
    <>
      <ScreenHeader kicker={stock ? `${company.name}, ${stock.site.name}` : company.name} title={t("home.inventory")} />
      <Body>
        {person ? <p className="fc-muted">{greeting(person, new Date().getHours())}</p> : null}
        <SyncBar />
        <SitePicker
          choice={site}
          onChange={(id) => {
            setStock(cachedStock(company.id, id));
            setTakes(cached(company.id, `stocktakes.${id}`));
          }}
        />
        {!secureConnection() ? <Notice>{t("home.foodcostIsOpenedOverPlainHttp", { product: productName() })}</Notice> : null}
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {!stock ? (
          <p>{t("home.loading")}</p>
        ) : stock.locations.length === 0 ? (
          <>
            <p>{t("home.nobodyHasSetUpWhereYou", { product: productName() })}</p>
            <Actions>
              <ButtonLink href="/#stock" variant="primary">
                {t("home.setUpStockInFoodcost", { product: productName() })}
              </ButtonLink>
            </Actions>
          </>
        ) : (
          <>
            {takes?.open ? (
              <div className="inv-card">
                <p className="inv-card__title">{t("home.aStocktakeIsRunning")}</p>
                <p className="fc-muted">
                  {t("home.started", { startedAt: dayAndTime(takes.open.startedAt) })}
                  {takes.open.note ? `: ${takes.open.note}` : ""}
                </p>
                <Button onClick={() => go(`take/${takes.open!.id}`)}>{t("home.carryOnCounting")}</Button>
              </div>
            ) : countsStock(company.role) ? (
              <div className="inv-card">
                <p className="inv-card__title">{t("home.countEverything")}</p>
                <p className="fc-muted">{t("home.walkTheLocationsInOrderAnd")}</p>
                <Button onClick={() => void start()} disabled={busy}>
                  {busy ? t("home.starting") : t("home.startAStocktake")}
                </Button>
              </div>
            ) : null}

            {stock.valueCents != null ? (
              <Figure
                value={money(stock.valueCents, company.currency)}
                caption={
                  <>
                    {t("home.stockOnHandAtTodayS")}
                    {stock.unpriced ? (
                      <span className="fc-block fc-muted">{t("home.itemsHaveNoPriceAndIsn", { count: stock.unpriced })}</span>
                    ) : null}
                  </>
                }
              />
            ) : null}
            <LinkLine
              href="#orders"
              onOpen={() => go("orders")}
              label={<strong>{t("home.orders")}</strong>}
              sub={t("home.whatToOrderPerSupplierAnd")}
              value=""
            />
            {setsUpStock(company.role) ? (
              <LinkLine
                href="#setup"
                onOpen={() => go("setup")}
                label={<strong>{t("home.setUp")}</strong>}
                sub={t("home.setUpSub")}
                value=""
              />
            ) : null}
            {recipesOn() && (countsStock(company.role) || setsUpStock(company.role)) ? (
              <LinkLine
                href="#plans"
                onOpen={() => go("plans")}
                label={<strong>{t("home.plans")}</strong>}
                sub={t("home.plansSub")}
                value=""
              />
            ) : null}
            {seesNumbers(company.role) ? (
              <LinkLine
                href="#numbers"
                onOpen={() => go("numbers")}
                label={<strong>{t("home.numbers")}</strong>}
                sub={t("home.worthPerPlaceUsageBetweenStocktakes")}
                value=""
              />
            ) : null}

            {countsStock(company.role) ? (
              <div className="inv-quick">
                <Button variant="secondary" onClick={() => go("move/received")}>
                  {t("home.aDeliveryCameIn")}
                </Button>
                <Button variant="secondary" onClick={() => go("move/moved")}>
                  {t("home.moveStock")}
                </Button>
                <Button variant="secondary" onClick={() => go("move/wasted")}>
                  {t("home.throwAway")}
                </Button>
                <Button variant="secondary" onClick={() => go("items")}>
                  {t("home.everythingInStock")}
                </Button>
              </div>
            ) : (
              <Actions>
                <Button variant="secondary" onClick={() => go("items")}>
                  {t("home.everythingInStock")}
                </Button>
              </Actions>
            )}

            <h2 className="fc-h2">{t("home.belowTheMinimum")}</h2>
            <GroupChips
              value={group}
              onChange={setGroup}
              both={!!stock && stock.items.some((i) => i.supply) && stock.items.some((i) => !i.supply)}
            />
            {low.length === 0 ? (
              <p className="fc-muted">{t("home.nothingEverythingIsAtOrAbove")}</p>
            ) : (
              low.map((i) => (
                <LinkLine
                  key={i.id}
                  href={`#item/${i.id}`}
                  onOpen={() => go(`item/${i.id}`)}
                  status="bad"
                  label={<strong>{i.name}</strong>}
                  sub={t("home.keep", { minQty: qty(i.minQty!), unit: unitShort(i.unit) })}
                  value={packsAndLoose(i.total, i.unit, i.packName, i.packSize)}
                />
              ))
            )}

            {finished.length ? (
              <>
                <h2 className="fc-h2">{t("home.earlierStocktakes")}</h2>
                {finished.slice(0, 8).map((take) => (
                  <LinkLine
                    key={take.id}
                    href={`#take/${take.id}/review`}
                    label={dayAndTime(take.endedAt ?? take.startedAt)}
                    sub={take.note ?? undefined}
                    value={t("home.seeWhatChanged")}
                    onOpen={() => go(`take/${take.id}/review`)}
                  />
                ))}
              </>
            ) : null}
          </>
        )}
        <Actions>
          <ButtonLink href="/">{t("home.backToFoodcost", { product: productName() })}</ButtonLink>
        </Actions>
      </Body>
    </>
  );
}
