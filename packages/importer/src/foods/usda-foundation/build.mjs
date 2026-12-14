// Builds this folder's foods.json.gz from the USDA FoodData Central "Foundation Foods" CSV download.
// Usage: node packages/importer/src/foods/usda-foundation/build.mjs <folder with the unzipped CSV files> [date of the download's release]
import { folderArg, usdaList, writeList } from "../build-kit.mjs";

writeList(import.meta.url, usdaList(folderArg(), "foundation_food", "foundation_food.csv"), process.argv[3]);
