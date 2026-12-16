import { SelectField } from "./components";
import { availableLanguages, chooseLanguage, language, languageName } from "./i18n";
import { t } from "./texts";

/**
 * The choice of language, kept on this device (`chooseLanguage` opens the app again in it). Offered only while the app has
 * another language than English to give: it draws nothing until the first translation is added.
 */
export function LanguageChoice() {
  const offered = availableLanguages();
  if (offered.length < 2) return null;
  return (
    <>
      <SelectField
        label={t("language.label")}
        hint={t("language.hint")}
        value={language()}
        onChange={chooseLanguage}
        options={offered.map((code) => ({ value: code, label: languageName(code) }))}
      />
    </>
  );
}
