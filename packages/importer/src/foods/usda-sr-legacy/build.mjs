// Builds this folder's foods.json.gz from the USDA FoodData Central "SR Legacy" CSV download (April 2018, the last release).
// Usage: node packages/importer/src/foods/usda-sr-legacy/build.mjs <folder with the unzipped CSV files>
import { folderArg, usdaList, writeList } from "../build-kit.mjs";

writeList(import.meta.url, usdaList(folderArg(), "sr_legacy_food", "sr_legacy_food.csv"));
