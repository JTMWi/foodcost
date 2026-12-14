# Food lists built into the app

Each folder here is one list of generic foods with nutrition per 100 g. The app reads whatever folders are here
(`../builtin-foods.ts`), so:

- **To take a list out of the app, delete its folder.** Nothing else names it: the settings screen, the search and the
  tests follow the folders. (A business that only wants to stop using a list switches it off under Prices, Lookup settings.)
- **To add a list**, make a folder with the three files below.

| File | What it is |
| --- | --- |
| `about.json` | Name, the publisher's credit line and licence (both shown on the settings screen), where it comes from, its version, its place in the results (`order`). `"follows": "usda"` marks a list that is part of USDA FoodData Central: it goes with the USDA switch and its ids are USDA's. `note` is shown with every result. |
| `foods.json.gz` | The foods: `id`, `name`, optional `alt` (other names the search finds), `nutrition`, `gramsPerMl`, `gramsPerPiece`. Never allergens (ADR 0028). |
| `build.mjs` | Makes `foods.json.gz` from the publisher's download and writes the number of foods into `about.json`. |

## Where each list comes from

| Folder | Publisher's file | Licence as shown in the app |
| --- | --- | --- |
| `ciqual` | Ciqual 2020 (ANSES), English and French tables, https://zenodo.org/records/4770202 and /4770600 | CC BY 4.0 |
| `swiss` | Swiss Food Composition Database 7.1 (FSVO), https://www.naehrwertdaten.ch/en/downloads/ | Free, also commercially, with the source named |
| `cofid` | CoFID 2021 (Public Health England), https://www.gov.uk/government/publications/composition-of-foods-integrated-dataset-cofid | Open Government Licence v3.0 |
| `usda-foundation` | FoodData Central, Foundation Foods CSV, https://fdc.nal.usda.gov/download-datasets | Public domain (CC0 1.0) |
| `usda-sr-legacy` | FoodData Central, SR Legacy CSV (April 2018, the last release), same page | Public domain (CC0 1.0) |

CoFID: the GOV.UK page gives the Open Government Licence, while a document of the same publisher about its API says
CC BY-NC-SA 4.0 (non-commercial). The list is in the app on the owner's decision of 14 December 2026; if the publisher
ever confirms the stricter reading, delete the `cofid` folder.

## Making a list again

The spreadsheets are turned into CSV first, one file per sheet (LibreOffice does it):

    soffice --headless --convert-to 'csv:Text - txt - csv (StarCalc):44,34,76,1,,0,false,true,false,false,false,-1' --outdir csv <file>

then, from the repository's root:

    node packages/importer/src/foods/ciqual/build.mjs csv
    node packages/importer/src/foods/swiss/build.mjs csv
    node packages/importer/src/foods/cofid/build.mjs csv
    node packages/importer/src/foods/usda-foundation/build.mjs <unzipped Foundation Foods folder> <release date>
    node packages/importer/src/foods/usda-sr-legacy/build.mjs <unzipped SR Legacy folder>

What every build does (`build-kit.mjs`): a food without an energy value is left out; "traces" and "< 0.5" count as 0;
"not known" stays empty; a value that cannot be right (more saturates than fat, more sugars than carbohydrate, more
than 100 g in 100 g) is left out and the rest of the food stays.
