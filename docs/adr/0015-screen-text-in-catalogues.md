# 0015 Screen text lives in catalogues, read with i18next

Date: 2026-12-10 · Status: accepted

## Context
Every word on a screen was written in the screen's code, in English: about 1,450 pieces of text in the phone app,
the inventory app and the shared components. Foodcost is used in Belgium, where a kitchen may want Dutch or
French. Nothing could be translated without editing code. What matters, in order: a translator works in files
without code, nothing changes for today's English users, a wrong or missing text is caught before it ships, the
apps stay small on a phone. Not wanted yet: a second language, a language picker, translated server messages.

## Decision
- **Library: i18next** (chosen by John, decision 7 of the improvement plan). Its JSON format is the one translation
  tools read. Considered: FormatJS / react-intl (ICU messages, heavier), Lingui (needs a compile step), and a
  function of our own reading the same files (about 15 kB smaller per app, but plural rules and tooling would be ours).
  `react-i18next` is not used: see "one language per visit".
- **One file per screen and language**: `apps/<app>/src/locales/en/<screen>.json`, a flat list of name and text
  (`"stocktake.saveCount": "Save count"`); the shared components have `packages/ui/src/locales/en.json`. A screen
  imports its own English file, so a screen fetched on first use brings its words with it.
- **`t("screen.name", { values })`** from `textsOf(part, english)` in `@foodcost/ui` (`packages/ui/src/i18n.ts`, the
  only file that imports i18next). The names are typed from the English file: asking for a text that does not exist
  fails the type check. Values go in as `{{name}}`; one and many are `name_one` / `name_other` with a `count`.
- **One language per visit.** The language is chosen when the app opens: what was chosen on this device, else the
  browser's languages, else English, and only from the folders that exist. Its files are fetched before the first
  screen is drawn (`startLanguage` in each `main.tsx`). Changing it opens the app again (`chooseLanguage`). So `t` is
  an ordinary function, no screen listens for a change, and no hook is needed.
- **A new language is a new folder** next to `en` with the same file names. Nothing else changes. A text the
  language lacks is shown in English.
- Texts are asked for when a screen is drawn, never when a file is loaded (lists of labels are functions: `NAV()`).

## Kept true by
- ESLint: no words directly in JSX or in a text prop (`label`, `title`, `hint`, ...), and no `t()` outside a function.
- The type check: every name asked for exists in the English file.
- `pnpm texts` (in `pnpm check`): every text is used, sits in its screen's file, plurals are complete, and another
  language has no stray names or values.
- `packages/ui/test/i18n.test.ts`: values, one/many, the choice of language, falling back to English.
- All screen tests and browser walk-throughs passed without a change: the English on the screens is the same.

## Consequences
- The first script grew: phone app 100 → 124 kB gzipped, inventory app 83 → 103 kB. About 15 kB is i18next, the
  rest the names of the texts. The budgets in `scripts/bundle-budget.mjs` were raised to 132 and 110 kB.
- The texts were moved by a script and reviewed, not rewritten. About 60 of them were pieces of a sentence that the
  code joined (", encrypted", " and {{n}} more"). On 2026-12-14 they were merged into whole sentences, one text per
  case ("{{what}}, encrypted"; "Added {{first}}" and "Added {{first}} and {{others}} more"), with the English on the
  screens unchanged; `pnpm texts` now refuses a text that starts with a comma or a space or ends with a space. Still
  joined in code, on purpose: whole sentences one after another (a space between), lists of names (", "), tags on one
  line (" · "), a count phrase put into a sentence ("{{recipes}} and {{menuItems}} affected"), an amount with its unit
  and name ("2 kg Flour"), and "of 6 l" beside a pack name in the inventory app, which has its own style.
- Not translated: messages the server sends (decision 8: later), units ("kg", "tbsp"), what people typed themselves,
  the English plural of a pack name in the inventory app ("bags"), and CSV column names.
- Numbers, money and dates follow the device's region as before, not the chosen language.

## Revisit when
The first translation is added (add a language picker under You), or the server's messages
need translating (the server would then send a name and values instead of a sentence).
