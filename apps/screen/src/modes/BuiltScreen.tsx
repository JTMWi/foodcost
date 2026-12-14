import { BuiltMenuView } from "@foodcost/ui/menu-display";
import type { Config } from "../api.ts";
import type { BuiltAnswer } from "./Menu.tsx";
import "./built.css";

/** A built menu on a screen (phase 6), or what a schedule shows between its windows: a notice, or nothing. Loaded only when a screen names a built menu. */
export function BuiltScreen({ answer, config, offlineNote }: { answer: BuiltAnswer; config: Config; offlineNote: string | null }) {
  if (answer.kind === "outside")
    return <main className="sc sc-outside">{answer.notice ? <p className="sc-outside-notice">{answer.notice}</p> : null}</main>;
  return (
    <BuiltMenuView
      data={answer}
      fallbackTitle={config.siteName || config.name}
      logoSrc={answer.logo ? `/api/screen/menu-logo?v=${encodeURIComponent(answer.logo)}` : null}
      fontsBase="/screen/fonts/"
      notice={offlineNote}
    />
  );
}
