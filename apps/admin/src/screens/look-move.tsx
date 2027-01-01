import { useRef } from "react";
import { MENUS_STANDARD, textsOf, type MenuPlaces } from "@foodcost/ui";
import en from "../locales/en/look.json";

const t = textsOf("admin", en);

/*
 * Moving a menu on the Look page's sample pages (ADR 0047, amendment "movable menus"). Each menu has a grip. Dragged with a
 * mouse or a finger, the grip follows the pointer and is let go on one of the places the page allows; tapped, clicked or pressed
 * with Enter or Space, the menu is "picked up" and every place it can go is a button. Either way the result is the same change to
 * the look's `menus`, which the chips under "Menus" on the form also make.
 */

export type MenuName = keyof MenuPlaces;
/** The standard places together are kept as none, so a look that moved nothing says nothing about the menus. */
export function menusOrNull(next: MenuPlaces): MenuPlaces | null {
  const standard = (Object.keys(MENUS_STANDARD) as MenuName[]).every((m) => next[m] === MENUS_STANDARD[m]);
  return standard ? null : next;
}
/** A place a menu can go, as the slot names it: "<menu>:<place>". */
export const slotKey = (menu: MenuName, place: string): string => `${menu}:${place}`;
export function slotOf(key: string | null): { menu: MenuName; place: string } | null {
  if (!key) return null;
  const at = key.indexOf(":");
  if (at < 1) return null;
  const menu = key.slice(0, at);
  if (menu !== "tabMenu" && menu !== "actionMenu" && menu !== "sidebar") return null;
  return { menu, place: key.slice(at + 1) };
}
/** The slot under a point of the screen, if there is one. */
export function slotAt(x: number, y: number): string | null {
  // Not every browser (or test) can say what is under a point: then there is no place, and nothing moves.
  if (typeof document.elementFromPoint !== "function") return null;
  return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-slot]")?.dataset.slot ?? null;
}

/** A pointer has to travel this far before it is a drag and not a shaky tap. */
const SLOP = 6;

export const moveWords = (): Record<MenuName, string> => ({
  tabMenu: t("look.moveTabMenu"),
  actionMenu: t("look.moveActionMenu"),
  sidebar: t("look.moveSidebar"),
});
export const movingWords = (): Record<MenuName, string> => ({
  tabMenu: t("look.movingTabMenu"),
  actionMenu: t("look.movingActionMenu"),
  sidebar: t("look.movingSidebar"),
});
const putWords = (): Record<string, string> => ({
  "tabMenu:band": t("look.putTabMenuBand"),
  "tabMenu:row": t("look.putTabMenuRow"),
  "actionMenu:top": t("look.putActionMenuTop"),
  "actionMenu:bottom": t("look.putActionMenuBottom"),
  "sidebar:left": t("look.putSidebarLeft"),
  "sidebar:bottom": t("look.putSidebarBottom"),
});

export interface Moving {
  /** The menu picked up or being dragged, or none. */
  menu: MenuName | null;
  /** The slot under the pointer while it is dragged. */
  over: string | null;
  pick: (menu: MenuName | null) => void;
  overSlot: (key: string | null) => void;
  /** Let go on a slot, or on none (which only puts the menu down where it was). */
  drop: (key: string | null) => void;
}

/** What a grip does: picked up (or dragged), where the pointer is, and let go at a point of the screen. */
export interface GripMoves {
  picked: boolean;
  pick: () => void;
  /** The pointer moved while dragging: the owner looks under it. */
  dragOver: (x: number, y: number) => void;
  /** Let go while dragging (`null` = cancelled: only put down where it was). */
  dragEnd: (point: { x: number; y: number } | null) => void;
}

/**
 * A grip on a sample page: dragged with a mouse or a finger it follows the pointer, and the owner says what is under it;
 * tapped, clicked or pressed with Enter or Space it picks the thing up (or puts it down). The menus of the Look page and the
 * blocks of the template editor share it.
 */
export function Grip({ label, grip, moves }: { label: string; grip: string; moves: GripMoves }) {
  const down = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  // The click that a browser sends after a drag is not a pick-up.
  const swallow = useRef(false);
  return (
    <button
      type="button"
      className={moves.picked ? "bo-grip bo-grip--picked" : "bo-grip"}
      aria-label={label}
      aria-pressed={moves.picked}
      data-grip={grip}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        down.current = { x: e.clientX, y: e.clientY, dragging: false };
        swallow.current = false;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // An old browser without pointer capture still gets the pick-up by click.
        }
      }}
      onPointerMove={(e) => {
        const d = down.current;
        if (!d) return;
        if (!d.dragging) {
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < SLOP) return;
          d.dragging = true;
          if (!moves.picked) moves.pick();
        }
        moves.dragOver(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        const d = down.current;
        down.current = null;
        if (!d?.dragging) return;
        swallow.current = true;
        moves.dragEnd({ x: e.clientX, y: e.clientY });
      }}
      onPointerCancel={() => {
        const d = down.current;
        down.current = null;
        if (d?.dragging) moves.dragEnd(null);
      }}
      onClick={() => {
        if (swallow.current) {
          swallow.current = false;
          return;
        }
        moves.pick();
      }}
    >
      <span className="bo-grip__dots" aria-hidden="true">
        ⋮⋮
      </span>
    </button>
  );
}

/** The grip of a menu on a sample page. */
export function MenuGrip({ menu, moving }: { menu: MenuName; moving: Moving }) {
  const picked = moving.menu === menu;
  return (
    <Grip
      label={moveWords()[menu]}
      grip={menu}
      moves={{
        picked,
        pick: () => moving.pick(picked ? null : menu),
        dragOver: (x, y) => moving.overSlot(slotAt(x, y)),
        dragEnd: (p) => moving.drop(p ? slotAt(p.x, p.y) : null),
      }}
    />
  );
}

/**
 * A place a menu can go, drawn on the sample page only while that menu is picked up or dragged: a dashed box where the menu
 * would stand, with a button that puts it there. `kind` says how the box is drawn (where on the page it sits).
 */
export function Slot({
  menu,
  place,
  kind,
  sample,
}: {
  menu: MenuName;
  place: MenuPlaces[MenuName];
  kind: string;
  /** None on a page drawn as a picture (the Templates gallery): then nothing can be moved and no slot shows. */
  sample?: { places: MenuPlaces; moving: Moving };
}) {
  if (!sample) return null;
  const { moving } = sample;
  if (moving.menu !== menu || sample.places[menu] === place) return null;
  const key = slotKey(menu, place);
  return (
    <div className={moving.over === key ? `bo-slot bo-slot--${kind} bo-slot--over` : `bo-slot bo-slot--${kind}`} data-slot={key}>
      <button type="button" className="bo-slot__put" onClick={() => moving.drop(key)}>
        {putWords()[key]}
      </button>
    </div>
  );
}
