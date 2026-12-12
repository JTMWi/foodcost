import { StockGroupChips, textsOf, type StockGroupChoice } from "@foodcost/ui";
import en from "./locales/en/app.json";

const t = textsOf("inventory", en);

/** "Stock (food)" and "Inventory (non-food)": which kind of items a screen shows. */
export function GroupChips({
  value,
  onChange,
  both = true,
}: {
  value: StockGroupChoice;
  onChange: (g: StockGroupChoice) => void;
  both?: boolean;
}) {
  return (
    <StockGroupChips
      value={value}
      onChange={onChange}
      both={both}
      words={{ label: t("app.kindOfItems"), all: t("app.everything"), food: t("app.stockFood"), nonfood: t("app.inventoryNonFood") }}
    />
  );
}
