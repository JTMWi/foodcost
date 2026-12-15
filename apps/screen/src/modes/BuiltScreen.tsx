import { lazy, Suspense } from "react";
import { BuiltMenuView } from "@foodcost/ui/menu-display";
import type { Config } from "../api.ts";
import type { BuiltAnswer } from "./Menu.tsx";
import "./built.css";

// The owner's artwork with boxes on it: only a screen that shows a picture menu fetches this.
const PictureMenuView = lazy(() => import("@foodcost/ui/picture-menu").then((m) => ({ default: m.PictureMenuView })));

/** A built menu on a screen (phase 6), a picture menu, or what a schedule shows between its windows: its picture, a notice, or nothing. Loaded only when a screen names a built menu. */
export function BuiltScreen({ answer, config, offlineNote }: { answer: BuiltAnswer; config: Config; offlineNote: string | null }) {
  if (answer.kind === "outside")
    return answer.picture ? (
      <main className="sc sc-outside sc-outside--picture">
        {/* Decoration for guests: what the picture says is the owner's, and the screen can't read it. */}
        <img className="sc-outside-picture" src={`/api/screen/menu-picture/${encodeURIComponent(answer.picture.id)}`} alt="" />
      </main>
    ) : (
      <main className="sc sc-outside">{answer.notice ? <p className="sc-outside-notice">{answer.notice}</p> : null}</main>
    );
  if (answer.kind === "picture")
    return (
      <Suspense fallback={null}>
        <PictureMenuView
          data={answer}
          pictureSrc={answer.picture ? `/api/screen/menu-picture/${encodeURIComponent(answer.picture.id)}` : null}
          fontsBase="/screen/fonts/"
          ownFontsBase="/api/screen/fonts/"
          notice={offlineNote}
        />
      </Suspense>
    );
  return (
    <BuiltMenuView
      data={answer}
      fallbackTitle={config.siteName || config.name}
      logoSrc={answer.logo ? `/api/screen/menu-logo?v=${encodeURIComponent(answer.logo)}` : null}
      fontsBase="/screen/fonts/"
      ownFontsBase="/api/screen/fonts/"
      notice={offlineNote}
    />
  );
}
