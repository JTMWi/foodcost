import { textsOf } from "@foodcost/ui";
import en from "./locales/en/join.json";

const t = textsOf("web", en);

/** The built-in roles by their words, for the join page. A function, so it is read when the screen is drawn. */
export const ROLE_NAMES = (): Record<string, string> => ({
  owner: t("join.role_owner"),
  admin: t("join.role_admin"),
  manager: t("join.role_manager"),
  cook: t("join.role_cook"),
  kitchen_help: t("join.role_kitchen_help"),
  front_of_house: t("join.role_front_of_house"),
  rental_staff: t("join.role_rental_staff"),
  chef: t("join.role_chef"),
  viewer: t("join.role_viewer"),
});
