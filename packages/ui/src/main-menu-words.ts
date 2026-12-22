import { t } from "./texts";

/** The words of a main menu or tab, from the key `mainMenu.*` / `menuTab.*` that `mainMenusFor` hands out. */
export const menuWords = (key: string): string => t(key as Parameters<typeof t>[0]);
