"use strict";
/* OpenAPI 3.0 description of /api/v1, served at /api/v1/openapi.json and rendered at /api-docs. */
module.exports.buildSpec = function buildSpec({ U }) {
  const S = {};          // schemas
  const ref = (n) => ({ $ref: "#/components/schemas/" + n });
  const obj = (properties, required, example, description) => ({ type: "object", properties, ...(required ? { required } : {}), ...(example ? { example } : {}), ...(description ? { description } : {}) });
  const str = (d, extra) => ({ type: "string", description: d, ...extra });
  const nm = (d, extra) => ({ type: "number", description: d, ...extra });
  const list = (items) => ({ type: "array", items });
  const nul = (o) => ({ ...o, nullable: true });
  const page = (n) => obj({ data: list(ref(n)), total: { type: "integer", description: "Number of matches before paging" }, limit: { type: "integer" }, offset: { type: "integer" } });

  S.Error = obj({ error: str("What went wrong") }, ["error"], { error: "name is required." });
  S.Ingredient = obj({
    id: str("Lower-case name; use it in URLs"), name: str("Display name"), price: nm("Price of one pack"), packSize: nm("Amount in one pack"),
    unit: str("Unit of the pack size", { enum: U }), category: str("Category"), vendor: str("Vendor name"), sku: str("Vendor's article number"),
    group: nul(str("Name of the group it belongs to")), groupId: nul(str("Id of that group")), isDefault: { type: "boolean", description: "True when it is the item its group is costed with" },
    unitPrice: nul(obj({ value: nm("Price per kg, l or each"), per: str("kg, l or each") })),
    nutrition: nul(ref("Nutrition")),
    allergens: nul(ref("IngredientAllergens")),
  }, null, { id: "tomato roma", name: "Tomato Roma", price: 2, packSize: 1, unit: "kg", category: "Vegetables", vendor: "Metro", sku: "TR-1", group: "Tomato", groupId: "g1a2b3c4d5e6", isDefault: true, unitPrice: { value: 2, per: "kg" } },
  "Cooks only receive id, name, category, group, groupId and isDefault. Prices, vendors and SKUs are hidden from them.");
  S.IngredientInput = obj({
    name: str("Required"), price: nm("Price of one pack, above 0"), packSize: nm("Above 0"), unit: str("One of the supported units", { enum: U }),
    category: str("Optional"), vendor: str("Optional. A new vendor is added to the vendor list."), sku: str("Optional"),
    group: nul(str("Group name. Created when new. null or \"\" removes the ingredient from its group.")), isDefault: { type: "boolean", description: "Make this the item its group is costed with" },
    nutrition: nul(ref("Nutrition")),
    allergens: nul(ref("IngredientAllergens")),
  }, ["name", "price", "packSize", "unit"], { name: "Tomato Roma", price: 2, packSize: 1, unit: "kg", category: "Vegetables", vendor: "Metro", sku: "TR-1", group: "Tomato", isDefault: true });
  S.IngredientAllergens = obj({ contains: list(str("An allergen key from GET /allergens")), mayContain: list(str("Allergen keys. Anything also in contains is dropped")), dietary: list(str("vegetarian or vegan. vegan implies vegetarian")) },
    null, { contains: ["gluten"], mayContain: ["nuts"], dietary: ["vegetarian"] }, "Reviewed allergen information of an ingredient. null means nobody has reviewed it: such an ingredient is reported as unknown, never as free. An empty contains list with a body means reviewed, no allergens.");
  S.AllergenKey = obj({ key: str(), name: str() });
  S.AllergenList = obj({ allergens: list(ref("AllergenKey")), dietary: list(ref("AllergenKey")) });
  S.AllergenResult = obj({ recipeId: str(), menuItemId: str(), name: str(), contains: list(ref("AllergenKey")), mayContain: list(ref("AllergenKey")), unknownIngredients: list(str("Ingredients with no allergen information")), dietary: obj({ vegetarian: nul({ type: "boolean" }), vegan: nul({ type: "boolean" }) }) });
  S.AllergenSheet = obj({ of: str(), freeFrom: list(str()), diet: nul(str()), data: list(ref("AllergenResult")), hiddenBecauseIngredientDataIsMissing: { type: "integer" } });
  S.Nutrition = obj({
    per: str("Always 100 g"), energyKcal: nul(nm("kcal, 0 to 1000")), fat: nul(nm("g, 0 to 100")), saturates: nul(nm("g, not more than fat")), carbohydrate: nul(nm("g")), sugars: nul(nm("g, not more than carbohydrate")),
    fibre: nul(nm("g")), protein: nul(nm("g")), salt: nul(nm("g")), gramsPerMl: nul(nm("Grams in 1 ml, above 0 and at most 25. Lets recipe lines in cups, spoons or litres count.")),
    gramsPerPiece: nul(nm("Grams in one piece. Lets \"each\" lines count.")), source: nul(obj({ name: str(), database: str("usda, off or empty"), id: str() })),
  }, null, { per: "100 g", energyKcal: 364, fat: 1, saturates: 0.2, carbohydrate: 76, sugars: 0.3, fibre: 2.7, protein: 10, salt: 0.01, gramsPerMl: 0.53, gramsPerPiece: null, source: { name: "Wheat flour", database: "usda", id: "790018" } },
    "Values per 100 g of the ingredient. Send null (or leave nutrition out of a PUT/PATCH) to keep or clear it: null clears, omitting keeps.");
  S.NutritionTotals = obj({
    total: nul(obj({ energyKcal: nul(nm()), fat: nul(nm()), saturates: nul(nm()), carbohydrate: nul(nm()), sugars: nul(nm()), fibre: nul(nm()), protein: nul(nm()), salt: nul(nm()) })), perServing: nul(obj({ energyKcal: nul(nm()), fat: nul(nm()), saturates: nul(nm()), carbohydrate: nul(nm()), sugars: nul(nm()), fibre: nul(nm()), protein: nul(nm()), salt: nul(nm()) }), ),
    complete: { type: "boolean", description: "True when every line had nutrition data" }, partial: list(str("Fields where some counted ingredient has no value, so the total is too low")),
    lines: { type: "integer" }, linesWithData: { type: "integer" }, missing: list(obj({ ingredient: str(), reason: str("no nutrition data, needs grams per ml, needs grams per piece or unknown unit") })),
    recipeId: str(), menuItemId: str(), name: str(), servings: nm(), targetServings: nm(), per: str("serving or portion"),
  }, null, null, "Energy in kcal, everything else in grams. perServing is for one serving of a recipe, or one portion of a menu item.");
  S.NutritionResult = obj({ source: str("usda or off", { enum: ["usda", "off"] }), id: str(), name: str(), brand: str(), type: str(), nutrition: obj({ kcal: nul(nm()), fat: nul(nm()), sat: nul(nm()), carb: nul(nm()), sugar: nul(nm()), fiber: nul(nm()), protein: nul(nm()), salt: nul(nm()) }), gml: nm(), note: str() });
  S.NutritionSearch = obj({ data: list(ref("NutritionResult")), errors: list(obj({ source: str(), error: str() })) });
  S.NutritionDetail = obj({ gml: nul(nm()), ge: nul(nm()), note: str() });
  S.NutritionSettings = obj({ usda: obj({ enabled: { type: "boolean" }, key: str("Masked"), keySet: { type: "boolean" }, usingDemoKey: { type: "boolean" } }), off: obj({ enabled: { type: "boolean" } }), editable: { type: "boolean" } });
  const ILine = obj({ text: str("The line as written in the source"), q: { description: "Quantity, or empty when the source gave none" }, u: str("Unit (one of the app's units)"), n: str("Ingredient name: an existing price-list entry when matched, otherwise the name a new entry would get"), create: { type: "boolean", description: "True when n isn't in the price list yet" }, match: str("exact, close or none", { enum: ["exact", "close", "none"] }), candidates: list(obj({ name: str(), kind: str("ingredient or group"), score: nm() })), note: str(), approx: { type: "boolean" }, noQty: { type: "boolean" } });
  S.ImportDraft = obj({ ref: str("Mealie recipe id, or the page address"), type: str("mealie or url", { enum: ["mealie", "url"] }), url: str(), name: str(), servings: nul(nm()), servingsGuessed: { type: "boolean" }, lines: list(ILine), steps: list(str()), nutrition: nul(obj({ kcal: nul(nm()), fat: nul(nm()), sat: nul(nm()), carb: nul(nm()), sugar: nul(nm()), fiber: nul(nm()), protein: nul(nm()), salt: nul(nm()) }, null, null, "What the source states per serving")), images: list(obj({ id: str("Picture id, shown with GET /images/{id}"), from: str() })), image: nul(str("The chosen picture, when there was only one")), needsImage: { type: "boolean", description: "True when there are several pictures and none is chosen" }, alreadyImported: str("Name of an earlier recipe imported from the same source") });
  S.ImportSettings = obj({ mealie: obj({ url: str(), token: str("Masked"), tokenSet: { type: "boolean" }, configured: { type: "boolean" } }), editable: { type: "boolean" } });
  S.ImportTest = obj({ ok: { type: "boolean" }, version: str(), user: str(), error: str(), ms: nm("Milliseconds the call took") });
  S.ImportForgot = obj({ forgotten: { type: "integer" } });
  S.ConnectionTest = obj({ ok: { type: "boolean" }, ms: nm("Milliseconds the call took"), error: str("Why it failed"), source: str(), found: { type: "boolean" }, note: str() });
  S.ImportList = obj({ total: { type: "integer" }, data: list(obj({ id: str(), slug: str(), name: str(), tags: list(str()), categories: list(str()), imported: { type: "boolean" } })) });
  S.ImportPreview = obj({ drafts: list(ref("ImportDraft")), errors: list(obj({ ref: str(), error: str() })) });
  S.ImportResult = obj({ recipes: list(obj({ id: str(), name: str(), lines: { type: "integer" } })), newIngredients: list(str()), nutritionFilled: list(obj({ ingredient: str(), from: str(), database: str() })), nutritionMissing: list(str()) });
  S.Group = obj({ id: str("Group id"), name: str("Group name"), defaultIngredient: str("Ingredient id that group lines are costed with"), members: list(str("Ingredient id")) }, null,
    { id: "g1a2b3c4d5e6", name: "Tomato", defaultIngredient: "tomato roma", members: ["tomato cherry", "tomato roma"] },
    "A line that names the group (for example \"Tomato\") is costed with the default ingredient.");
  S.GroupInput = obj({ name: str("Group name. It can't be an ingredient name."), members: list(str("Ingredient ids")), defaultIngredient: str("Must be one of the members. Optional: the first member is used.") }, ["name", "members"],
    { name: "Tomato", members: ["tomato roma", "tomato cherry"], defaultIngredient: "tomato roma" });
  S.Vendor = obj({ id: str("Lower-case name"), name: str("Name"), contact: str("Contact details"), ingredientCount: { type: "integer" } }, null, { id: "metro", name: "Metro", contact: "orders@metro.example", ingredientCount: 12 });
  S.VendorInput = obj({ name: str("Required"), contact: str("Optional") }, ["name"], { name: "Metro", contact: "orders@metro.example" });
  S.RecipeLine = obj({ ingredient: str("Ingredient or group name. Not used on a sub-recipe line"), quantity: nm("Above 0. On a sub-recipe line: servings of that recipe"), unit: str("Unit. Not used on a sub-recipe line", { enum: U }), yieldPercent: nm("Optional, above 0 and at most 100: the usable share of the purchased amount (80 = 20% lost in trimming or cooking). The cost is the used amount divided by this."), recipeId: str("Makes this line a sub-recipe: the id of another recipe (never itself or one that uses it). Give recipeId and quantity only") }, ["quantity"], { ingredient: "Tomato", quantity: 800, unit: "g", yieldPercent: 85 });
  S.Step = obj({ text: str("What to do"), imageId: nul(str("Picture id from POST /images")) }, ["text"], { text: "Simmer for 20 minutes.", imageId: null });
  S.Recipe = obj({
    id: str("Recipe id"), name: str("Name"), servings: nm("How many servings the quantities make"), items: list(ref("RecipeLine")), steps: list(ref("Step")),
    photos: list(str("Picture id")), updatedAt: nul({ type: "integer", description: "Milliseconds since 1970" }),
  }, null, { id: "r1a2b3c4d5e6", name: "Tomato sauce", servings: 4, items: [{ ingredient: "Tomato", quantity: 800, unit: "g" }], steps: [{ text: "Simmer for 20 minutes.", imageId: null }], photos: [], updatedAt: 1765000000000 });
  S.RecipeInput = obj({ name: str("Required"), servings: nm("Above 0. Default 4."), items: list(ref("RecipeLine")), steps: list(ref("Step")), photos: list(str("Picture ids, at most 12; the first is the main photo")) },
    ["name", "items"], { name: "Tomato sauce", servings: 4, items: [{ ingredient: "Tomato", quantity: 800, unit: "g" }], steps: [{ text: "Simmer for 20 minutes." }] });
  S.CostLine = obj({
    ingredient: str("As written on the line"), group: nul(str("Group name when the line names a group")), costedWith: nul(str("Ingredient the cost comes from")), vendor: nul(str("Its vendor")),
    quantity: nm("Quantity (scaled)"), unit: str("Unit"), cost: nul(nm("Cost of the line")), note: nul(str("Why there is no cost: no price, units differ, no quantity")),
  });
  S.RecipeCost = obj({
    recipeId: str(), name: str(), servings: nul(nm("Servings the recipe makes")), targetServings: nm("Servings the cost is scaled to"), factor: nm("targetServings / servings"),
    lines: list(ref("CostLine")), totalCost: nm("For targetServings"), costPerServing: nm(), incomplete: { type: "boolean", description: "True when a line has no usable price" },
  });
  S.Component = obj({
    type: str("ingredient or recipe", { enum: ["ingredient", "recipe"] }), ingredient: str("For type ingredient: ingredient or group name"), unit: str("For type ingredient", { enum: U }),
    recipeId: str("For type recipe"), quantity: nm("Above 0. For a recipe: number of servings used"),
  }, ["type", "quantity"], { type: "ingredient", ingredient: "Tomato", quantity: 150, unit: "g" });
  S.MenuItem = obj({
    id: str(), name: str(), category: str(), netPrice: nul(nm("Price excluding VAT")), grossPrice: nul(nm("Price including VAT")), vatPercent: nul(nm("null means the default VAT")),
    targetFoodCostPercent: nul(nm("null means the default target")), components: list(ref("Component")), updatedAt: nul({ type: "integer" }),
  }, null, { id: "m1a2b3c4d5e6", name: "Pasta pomodoro", category: "Mains", netPrice: 9.43, grossPrice: 10, vatPercent: 6, targetFoodCostPercent: null, components: [{ type: "ingredient", ingredient: "Tomato", quantity: 150, unit: "g" }], updatedAt: 1765000000000 });
  S.MenuItemInput = obj({
    name: str("Required"), category: str("Optional"), netPrice: nul(nm("Give netPrice or grossPrice. The other is calculated from the VAT. netPrice wins if both are given.")), grossPrice: nul(nm()),
    vatPercent: nul(nm("Optional; the default applies when empty")), targetFoodCostPercent: nul(nm("Above 0 and below 100. Optional.")), components: list(ref("Component")),
  }, ["name", "components"], { name: "Pasta pomodoro", category: "Mains", grossPrice: 10, vatPercent: 6, components: [{ type: "ingredient", ingredient: "Tomato", quantity: 150, unit: "g" }] });
  S.MenuItemCost = obj({
    id: str(), name: str(), components: list(obj({ type: str(), ingredient: str(), recipeId: str(), recipe: nul(str()), quantity: nm(), unit: str(), cost: nul(nm()), note: nul(str()), costedWith: nul(str()), group: nul(str()), vendor: nul(str()) })),
    totalCost: nul(nm("Food cost of one portion")), netPrice: nul(nm()), grossPrice: nul(nm()), vatPercent: nm("The VAT that applies"), foodCostPercent: nul(nm("totalCost / netPrice x 100")),
    margin: nul(nm("netPrice - totalCost")), targetPercent: nul(nm("The target that applies")), suggestedNetPrice: nul(nm("Price that meets the target")), suggestedGrossPrice: nul(nm()),
    meetsTarget: nul({ type: "boolean" }), incomplete: { type: "boolean" },
  });
  S.MenuSettings = obj({ defaultVatPercent: nm("0 to 1000"), defaultTargetFoodCostPercent: nm("Above 0 and below 100") }, null, { defaultVatPercent: 6, defaultTargetFoodCostPercent: 30 });
  S.CostRequest = obj({ items: list(obj({ ingredient: str(), quantity: nm(), unit: str("", { enum: U }) }, ["ingredient", "quantity", "unit"])), servings: nm("Optional: also returns costPerServing") }, ["items"],
    { items: [{ ingredient: "Tomato", quantity: 800, unit: "g" }, { ingredient: "Olive oil", quantity: 2, unit: "tbsp" }], servings: 4 });
  S.PricePoint = obj({ at: nul({ type: "integer", description: "Time in ms since 1970; null = before the change log started" }), price: nm("Price of one pack"), packSize: nm("Pack size"), unit: str(), vendor: str(), unitPrice: nul(obj({ value: nm(), per: str("kg, l or each") })), changedBy: nul(str()), source: nul(str("ui, api, import, undo")) });
  S.PriceHistory = obj({ ingredient: str(), id: str(), points: list(ref("PricePoint")) });
  S.PriceChange = obj({ ingredient: str(), id: str(), from: nul(ref("PricePoint")), to: ref("PricePoint"), percent: nul(nm("Change of the price per kg, l or each, in percent")), firstChange: { type: "integer" }, lastChange: { type: "integer" }, isNew: { type: "boolean" } });
  S.PriceChanges = obj({ days: { type: "integer" }, data: list(ref("PriceChange")) });
  S.PriceAlerts = obj({ thresholdPercent: nm(), windowDays: { type: "integer" }, ingredients: list(ref("PriceChange")), recipes: list(obj({ id: str(), name: str(), ingredients: list(str()) })), menuItems: list(obj({ id: str(), name: str(), ingredients: list(str()) })) });
  S.CostTrend = obj({ name: str(), days: { type: "integer" }, points: list(obj({ at: { type: "integer" }, cost: nul(nm("Cost per serving (recipes) or per portion (menu items)")), foodCostPercent: nul(nm("Menu items only")), incomplete: { type: "boolean" } })), movedMost: nul(obj({ ingredient: str(), change: nm("Change in cost per serving") })), movers: list(obj({ ingredient: str(), change: nm() })) });
  S.PriceThreshold = obj({ percent: nm("Alert when a price rose by this many percent or more"), thresholdPercent: nm("(answer)") });
  const delta = () => obj({ old: nul(nm()), new: nul(nm()), change: nul(nm()), percent: nul(nm("Change in percent")) });
  S.InvoiceLine = obj({ i: { type: "integer" }, raw: str("The line as read"), description: str(), sku: str("Article number as printed"), quantity: nul(nm()), quantityUnit: str(), invoiceUnitPrice: nm("Unit price as printed"), invoiceTotal: nul(nm()), match: obj({ via: str("sku, memory, name or none"), ingredient: str("Matched ingredient, or empty"), score: nm(), candidates: list(str()) }), suggestedName: str("Name to use for a new ingredient"), create: { type: "boolean" }, old: nul(obj({ price: nm(), packSize: nm(), unit: str(), unitPrice: nul(obj({ value: nm(), per: str() })) })), new: obj({ price: nm("Price of one pack"), packSize: nm(), unit: str(), from: str("quantity unit, description or assumed"), assumed: { type: "boolean" } }) });
  S.SupplierPrices = obj({ invoices: { type: "integer", description: "Applied invoices that carried a supplier name and were scanned" }, data: list(obj({ ingredient: str(), per: str("kg, l or each"), spreadPercent: { type: "number", description: "Dearest supplier against the cheapest, in percent" }, suppliers: list(obj({ vendor: str(), unitPrice: { type: "number", description: "Per kg, litre or piece, as last invoiced" }, price: { type: "number" }, packSize: { type: "number" }, unit: str(), at: { type: "integer" }, invoiceId: str(), cheapest: { type: "boolean" } })), current: obj({ vendor: str(), unitPrice: { type: "object" } }) })) });
  S.InvoicePreview = obj({ id: str("Pass this to /invoices/apply"), file: obj({ name: str(), mime: str(), size: { type: "integer" } }), reader: str("builtin, tesseract or ai: the reader that was used"), vendor: str(), date: str(), number: str(), lines: list(ref("InvoiceLine")), warnings: list(str()), duplicates: list(str("Ingredients matched by more than one line")) });
  S.InvoiceApplyInput = obj({ id: str("From the preview (optional; keeps the file with the import)"), vendor: str("Set on every updated ingredient"), dryRun: { type: "boolean", description: "Only work out the effect; change nothing" }, lines: list(obj({ ingredient: str("Ingredient name (an existing one, or a new one with create: true)"), create: { type: "boolean" }, price: nm("Price of one pack"), packSize: nm(), unit: str(), sku: str(), description: str("Saved so the next invoice from this supplier matches the same way"), skip: { type: "boolean" } }, ["ingredient", "price", "packSize", "unit"])) }, ["lines"]);
  S.InvoiceImpact = obj({ invoiceId: str(), dryRun: { type: "boolean" }, summary: obj({ ingredients: { type: "integer" }, newIngredients: { type: "integer" }, recipes: { type: "integer" }, menuItems: { type: "integer" }, recipesCostUp: { type: "integer" }, recipesCostDown: { type: "integer" }, menuItemsMarginDown: { type: "integer" }, menuItemsMarginUp: { type: "integer" } }), ingredients: list(obj({ id: str(), name: str(), created: { type: "boolean" }, old: nul(obj({ price: nm(), packSize: nm(), unit: str() })), new: obj({ price: nm(), packSize: nm(), unit: str() }), unitChange: nul(delta()) })), recipes: list(obj({ id: str(), name: str(), ingredients: list(str()), costPerServing: delta(), incomplete: obj({ old: { type: "boolean" }, new: { type: "boolean" } }) })), menuItems: list(obj({ id: str(), name: str(), category: str(), ingredients: list(str()), netPrice: nul(nm()), cost: delta(), margin: delta(), marginPercent: delta(), foodCostPercent: delta(), incomplete: obj({ old: { type: "boolean" }, new: { type: "boolean" } }) })) }, undefined, undefined, "Cost and margin before and after. Lower cost / higher margin is good news, higher cost / lower margin bad news (the web app colours them green and red).");
  S.InvoiceList = obj({ data: list(obj({ id: str(), at: { type: "integer" }, user: str(), vendor: str(), filename: str(), size: { type: "integer" }, reader: str(), lines: { type: "integer" }, summary: obj({}) })) });
  S.InvoiceReaders = obj({ data: list(obj({ id: str(), name: str(), available: { type: "boolean" }, note: str() })) });
  S.InvoiceSettings = obj({ editable: { type: "boolean" }, readers: list(obj({ id: str(), name: str(), available: { type: "boolean" }, note: str() })), ocr: obj({ enabled: { type: "boolean" }, fromEnvironment: { type: "boolean" }, installed: { type: "boolean" }, installing: { type: "boolean" }, error: str() }), ai: obj({ provider: str(), model: str(), keySet: { type: "boolean" }, keyHint: str(), providers: list(obj({ id: str(), name: str(), defaultModel: str(), pdf: { type: "boolean" } })) }) });
  S.Me = obj({ id: str(), username: str(), name: str(), role: str("admin, manager, cook or viewer"), scope: str("read or write: what the token may do"), token: nul(str("Name of the token used")) });

  const P = {};
  const pathParam = (name, d) => ({ name, in: "path", required: true, schema: { type: "string" }, description: d });
  const qp = (name, d, schema) => ({ name, in: "query", required: false, schema: schema || { type: "string" }, description: d });
  const paging = [qp("limit", "Items per page, 1 to 200 (default 50)", { type: "integer" }), qp("offset", "Items to skip (default 0)", { type: "integer" })];
  const json = (n, arr) => ({ "application/json": { schema: arr ? list(ref(n)) : ref(n) } });
  const body = (n, d) => ({ required: true, description: d, content: { "application/json": { schema: ref(n) } } });
  const R = (code, d, n) => ({ [code]: { description: d, ...(n ? { content: json(n) } : {}) } });
  const common = { 401: { description: "Missing, invalid, expired or revoked token", content: json("Error") }, 403: { description: "Your role or token scope doesn't allow this", content: json("Error") } };
  function op(method, path, tag, summary, o = {}) {
    P[path] = P[path] || {};
    const responses = { ...(o.responses || {}), ...common };
    if (o.notFound) responses[404] = { description: "Not found", content: json("Error") };
    if (o.bad !== false && ["post", "put", "patch"].includes(method)) responses[400] = { description: "Invalid input", content: json("Error") };
    if (o.conflict) responses[409] = { description: o.conflict, content: json("Error") };
    P[path][method] = {
      tags: [tag], summary, ...(o.description ? { description: o.description } : {}), ...(o.params ? { parameters: o.params } : {}),
      ...(o.body ? { requestBody: o.body } : {}), responses, ...(o.roles ? { "x-roles": o.roles } : {}),
    };
  }
  const ID = pathParam("id", "Id");
  const ALLR = "admin, manager, cook, viewer", MG = "admin, manager", NC = "admin, manager, viewer";
  const refsParam = qp("updateReferences", "When the name changes, also rename it in recipes and menu items (default true). Use false to leave them.", { type: "boolean" });

  op("get", "/me", "Account", "Who am I", { responses: R(200, "The signed-in user and what the token may do", "Me"), roles: ALLR });

  op("get", "/ingredients", "Ingredients", "List ingredients", {
    params: [qp("q", "Search in name and SKU"), qp("vendor", "Vendor name, or - for none"), qp("category", "Category"), qp("group", "Group name, or - for none"), qp("sort", "name (default), vendor, category or price (cheapest first)", { type: "string", enum: ["name", "vendor", "category", "price"] }), ...paging],
    responses: R(200, "A page of ingredients", "IngredientPage"), roles: ALLR,
  });
  op("post", "/ingredients", "Ingredients", "Add an ingredient", { body: body("IngredientInput"), responses: R(201, "Created", "Ingredient"), conflict: "An ingredient or group with that name exists", roles: MG });
  op("post", "/ingredients/bulk", "Ingredients", "Add or update many ingredients", {
    description: "Up to 1000 ingredients. An ingredient whose name exists is updated with the fields you send; others are created. Not atomic: valid items are saved and the failures are listed.",
    body: { required: true, content: { "application/json": { schema: obj({ ingredients: list(ref("IngredientInput")) }, ["ingredients"]) } } },
    responses: R(200, "Result", "BulkResult"), roles: MG,
  });
  op("get", "/ingredients/{id}", "Ingredients", "Get an ingredient", { params: [pathParam("id", "Ingredient id (its lower-case name, URL-encoded)")], responses: R(200, "The ingredient", "Ingredient"), notFound: true, roles: ALLR });
  op("put", "/ingredients/{id}", "Ingredients", "Replace an ingredient", {
    description: "Replaces all fields (omitted optional fields are cleared). If nothing has this id, it is created; name must then match the id.",
    params: [pathParam("id", "Ingredient id"), refsParam], body: body("IngredientInput"), responses: { ...R(200, "Replaced", "Ingredient"), ...R(201, "Created", "Ingredient") }, conflict: "The new name is taken", roles: MG,
  });
  op("patch", "/ingredients/{id}", "Ingredients", "Change some fields of an ingredient", { params: [pathParam("id", "Ingredient id"), refsParam], body: body("IngredientInput", "Only the fields you want to change"), responses: R(200, "Updated", "Ingredient"), notFound: true, conflict: "The new name is taken", roles: MG });
  op("delete", "/ingredients/{id}", "Ingredients", "Delete an ingredient", { params: [pathParam("id", "Ingredient id")], responses: R(204, "Deleted"), notFound: true, roles: MG });

  op("get", "/groups", "Groups", "List groups", { params: [qp("q", "Search in the name"), ...paging], responses: R(200, "A page of groups", "GroupPage"), roles: ALLR });
  op("post", "/groups", "Groups", "Create a group from existing ingredients", { body: body("GroupInput"), responses: R(201, "Created", "Group"), conflict: "The name is taken", roles: MG });
  op("get", "/groups/{id}", "Groups", "Get a group", { params: [pathParam("id", "Group id")], responses: R(200, "The group", "Group"), notFound: true, roles: ALLR });
  op("put", "/groups/{id}", "Groups", "Replace a group", { description: "members replaces the member list; ingredients not listed leave the group.", params: [pathParam("id", "Group id"), refsParam], body: body("GroupInput"), responses: R(200, "Updated", "Group"), notFound: true, conflict: "The name is taken", roles: MG });
  op("patch", "/groups/{id}", "Groups", "Rename a group or change its default", { params: [pathParam("id", "Group id"), refsParam], body: body("GroupInput", "Only the fields you want to change"), responses: R(200, "Updated", "Group"), notFound: true, conflict: "The name is taken", roles: MG });
  op("delete", "/groups/{id}", "Groups", "Delete a group (its ingredients stay)", { params: [pathParam("id", "Group id")], responses: R(204, "Deleted"), notFound: true, roles: MG });
  op("post", "/groups/{id}/apply", "Groups", "Use the group in recipes and menu items", {
    description: "Replaces the names of the group's members in all recipes and menu items by the group name, so those lines follow the default.",
    params: [pathParam("id", "Group id")], responses: R(200, "How many lines changed", "ApplyResult"), notFound: true, roles: MG,
  });

  op("get", "/vendors", "Vendors", "List vendors", { params: [qp("q", "Search in the name"), ...paging], responses: R(200, "A page of vendors", "VendorPage"), roles: NC });
  op("post", "/vendors", "Vendors", "Add a vendor", { body: body("VendorInput"), responses: R(201, "Created", "Vendor"), conflict: "A vendor with that name exists", roles: MG });
  op("get", "/vendors/{id}", "Vendors", "Get a vendor", { params: [pathParam("id", "Vendor id (its lower-case name)")], responses: R(200, "The vendor", "Vendor"), notFound: true, roles: NC });
  op("put", "/vendors/{id}", "Vendors", "Replace a vendor", { description: "Renaming also renames the vendor on its ingredients.", params: [pathParam("id", "Vendor id")], body: body("VendorInput"), responses: R(200, "Updated", "Vendor"), notFound: true, conflict: "The name is taken", roles: MG });
  op("patch", "/vendors/{id}", "Vendors", "Change a vendor", { params: [pathParam("id", "Vendor id")], body: body("VendorInput", "Only the fields you want to change"), responses: R(200, "Updated", "Vendor"), notFound: true, conflict: "The name is taken", roles: MG });
  op("delete", "/vendors/{id}", "Vendors", "Delete a vendor (ingredients keep existing, with no vendor)", { params: [pathParam("id", "Vendor id")], responses: R(204, "Deleted"), notFound: true, roles: MG });

  op("get", "/recipes", "Recipes", "List recipes", { params: [qp("q", "Search in the name"), qp("ingredient", "Only recipes that use this ingredient or group name"), ...paging], responses: R(200, "A page of recipes", "RecipePage"), roles: ALLR });
  op("post", "/recipes", "Recipes", "Add a recipe", { body: body("RecipeInput"), responses: R(201, "Created", "Recipe"), roles: "admin, manager, cook" });
  op("get", "/recipes/{id}", "Recipes", "Get a recipe", { params: [pathParam("id", "Recipe id")], responses: R(200, "The recipe", "Recipe"), notFound: true, roles: ALLR });
  op("put", "/recipes/{id}", "Recipes", "Replace a recipe", { description: "Replaces name, servings, items, steps and photos. If no recipe has this id, one is created with it.", params: [pathParam("id", "Recipe id")], body: body("RecipeInput"), responses: { ...R(200, "Replaced", "Recipe"), ...R(201, "Created", "Recipe") }, roles: "admin, manager, cook" });
  op("patch", "/recipes/{id}", "Recipes", "Change some parts of a recipe", { params: [pathParam("id", "Recipe id")], body: body("RecipeInput", "Only the fields you want to change"), responses: R(200, "Updated", "Recipe"), notFound: true, roles: "admin, manager, cook" });
  op("delete", "/recipes/{id}", "Recipes", "Delete a recipe", { params: [pathParam("id", "Recipe id")], responses: R(204, "Deleted"), notFound: true, roles: MG });
  op("get", "/recipes/{id}/cost", "Recipes", "Cost of a recipe", {
    description: "Costs every line with the current prices. A line that names a group uses the group's default. Not available to cooks.",
    params: [pathParam("id", "Recipe id"), qp("servings", "Scale the cost to this many servings (default: the recipe's own)", { type: "number" })], responses: R(200, "The cost", "RecipeCost"), notFound: true, roles: NC,
  });

  op("get", "/ingredients/{id}/price-history", "Prices", "Price history of an ingredient", { description: "Every price the ingredient has had, oldest first, from the change log. unitPrice is per kg, l or each so a change of pack size compares fairly. Not available to cooks.", params: [pathParam("id", "Ingredient id")], responses: R(200, "The series", "PriceHistory"), notFound: true, roles: NC });
  op("get", "/price-changes", "Prices", "Ingredients whose price changed", { description: "Ingredients whose price changed in the last N days, biggest change first. Not available to cooks.", params: [qp("days", "Period in days (default 30)", { type: "integer" }), qp("minPercent", "Only ingredients that rose by at least this many percent", { type: "number" })], responses: R(200, "The changes", "PriceChanges"), roles: NC });
  op("get", "/price-alerts", "Prices", "Price-rise alerts", { description: "Ingredients that rose by the alert threshold (default 10%) or more in the last 30 days, and the recipes and menu items that use them. Not available to cooks.", responses: R(200, "The alerts", "PriceAlerts"), roles: NC });
  op("put", "/price-alerts/threshold", "Prices", "Set the alert threshold", { body: body("PriceThreshold"), responses: R(200, "Saved", "PriceThreshold"), roles: "admin" });

  const IVC = "Invoices";
  op("get", "/invoices/readers", IVC, "Which readers can be chosen", { description: "builtin (CSV, Excel and PDFs with text), tesseract (photos and scans, read on the server; needs to be switched on by an admin) and ai (photos and PDFs sent to Anthropic or OpenAI with the admin's own key).", responses: R(200, "The readers", "InvoiceReaders"), roles: MG });
  op("post", "/invoices/preview", IVC, "Read an invoice or delivery note (nothing is saved)", { description: "Send the file as the raw request body (PDF, JPEG, PNG, WebP, CSV or XLSX, up to 12 MB). Query: reader (builtin, tesseract or ai), filename, vendor. Returns the lines matched to the price list (by article number, an earlier import, or name) with the price per pack each would get. CSV and Excel are always read by the built-in reader.", params: [qp("reader", "builtin, tesseract or ai (default builtin)"), qp("filename", "Original file name"), qp("vendor", "Supplier name")], body: { required: true, content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } }, responses: R(200, "The lines", "InvoicePreview"), roles: MG });
  op("post", "/invoices/apply", IVC, "Update prices from the checked lines", { description: "Writes the prices in one change-log batch (source invoice, so one undo restores them) and returns what changed: ingredients, recipes (cost per serving before and after) and menu items (cost and margin, as an amount and a percentage). With dryRun true nothing is changed and only the effect is returned. The import can be applied once.", body: body("InvoiceApplyInput"), responses: R(200, "The effect of the new prices", "InvoiceImpact"), notFound: true, conflict: "Already applied, or a group name was used", roles: MG });
  op("get", "/invoices", IVC, "Earlier imports", { responses: R(200, "Up to 100 imports, newest first", "InvoiceList"), roles: MG });
  op("get", "/invoices/suppliers", IVC, "Price per supplier", { description: "For each ingredient, the price per kg, litre or piece each supplier last charged on an applied invoice (invoices applied before this feature carry no prices), cheapest first. Only ingredients priced by two or more suppliers, unless all=1.", params: [qp("all", "1 also lists ingredients with one supplier")], responses: R(200, "Ingredients, widest price gap first", "SupplierPrices"), roles: MG });
  op("get", "/invoices/{id}", IVC, "What an earlier import changed", { params: [pathParam("id", "Import id")], responses: R(200, "The effect, as it was when applied", "InvoiceImpact"), notFound: true, roles: MG });
  op("get", "/invoices/{id}/file", IVC, "Download the original file", { params: [pathParam("id", "Import id")], responses: { 200: { description: "The file" } }, notFound: true, roles: MG });
  op("get", "/invoices/settings", IVC, "Reader settings", { responses: R(200, "Settings; the AI key is never returned", "InvoiceSettings"), roles: MG });
  op("put", "/invoices/settings", IVC, "Change reader settings", { description: "ocr: true installs Tesseract (tesseract.js and English and Dutch data, into the data folder), false removes it. ai: { provider, model, key } or { clear: true }. The key is stored encrypted.", body: { required: true, content: { "application/json": { schema: obj({ ocr: { type: "boolean" }, ai: obj({ provider: str("anthropic or openai"), model: str(), key: str(), clear: { type: "boolean" } }) }) } } }, responses: R(200, "Saved"), roles: "admin" });
  op("get", "/recipes/{id}/cost-trend", "Recipes", "Cost per serving over time", { description: "Re-costs the recipe with the prices that were valid at each date (a group line uses today's default ingredient) and names the ingredient that moved the cost most. Not available to cooks.", params: [pathParam("id", "Recipe id"), qp("days", "Period in days (default 180)", { type: "integer" })], responses: R(200, "The trend", "CostTrend"), notFound: true, roles: NC });
  op("get", "/menu-items/{id}/cost-trend", "Menu items", "Cost per portion over time", { description: "Same as for recipes, for a menu item.", params: [pathParam("id", "Menu item id"), qp("days", "Period in days (default 180)", { type: "integer" })], responses: R(200, "The trend", "CostTrend"), notFound: true, roles: NC });

  op("get", "/menu-items", "Menu items", "List menu items", { params: [qp("q", "Search in the name"), qp("category", "Category"), ...paging], responses: R(200, "A page of menu items", "MenuItemPage"), roles: NC });
  op("post", "/menu-items", "Menu items", "Add a menu item", { body: body("MenuItemInput"), responses: R(201, "Created", "MenuItem"), roles: MG });
  op("get", "/menu-items/{id}", "Menu items", "Get a menu item", { params: [pathParam("id", "Menu item id")], responses: R(200, "The menu item", "MenuItem"), notFound: true, roles: NC });
  op("put", "/menu-items/{id}", "Menu items", "Replace a menu item", { description: "If no menu item has this id, one is created with it.", params: [pathParam("id", "Menu item id")], body: body("MenuItemInput"), responses: { ...R(200, "Replaced", "MenuItem"), ...R(201, "Created", "MenuItem") }, roles: MG });
  op("patch", "/menu-items/{id}", "Menu items", "Change some parts of a menu item", { params: [pathParam("id", "Menu item id")], body: body("MenuItemInput", "Only the fields you want to change"), responses: R(200, "Updated", "MenuItem"), notFound: true, roles: MG });
  op("delete", "/menu-items/{id}", "Menu items", "Delete a menu item", { params: [pathParam("id", "Menu item id")], responses: R(204, "Deleted"), notFound: true, roles: MG });
  op("get", "/menu-items/{id}/cost", "Menu items", "Food cost, margin and suggested price", {
    description: "Cost per portion, food cost %, margin, and the price that would meet the target food cost. Not available to cooks.",
    params: [pathParam("id", "Menu item id")], responses: R(200, "The costing", "MenuItemCost"), notFound: true, roles: NC,
  });
  op("get", "/menu-settings", "Menu items", "Default VAT and target food cost", { responses: R(200, "The defaults", "MenuSettings"), roles: NC });
  op("put", "/menu-settings", "Menu items", "Change the defaults", { body: body("MenuSettings", "Either or both fields"), responses: R(200, "Saved", "MenuSettings"), roles: MG });

  op("post", "/cost", "Costing", "Cost a list of ingredients without saving anything", { body: body("CostRequest"), responses: R(200, "The cost", "CostResult"), roles: NC });
  op("get", "/export", "Data", "Everything in one JSON document", { description: "Ingredients, groups, vendors, recipes, menu items and menu settings.", responses: R(200, "The export", "Export"), roles: NC });

  op("post", "/images", "Pictures", "Upload a picture", {
    description: "Send the raw JPEG, PNG or WebP bytes as the request body with the matching Content-Type. Max 6 MB by default. Use the returned id in a recipe's photos or in a step's imageId. A picture no recipe uses is removed after 24 hours.",
    body: { required: true, content: { "image/jpeg": { schema: { type: "string", format: "binary" } }, "image/png": { schema: { type: "string", format: "binary" } }, "image/webp": { schema: { type: "string", format: "binary" } } } },
    responses: R(201, "Uploaded", "Picture"), roles: "admin, manager, cook",
  });
  op("get", "/images/{id}", "Pictures", "Download a picture", { params: [pathParam("id", "Picture id")], responses: { 200: { description: "The picture", content: { "image/jpeg": { schema: { type: "string", format: "binary" } } } } }, notFound: true, roles: ALLR });

  S.IngredientPage = page("Ingredient"); S.GroupPage = page("Group"); S.VendorPage = page("Vendor"); S.RecipePage = page("Recipe"); S.MenuItemPage = page("MenuItem");
  S.BulkResult = obj({ created: { type: "integer" }, updated: { type: "integer" }, failed: { type: "integer" }, errors: list(obj({ index: { type: "integer" }, name: nul(str()), error: str() })) });
  S.ApplyResult = obj({ updatedLines: { type: "integer" }, updatedRecipes: { type: "integer" }, updatedMenuItems: { type: "integer" } });
  S.CostResult = obj({ lines: list(ref("CostLine")), totalCost: nm(), servings: nul(nm()), costPerServing: nul(nm()), incomplete: { type: "boolean" } });
  S.Picture = obj({ id: str(), mime: str(), size: { type: "integer" }, url: str() });
  S.Export = obj({ format: str(), version: { type: "integer" }, exportedAt: str(), ingredients: list(ref("Ingredient")), groups: list(ref("Group")), vendors: list(ref("Vendor")), recipes: list(ref("Recipe")), menuItems: list(ref("MenuItem")), menuSettings: ref("MenuSettings") });

  /* inventory */
  const INV = "Inventory", INVR = "admin, manager, cook, viewer (cooks don't see vendors)", INVW = "admin, manager, cook", INVM = "admin, manager";
  S.Station = obj({ id: str(), name: str(), locations: { type: "integer" }, items: { type: "integer", description: "Ingredients stored or with a minimum here" } }, null, { id: "s_kitchen", name: "Kitchen", locations: 3, items: 41 },
    "A station is a place where food or drinks are prepared, such as the kitchen or the bar. Stock, minimum levels and shopping lists are kept per station, so each can order from different vendors.");
  S.Location = obj({ id: str(), name: str("A real shelf, fridge or room"), station: str("Station id"), stationName: str(), note: str(), items: { type: "integer" } }, null, { id: "l_3f4677", name: "Walk-in fridge", station: "s_kitchen", stationName: "Kitchen", note: "", items: 12 });
  S.StockLine = obj({ location: str(), locationName: str(), station: str(), stationName: str(), quantity: nm("In the ingredient's inventory unit") });
  S.Barcode = obj({ code: str(), item: str("Ingredient id"), name: str(), label: str(), internal: { type: "boolean", description: "True for a code made by this app" } }, null, { code: "5000112637922", item: "tonic", name: "Tonic", label: "", internal: false });
  S.InventoryItem = obj({
    id: str("Ingredient id"), name: str(), inPriceList: { type: "boolean" }, category: str(), vendor: str("Not shown to cooks"), unit: str("Unit the stock is counted in", { enum: U }),
    quantity: nm("Total over the stock lines (restricted by the station filter when one is given)"), minimum: nul(nm("Minimum in the filtered station, when a station filter is given")),
    minimums: { type: "object", additionalProperties: { type: "number" }, description: "Minimum per station id" }, low: { type: "boolean" }, lowStations: list(str("Station id")),
    stock: list(ref("StockLine")), barcodes: list(obj({ code: str(), label: str(), internal: { type: "boolean" } })),
  }, null, { id: "tonic", name: "Tonic", inPriceList: true, category: "Mixers", vendor: "Bar Supply", unit: "each", quantity: 5, minimum: 12, minimums: { s_bar: 12 }, low: true, lowStations: ["s_bar"], stock: [{ location: "l_3f4677", locationName: "Bar fridge", station: "s_bar", stationName: "Bar", quantity: 5 }], barcodes: [] });
  S.InventoryChange = obj({ item: str("Ingredient id (it must be in the price list)"), location: str("Location id"), delta: nm("Add (positive) or remove (negative). Give delta or set."), set: nm("Set the count. Give delta or set.") }, ["item", "location"], { item: "tonic", location: "l_3f4677", delta: 6 });
  S.ScanResult = obj({
    code: str(), known: { type: "boolean", description: "True when the code is linked to an ingredient; stock was then changed" }, change: obj({ item: str(), location: str(), delta: nm(), before: nm(), after: nm() }),
    item: ref("InventoryItem"), found: { type: "boolean", description: "Unknown codes only: a barcode service knew the product" }, source: nul(str("Service that answered")), product: nul(obj({ name: str(), brand: str(), category: str(), packSize: nul(nm()), unit: nul(str()), sizeText: str(), imageUrl: str() })),
    tried: list(obj({ provider: str(), result: str(), error: str() })),
  });
  S.MakeResult = obj({
    recipe: str(), recipeName: str(), station: str(), stationName: str(), servings: nm(), factor: nm(), dryRun: { type: "boolean" }, logId: str("Use it to undo"),
    lines: list(obj({ item: str(), name: str(), status: str("ok, short, untracked or unit", { enum: ["ok", "short", "untracked", "unit"] }), unit: str(), need: nm(), available: nm(), after: nm(), short: nm(), note: str() })),
    nowLow: list(obj({ item: str(), name: str(), quantity: nm(), minimum: nm(), unit: str() })),
  });
  S.LowStock = obj({
    count: { type: "integer" }, data: list(obj({ item: str(), name: str(), station: str(), stationName: str(), vendor: str(), unit: str(), quantity: nm(), minimum: nm(), toOrder: nm("minimum - quantity"), category: str() })),
    groups: list(obj({ station: str(), stationName: str(), vendor: str(), items: list(obj({ item: str(), name: str(), toOrder: nm(), unit: str(), quantity: nm(), minimum: nm() })) })),
  }, null, null, "Grouped by station, then vendor, so each station can place its own orders.");
  S.InventorySummary = obj({ lowCount: { type: "integer", description: "Ingredients below the minimum in at least one station" }, tracked: { type: "integer" } });
  S.BarcodeService = obj({ id: str("off, upcitemdb, goupc, barcodelookup or custom", { enum: ["off", "upcitemdb", "goupc", "barcodelookup", "custom"] }), enabled: { type: "boolean" }, key: str("Shown masked; send the masked value back to keep it"), url: str("custom only: address with {code}"), headerName: str("custom only"), headerValue: str("custom only"), map: { type: "object", description: "custom only: JSON paths of name, brand, size, category, image", additionalProperties: { type: "string" } } }, ["id", "enabled"]);
  S.InventoryItemPage = obj({ data: list(ref("InventoryItem")), total: { type: "integer" }, limit: { type: "integer" }, offset: { type: "integer" }, summary: ref("InventorySummary") });
  S.InventoryItemList = obj({ data: list(ref("InventoryItem")), summary: ref("InventorySummary") });
  S.StationList = obj({ data: list(ref("Station")) });
  S.LocationList = obj({ data: list(ref("Location")) });
  S.BarcodePage = page("Barcode");
  S.BarcodeServiceList = obj({ data: list(ref("BarcodeService")), editable: { type: "boolean", description: "True for admins" } });
  S.InventoryLogPage = page("InventoryLogEntry");
  S.InventoryLogEntry = obj({ id: str(), time: { type: "integer" }, user: str(), type: str("make or adjust or scan"), recipe: nul(str()), servings: nul(nm()), station: nul(str()), note: str(), undone: { type: "boolean" }, changes: { type: "integer" } });
  const stationQ = qp("station", "Station id");
  op("get", "/inventory", INV, "List tracked ingredients with their stock", {
    description: "Filter by station, location, category, vendor (or - for none), search text (name or barcode) and low=true.",
    params: [stationQ, qp("location", "Location id"), qp("category", "Category"), qp("vendor", "Vendor name, or - for none"), qp("q", "Search in name and barcodes"), qp("low", "true: only ingredients below their minimum", { type: "boolean" }), ...paging],
    responses: R(200, "A page of ingredients, with a summary", "InventoryItemPage"), notFound: true, roles: INVR });
  op("get", "/inventory/summary", INV, "Count of low ingredients", { responses: R(200, "Summary", "InventorySummary"), roles: INVR });
  op("get", "/inventory/items/{id}", INV, "Get one tracked ingredient", { params: [pathParam("id", "Ingredient id")], responses: R(200, "The ingredient", "InventoryItem"), notFound: true, roles: INVR });
  op("patch", "/inventory/items/{id}", INV, "Set the unit or the minimum of an ingredient", {
    description: "unit: the unit the stock is counted in. Changing it to another unit of the same kind converts the stock and minimums. minimum + station: the minimum for that station (0 clears it).",
    params: [pathParam("id", "Ingredient id")], body: { required: true, content: { "application/json": { schema: obj({ unit: str("", { enum: U }), station: str("With minimum"), minimum: nm("0 or more") }, null, { station: "s_kitchen", minimum: 6 }) } } },
    responses: R(200, "Updated", "InventoryItem"), notFound: true, conflict: "The unit is a different kind while stock exists", roles: INVM });
  op("post", "/inventory/items/bulk", INV, "Set the unit or a minimum for many ingredients", {
    body: { required: true, content: { "application/json": { schema: obj({ items: list(str("Ingredient id")), unit: str("", { enum: U }), station: str(), minimum: nm() }, ["items"], { items: ["flour", "sugar"], station: "s_kitchen", minimum: 10 }) } } },
    responses: R(200, "The ingredients", "InventoryItemList"), notFound: true, roles: INVM });
  op("delete", "/inventory/items/{id}", INV, "Stop tracking an ingredient", { description: "Removes its stock and barcodes from the inventory. The ingredient stays in the price list.", params: [pathParam("id", "Ingredient id")], responses: R(204, "Removed"), notFound: true, roles: INVM });
  op("post", "/inventory/adjust", INV, "Add, remove or set stock", {
    description: "A list of changes applied together (up to 500): plus and minus buttons, a count, or a move (one negative and one positive change). Stock never goes below 0. A change creates the ingredient's inventory entry when needed.",
    body: { required: true, content: { "application/json": { schema: obj({ changes: list(ref("InventoryChange")), note: str() }, ["changes"]) } } },
    responses: R(200, "The changed ingredients, with a summary", "InventoryItemList"), notFound: true, roles: INVW });
  op("get", "/inventory/stations", INV, "List stations", { responses: R(200, "Stations", "StationList"), roles: INVR });
  op("post", "/inventory/stations", INV, "Add a station", { body: { required: true, content: { "application/json": { schema: obj({ name: str("Required, unique") }, ["name"], { name: "Bar" }) } } }, responses: R(201, "Created", "Station"), conflict: "The name is taken", roles: INVM });
  op("patch", "/inventory/stations/{id}", INV, "Rename a station", { params: [pathParam("id", "Station id")], body: { required: true, content: { "application/json": { schema: obj({ name: str() }, ["name"]) } } }, responses: R(200, "Updated", "Station"), notFound: true, conflict: "The name is taken", roles: INVM });
  op("delete", "/inventory/stations/{id}", INV, "Delete a station", { description: "Only when it has no locations, and not the last station.", params: [pathParam("id", "Station id")], responses: R(204, "Deleted"), notFound: true, conflict: "Locations remain, or it is the last station", roles: INVM });
  op("get", "/inventory/locations", INV, "List locations", { params: [stationQ], responses: R(200, "Locations", "LocationList"), roles: INVR });
  op("post", "/inventory/locations", INV, "Add a location to a station", { body: { required: true, content: { "application/json": { schema: obj({ name: str(), station: str("Station id"), note: str() }, ["name", "station"], { name: "Walk-in fridge", station: "s_kitchen" }) } } }, responses: R(201, "Created", "Location"), notFound: true, conflict: "The station already has that name", roles: INVM });
  op("patch", "/inventory/locations/{id}", INV, "Rename or move a location", { params: [pathParam("id", "Location id")], body: { required: true, content: { "application/json": { schema: obj({ name: str(), station: str(), note: str() }) } } }, responses: R(200, "Updated", "Location"), notFound: true, conflict: "Name taken in that station", roles: INVM });
  op("delete", "/inventory/locations/{id}", INV, "Delete a location", { params: [pathParam("id", "Location id"), qp("force", "true: delete although it still holds stock", { type: "boolean" })], responses: R(204, "Deleted"), notFound: true, conflict: "It still holds stock", roles: INVM });
  op("get", "/inventory/barcodes", INV, "List barcodes", { params: [qp("item", "Ingredient id"), ...paging], responses: R(200, "A page of barcodes", "BarcodePage"), roles: INVR });
  op("post", "/inventory/barcodes", INV, "Link a barcode to an ingredient, or make a new one", {
    description: "item + code links a scanned code. Leave out code (or give generate: true) to make an in-store EAN-13 starting with 2, which you can print. create: an ingredient object (as in POST /ingredients) creates the ingredient first; it needs prices access.",
    body: { required: true, content: { "application/json": { schema: obj({ item: str("Ingredient id"), code: str("3 to 40 letters, digits, dots, dashes"), generate: { type: "boolean" }, label: str(), unit: str("Counting unit for a new inventory entry", { enum: U }), create: ref("IngredientInput") }, null, { item: "gin" }) } } },
    responses: { ...R(201, "Linked", "Barcode"), ...R(200, "Already linked", "Barcode") }, notFound: true, conflict: "The code belongs to another ingredient", roles: INVW });
  op("delete", "/inventory/barcodes/{code}", INV, "Remove a barcode", { params: [pathParam("code", "Barcode")], responses: R(204, "Removed"), notFound: true, roles: INVM });
  op("post", "/inventory/scan", INV, "Scan a barcode", {
    description: "A known code changes stock at the location: mode add (default), remove or set, with quantity (default 1). An unknown code changes nothing and is looked up in the enabled barcode services, so the caller can link it or create the ingredient.",
    body: { required: true, content: { "application/json": { schema: obj({ code: str(), location: str("Location id; needed for known codes"), mode: str("add, remove or set", { enum: ["add", "remove", "set"] }), quantity: nm("0 or more") }, ["code"], { code: "5000112637922", location: "l_3f4677" }) } } },
    responses: R(200, "Result", "ScanResult"), notFound: true, roles: INVW });
  op("get", "/inventory/lookup/{code}", INV, "Look a barcode up in the barcode services", { params: [pathParam("code", "Barcode")], responses: R(200, "Result", "ScanResult"), roles: INVW });
  op("post", "/inventory/providers/{id}/test", INV, "Test one barcode service", { description: "Looks up a known test barcode with this service. Keys and settings given in the body are tried without saving them.", params: [pathParam("id", "Service id: off, upcitemdb, goupc, barcodelookup or custom")], body: { required: false, content: { "application/json": { schema: obj({ key: str(), url: str() }) } } }, responses: R(200, "ok true with the time taken, or ok false with the reason", "ConnectionTest"), roles: "admin" });
  op("get", "/inventory/providers", INV, "Barcode services and their settings", { description: "Admins see all settings (keys masked). Others only see which services are on.", responses: R(200, "Services", "BarcodeServiceList"), roles: INVR });
  op("put", "/inventory/providers", INV, "Change barcode services", {
    description: "The order is the lookup order. Services you leave out keep their settings. Open Food Facts needs no key; UPCitemdb works without one with a small daily limit; Go-UPC and Barcode Lookup need keys; custom reads any JSON API. Keys can also come from the environment (UPCITEMDB_KEY, GOUPC_KEY, BARCODELOOKUP_KEY). Addresses on private networks are refused unless the server sets BARCODE_ALLOW_PRIVATE=true.",
    body: { required: true, content: { "application/json": { schema: obj({ providers: list(ref("BarcodeService")) }, ["providers"]) } } }, responses: R(200, "Saved", "BarcodeServiceList"), roles: "admin" });
  op("post", "/inventory/make", INV, "Make a recipe and update the stock", {
    description: "Subtract what a batch uses from the stock of one station: servings (how many you make) or factor, scaled against the recipe's servings. Group lines use the group's default ingredient; amounts are converted to the stock unit. Stock is taken from the station's locations in name order and never goes below 0; shortages are reported per line. dryRun: true only previews. The response has a logId for undo.",
    body: { required: true, content: { "application/json": { schema: obj({ recipe: str("Recipe id"), station: str("Station id"), servings: nm(), factor: nm(), dryRun: { type: "boolean" } }, ["recipe", "station"], { recipe: "r1a2b3c4d5e6", station: "s_kitchen", servings: 8 }) } } },
    responses: R(200, "What was (or would be) used", "MakeResult"), notFound: true, roles: INVW });
  op("post", "/inventory/log/{id}/undo", INV, "Undo a made recipe", { params: [pathParam("id", "logId from /inventory/make")], responses: R(200, "Undone", "InventorySummary"), notFound: true, conflict: "Already undone", roles: INVW });
  op("get", "/inventory/log", INV, "Recent stock changes", { params: paging, responses: R(200, "A page of log entries", "InventoryLogPage"), roles: INVR });
  op("get", "/inventory/low", INV, "Shopping list: what is below its minimum", { params: [stationQ], responses: R(200, "Low ingredients, grouped by station and vendor", "LowStock"), roles: INVR });

  /* nutrition */
  const NUTR = "Nutrition";
  const ALR = "Allergens";
  op("get", "/allergens", ALR, "The allergens and dietary tags", { responses: R(200, "The 14 allergens that must be declared in the EU, and the dietary tags", "AllergenList"), roles: "all" });
  op("get", "/recipes/{id}/allergens", ALR, "Allergens of a recipe", { description: "The union over the ingredient lines and sub-recipes. An ingredient with no allergen information is listed under unknownIngredients and keeps vegetarian and vegan at null (unless another line already rules them out).", params: [pathParam("id", "Recipe id")], responses: R(200, "Allergens and dietary tags", "AllergenResult"), notFound: true, roles: "all" });
  op("get", "/menu-items/{id}/allergens", ALR, "Allergens of a menu item", { params: [pathParam("id", "Menu item id")], responses: R(200, "Allergens and dietary tags of one portion", "AllergenResult"), notFound: true, roles: "admin, manager, viewer" });
  op("get", "/allergens/sheet", ALR, "Allergen sheet", { description: "Every menu item (of=menu, the default) or recipe (of=recipes). freeFrom (comma-separated allergen keys) and diet keep only items that are definitely free of those allergens or tagged; items whose ingredient data is incomplete are held back and counted.", params: [qp("of", "menu or recipes"), qp("freeFrom", "Comma-separated allergen keys"), qp("diet", "vegetarian or vegan")], responses: R(200, "The rows", "AllergenSheet"), roles: "all (menu: admin, manager, viewer)" });
  op("get", "/reports/costs", "Reports", "Cost report (recipes or menu)", { description: "One row per recipe (of=recipes, the default) or menu item (of=menu) with cost, margin, food cost % and allergens, from the same maths as the app. format=json returns {of, generatedAt, count, data}; format=csv downloads a UTF-8 CSV (sep=semi gives semicolons and decimal commas for Excel in Europe). Not available to cooks.", params: [qp("of", "recipes (default) or menu", { type: "string", enum: ["recipes", "menu"] }), qp("format", "json (default) or csv", { type: "string", enum: ["json", "csv"] }), qp("sep", "semi: semicolon CSV with decimal commas", { type: "string", enum: ["semi"] })], responses: { 200: { description: "The report (JSON, or text/csv with format=csv)", content: { "application/json": { schema: { type: "object" } }, "text/csv": { schema: { type: "string" } } } } }, roles: "admin, manager, viewer" });
  op("get", "/recipes/{id}/nutrition", NUTR, "Nutrition of a recipe", { description: "Worked out from the nutrition values of the ingredients (groups use their default ingredient). Lines in cups, spoons or litres need the ingredient's gramsPerMl, lines in \"each\" need gramsPerPiece; lines that can't be counted are listed under missing.",
    params: [pathParam("id", "Recipe id"), qp("servings", "Scale to this many servings (default: the recipe's own)", { type: "number" })], responses: R(200, "Totals and per serving", "NutritionTotals"), notFound: true, roles: ALLR });
  op("get", "/menu-items/{id}/nutrition", NUTR, "Nutrition of a menu item (one portion)", { params: [pathParam("id", "Menu item id")], responses: R(200, "Per portion", "NutritionTotals"), notFound: true, roles: NC });
  op("get", "/nutrition/search", NUTR, "Search nutrition databases", {
    description: "Searches USDA FoodData Central (generic foods; add branded=true for branded ones) and Open Food Facts, a European open database, and returns values per 100 g. A database that fails is listed under errors while the other's results still come back. USDA's shared DEMO_KEY allows about 30 searches an hour; an admin can set a personal key (or USDA_API_KEY on the server).",
    params: [qp("q", "What to look for, 2 to 100 characters"), qp("source", "all (default), usda or off", { type: "string", enum: ["all", "usda", "off"] }), qp("branded", "true: include USDA branded foods", { type: "boolean" })], responses: R(200, "Matches", "NutritionSearch"), roles: MG });
  op("get", "/nutrition/detail", NUTR, "Grams per ml and per piece of a USDA food", { description: "From the household portions USDA lists (a cup, a tablespoon, a medium one...).", params: [qp("source", "usda"), qp("id", "USDA food number (fdcId)")], responses: R(200, "Density and piece weight when known", "NutritionDetail"), roles: MG });
  op("post", "/nutrition/test", NUTR, "Test a nutrition database", { body: { required: true, content: { "application/json": { schema: obj({ source: str("usda or off", { enum: ["usda", "off"] }), key: str("A USDA key to try before saving it") }, ["source"]) } } }, responses: R(200, "ok true with the time taken, or ok false with the reason", "ConnectionTest"), roles: MG });
  op("get", "/nutrition/settings", NUTR, "Nutrition lookup settings", { responses: R(200, "Settings (the key is masked)", "NutritionSettings"), roles: MG });
  op("put", "/nutrition/settings", NUTR, "Change nutrition lookup settings", { body: { required: true, content: { "application/json": { schema: obj({ usda: obj({ enabled: { type: "boolean" }, key: str("Personal USDA key; send the masked value to keep the old one") }), off: obj({ enabled: { type: "boolean" } }) }) } } }, responses: R(200, "Saved", "NutritionSettings"), roles: "admin" });

  /* recipe import */
  const IMP = "Import";
  op("get", "/import/settings", IMP, "Mealie connection settings", { responses: R(200, "Address and masked token", "ImportSettings"), roles: MG });
  op("put", "/import/settings", IMP, "Set the Mealie address and API token", { description: "Admin only. Use the address this server can reach directly, such as http://192.168.1.9:9925; that one host may be on a private network even though web-page imports refuse private addresses. Send the masked token back to keep the stored one.", body: { required: true, content: { "application/json": { schema: obj({ mealie: obj({ url: str(), token: str() }) }) } } }, responses: R(200, "Saved", "ImportSettings"), roles: ["admin"] });
  op("delete", "/import/learned", IMP, "Forget the remembered ingredient matches", { description: "Matches confirmed or corrected while importing are remembered and applied first on later imports. This clears them.", responses: R(200, "How many were forgotten", "ImportForgot"), roles: MG });
  op("post", "/import/mealie/test", IMP, "Test the Mealie connection", { body: { required: false, content: { "application/json": { schema: obj({ url: str(), token: str() }) } } }, responses: R(200, "ok true with Mealie's version and the signed-in Mealie user, or ok false with the reason", "ImportTest"), roles: MG });
  op("get", "/import/mealie/recipes", IMP, "Recipes in Mealie", { description: "Name, slug, tags and categories, and whether a recipe from this Mealie was imported before.", responses: R(200, "All recipes", "ImportList"), roles: MG });
  op("post", "/import/preview", IMP, "Read recipes from Mealie or web pages (nothing is saved)", { description: "Give mealie (slugs from the list) and/or urls (up to 25 in all). Returns drafts: ingredient lines split into quantity, unit and name and matched to the price list, steps, the nutrition the source states, and candidate pictures stored temporarily (view them with GET /images/{id}). Pages must carry schema.org Recipe data. Web addresses on private networks are refused unless the server sets BARCODE_ALLOW_PRIVATE=true.", body: { required: true, content: { "application/json": { schema: obj({ mealie: list(str("Recipe slug")), urls: list(str("Page address")) }) } } }, responses: R(200, "Drafts, and an error for each recipe that couldn't be read", "ImportPreview"), roles: MG });
  op("post", "/import/commit", IMP, "Create the recipes from reviewed drafts", { description: "Send the drafts (edited as you like): name, servings, lines [{n, q, u}], steps, image (the chosen picture id or null), images (every candidate id: those not chosen are deleted), type, ref, url and nutrition. Ingredients not in the price list are added with no price. autoNutrition: true looks up USDA, then Open Food Facts, for the new ingredients.", body: { required: true, content: { "application/json": { schema: obj({ drafts: list(ref("ImportDraft")), autoNutrition: { type: "boolean" }, discard: list(str("Picture id to delete")) }) } } }, responses: R(201, "Recipes created", "ImportResult"), roles: MG });

  return {
    openapi: "3.0.3",
    info: {
      title: "foodcost API", version: "1.0.0",
      description: [
        "REST API for the foodcost app: ingredients and prices, ingredient groups, vendors, recipes, menu items and their costs.",
        "",
        "**Authentication.** Create a personal API token on the Account tab of the app and send it as `Authorization: Bearer fc_...`. A token acts as the user who created it, with that user's role, and a token with scope `read` can only read. Tokens can be revoked at any time, and stop working when the user is deleted or deactivated.",
        "",
        "**Roles.** admin and manager can change everything; cook can read and change recipes but never sees prices, costs or vendors; viewer can read everything. Every endpoint lists the roles it allows.",
        "",
        "**Conventions.** JSON in and out. Lists are paged (`limit`, `offset`) and look like `{ data, total, limit, offset }`. Errors look like `{ \"error\": \"message\" }` with a fitting HTTP status. Ingredient and vendor ids are the lower-case name; remember to URL-encode them. Quantities and prices are numbers; strings such as \"2,5\" are accepted too.",
        "",
        "**Costing.** Prices are per pack (`price` for `packSize` `unit`). A line is costed with its ingredient's price; a line that names a group is costed with the group's default ingredient. Units of the same kind (weight, volume, each) convert automatically.",
      ].join("\n"),
    },
    servers: [{ url: "/api/v1" }],
    security: [{ bearer: [] }],
    tags: ["Account", "Ingredients", "Groups", "Vendors", "Recipes", "Menu items", "Costing", "Prices", "Invoices", "Nutrition", "Import", "Inventory", "Data", "Pictures"].map((name) => ({ name })),
    paths: P,
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "Personal API token created on the Account tab" } }, schemas: S },
  };
};
