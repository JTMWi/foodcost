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
  }, null, { id: "tomato roma", name: "Tomato Roma", price: 2, packSize: 1, unit: "kg", category: "Vegetables", vendor: "Metro", sku: "TR-1", group: "Tomato", groupId: "g1a2b3c4d5e6", isDefault: true, unitPrice: { value: 2, per: "kg" } },
  "Cooks only receive id, name, category, group, groupId and isDefault. Prices, vendors and SKUs are hidden from them.");
  S.IngredientInput = obj({
    name: str("Required"), price: nm("Price of one pack, above 0"), packSize: nm("Above 0"), unit: str("One of the supported units", { enum: U }),
    category: str("Optional"), vendor: str("Optional. A new vendor is added to the vendor list."), sku: str("Optional"),
    group: nul(str("Group name. Created when new. null or \"\" removes the ingredient from its group.")), isDefault: { type: "boolean", description: "Make this the item its group is costed with" },
  }, ["name", "price", "packSize", "unit"], { name: "Tomato Roma", price: 2, packSize: 1, unit: "kg", category: "Vegetables", vendor: "Metro", sku: "TR-1", group: "Tomato", isDefault: true });
  S.Group = obj({ id: str("Group id"), name: str("Group name"), defaultIngredient: str("Ingredient id that group lines are costed with"), members: list(str("Ingredient id")) }, null,
    { id: "g1a2b3c4d5e6", name: "Tomato", defaultIngredient: "tomato roma", members: ["tomato cherry", "tomato roma"] },
    "A line that names the group (for example \"Tomato\") is costed with the default ingredient.");
  S.GroupInput = obj({ name: str("Group name. It can't be an ingredient name."), members: list(str("Ingredient ids")), defaultIngredient: str("Must be one of the members. Optional: the first member is used.") }, ["name", "members"],
    { name: "Tomato", members: ["tomato roma", "tomato cherry"], defaultIngredient: "tomato roma" });
  S.Vendor = obj({ id: str("Lower-case name"), name: str("Name"), contact: str("Contact details"), ingredientCount: { type: "integer" } }, null, { id: "metro", name: "Metro", contact: "orders@metro.example", ingredientCount: 12 });
  S.VendorInput = obj({ name: str("Required"), contact: str("Optional") }, ["name"], { name: "Metro", contact: "orders@metro.example" });
  S.RecipeLine = obj({ ingredient: str("Ingredient or group name"), quantity: nm("Above 0"), unit: str("Unit", { enum: U }) }, ["ingredient", "quantity", "unit"], { ingredient: "Tomato", quantity: 800, unit: "g" });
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
    tags: ["Account", "Ingredients", "Groups", "Vendors", "Recipes", "Menu items", "Costing", "Data", "Pictures"].map((name) => ({ name })),
    paths: P,
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "Personal API token created on the Account tab" } }, schemas: S },
  };
};
