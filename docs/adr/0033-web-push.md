# 0033 Web push: notifications on a person's own phone

Date: 2026-12-15 · Status: accepted (phases 0 to 4 built)

## Context
People learn that their roster changed from a mail or by opening the app. John wants a notification on the phone as a
third way, without a mobile app and without an account at Google or Apple. The plan doc "Web push notifications plan"
and his ten answers of 15 December 2026 (W1 to W10) are the source.

## Decision
- **Like mail (ADR 0025), with its own package.** `packages/push` (`@foodcost/push`, on `@foodcost/db` only) holds the
  one library (`web-push`, pinned, MPL-2.0; W6) and nothing about the business: the key pair, which hosts a push may go
  to, the encryption and the request. A push about something is queued inside the transaction of that something
  (`queuePush`, table `push_outbox`) and sent by a timer between transactions (`apps/server/src/push-service.ts`): three
  tries, 2 and then 15 minutes apart, rows gone after 3 days. Neither table is in business backups: a restore must not
  revive phones or send old news.
- **The server's own key pair, in the settings file (W7).** VAPID needs no account anywhere. An install with an https
  `BASE_URL` makes the pair at its first start (`push-keys.ts`) and keeps it in the settings file in the data folder,
  the private half as a secret. Losing the file costs no data: the push services forget every phone and people switch
  on again; the app notices by itself. No https address means no push, and no screen offers it.
- **Two switches (W2).** An owner or admin switches push on for the business (company setting `push.enabled`, off by
  default; back office, Notifications). Each person then switches it on per phone, after a tap, and sees a list of
  their own phones. A row of `push_subscriptions` is one browser; the same browser again is the same row and belongs
  to whoever switched it on last.
- **The request is made by us, not by the library.** A subscription's address comes from a browser, so it is checked
  twice: `cleanEndpoint` takes only the push services of the browser makers (`PUSH_HOSTS`: Google, Apple, Mozilla,
  Microsoft) over https on the usual port, and the request (`httpsPost`) refuses a name that resolves to a private
  address (`isPrivateIp`, which moved to `@foodcost/db` so that shift planning can use it without the importer).
- **One message format: Declarative Web Push.** `payloadOf` writes `{ web_push: 8030, notification: { title, body,
  navigate, tag } }`. A newer Safari shows it without the service worker; every other browser hands it to the app's
  service worker, which shows the same words. `navigate` is always an address of this install.
- **What a push says (W4).** What happened and a count or a day. Never a price, a cost, a reason, a note or anything
  from a person's papers. The words are made on the server, in English, like mail.
- **When a phone is forgotten.** On "Switch off", at sign-out on that phone (the browser names its own address,
  `POST /push/forget`), when the person is taken off the team, when the push service answers 404 or 410, and after five
  failed tries in a row. A 403 does not forget a phone: a wrong server clock gives 403 for everyone. A person who is
  no longer a member when a push is due gets nothing.
- **Shifty first (W1).** Shifty gets a manifest (it can be added to the Home Screen, which an iPhone needs for push)
  and a service worker that only shows notifications: it keeps no files and answers no request, so it can never
  serve an old app. The card is on My shifts. The phone app follows in phase 4.
- **No quiet hours (W5).** Every push goes out at once; a person uses the phone's own Do Not Disturb.

## Routes
`apps/server/src/push-routes.ts`, all under `/push`, shared by every app (`SHARED`) and kept out of `/api/v1`
(`APP_ONLY`): `GET /push` (can it work here, the public key, my phones), `POST /push/devices`, `DELETE
/push/devices/:id`, `POST /push/here` and `/push/forget` (the browser names its own address), `POST /push/test` (once
in 10 seconds), and `GET`/`PUT /push/settings` (`settings write`, behind the back office door). The address and keys
of a phone are never sent back and never logged.

## Not done
- Nothing of the plan is left; the amendments below say what each phase added and left out.
- The encryption is the library's; our test reads a push back the way a browser does (RFC 8291) and checks the
  signature, so a library update that breaks either fails the test. No real phone is in CI.
- The plan named the routes `/my/push`; they are `/push/...` because `/my` is closed while shift planning is off.

## Amendment: the first real notifications (phase 1, 2026-12-15)
- `packages/shifts/src/pushbox.ts` decides them, next to the mail about the same thing and inside the same
  transaction: `queueRosterPushes` (from `publish`), `queueTimeOffPush` (from `decideTimeOff`) and `queueSwapPush`
  (from `offerShift` to a named colleague, `takeSwap`, `declineSwap` and a planner's no in `answerSwap`). The roster
  package now depends on `@foodcost/push` as well as `@foodcost/db`; push itself depends on `@foodcost/db` only, so
  shift planning still runs without food costing.
- The person is found from `staff.user_id`; someone without a login gets none. The push is decided whether or not
  the business has mail on: the two are switched separately.
- Words (W4): counts and days only. A roster push says how many shifts are new, changed and taken off and the first
  and last day; days off say yes or no and the days; a swap says the colleague's first name (the first word of the
  name) and the day. Never a time, a site, a position, a note or the planner's answer. All open `/shifts/#my`.
- A planner's yes to a swap sends no swap push: the publish it causes tells both people, as with mail. An offer to
  anyone who can do the shift tells nobody, because it would reach everyone with that position.
- A switch per kind and channel for each person (W8): `choices.ts` in `packages/push` keeps the person setting
  `notify.off`, the list of `<channel>.<kind>` they switched off (`push`/`mail` times `published`/`timeoff`/`swap`).
  No row means everything is on. `queuePush` asks it for push; `recipient` in `mailbox.ts` asks it for mail, for
  people with a login. The older "no mail at all" (`mail.optOut`) and the business's own mail switches stay as they
  are. Routes `GET`/`PUT /push/choices`: the person from the login, any role. Screens: `NotifyKinds.tsx` on the
  notifications card and on the mail card of My shifts.
- Not done: the phone app has no service worker yet (phase 4), so a phone switched on there does not exist yet
  either. No quiet hours (W5).

## Amendment: what planners are asked, and a task given (phase 2, 2026-12-15)

- Two more kinds in `NOTIFY_KINDS`, for the phone only (`MAIL_KINDS` is the first three; `kindsOf(channel)`):
  `asks` (something waits for a planner's answer) and `task` (a task was given to the person).
- Who the planners are is in the memberships, which a company transaction never asks (SQLite has one connection).
  So the route reads them first with `plannersOf` (`packages/auth/src/members.ts`: everyone with `roster write`,
  their reach, and whether they may publish) and hands the list to `queuePlannerPushes` (`pushbox.ts`) inside the
  transaction of the request. The roster package still does not depend on `@foodcost/auth`.
- `queuePlannerPushes` reads the row as it is now (a request already answered says nothing) and tells each planner
  in whose reach it is, with the rules of `planGuard`: days off by the person, an open shift by the shift and the
  person, a swap by both shifts and the taker, and a swap only to planners who may publish. Never the people in the
  request themselves. Called from `POST /my/time-off`, `POST /my/shift-requests` and `POST /my/swaps/:id/take`.
  Days off a planner writes down as agreed ask nobody anything.
- `queueTaskPush` (`packages/tasks/src/notify.ts`, through `tellStaff` of the roster package) is called by
  `giveTask` and by `changeAssignment` when the person changes. Nothing for a task for nobody, for the giver
  themself, or for a task on a shift staff were not told about (they would not see it; the publish tells them).
- Words: the asker's first name and the days; for a task only the day. Never a note, a time, a site or the task's
  name, which is whatever a planner typed. They open `/shifts/#roster/asks` and `/shifts/#tasks`.
- `GET`/`PUT /push/choices` also answer `offered`: the kinds worth a tick box for this person (`asks` for
  `roster write`, `task` while the business uses tasks). It only shortens the list on the screen.
- Back office: `pushFigures` answers `kinds` (sent and failed per kind) and `failures` (the reasons, most frequent
  first, five at most; a reason is what `reasonOf` wrote, never an address). The figures cover `KEPT_DAYS` (3), the
  days a row of the queue is kept; the fields are `sentLately`/`failedLately` (they were named for a week, which
  the queue never held).
- Not done: a notification when a request is taken back, and one for a late task (phase 3, with the other timed ones).

## Amendment: notifications that follow the clock (phase 3, 2026-12-15)

- Nothing happens in the app at these moments, so the push sender asks once a minute (`queueTimedPushes` in
  `apps/server/src/push-service.ts`, every second tick): per business with notifications on and shift planning in
  use, it reads who plans and who corrects the clock (`noticePeople`, outside the transaction) and then queues inside
  one. Every timed notification has a key with the shift or task and its moment, and is only queued while that moment
  is less than `FRESH_MIN` (30 minutes) ago: a server that was down sends nothing stale.
- Shift reminder (W9): the person setting `notify.reminder` (30, 60 or 120; no row = none), `getReminder`,
  `setReminder`, `remindersSet` in `packages/push/src/choices.ts`; `reminder` on `GET`/`PUT /push/choices`.
  `queueShiftReminders` (`packages/shifts/src/timed.ts`) reads told shifts only, on the site's own clock, and says
  how long until the start. Kind `reminder`, which has no tick box: the setting is the switch.
- Not clocked in (W10): `queueNotClockedIn`, from the same limit as the day board (`lateMinutes`), to everyone with
  `clock correct`; a watcher whose roles name sites hears about those only. Skipped for someone absent, in, or who
  was in that day, for the person themself, and in a business with no clock event in 15 days. Kind `notclocked`.
- Late task: the rule is John's (2026-12-15): late when its planned start has passed, or when its preparation time
  plus a margin (default 15 minutes, his choice the same day) would exceed the person's scheduled work time, so that people hear a task has
  to be started to be finished before their shift ends. `queueLateTaskPushes` (`packages/tasks/src/notify.ts`), only
  for a task with no step ticked: "not started" at the start typed on the task; "start now" at the end of the shift
  minus the task's minutes minus the company setting `tasks.lateMinutes` (`taskLateMinutes`, 0 to 240, on
  `GET`/`PUT /push/settings` for a business that uses tasks). The shift is the one the task is on, or the person's
  last one at that site that day; a task without minutes counts as the margin alone; no shift, no second moment. To
  the person and the planners in whose reach they are. Kind `tasklate`. The tasks package now depends on
  `@foodcost/push`.
- Left over from phase 2: `queueRequestRefusedPush` in `answerRequest` tells a person they did not get an open
  shift (kind `published`); a yes is told by the publish.
- No quiet hours (W5).

## Amendment: the food costing side and the phone app (phase 4, 2026-12-15)
- The phone app has its own service worker (`apps/web/public/sw.js`, registered in `main.tsx` on https only), the same
  as Shifty's: it shows notifications and nothing else. On a tap it focuses an open window of the app the address
  belongs to (`/admin/`, `/inventory/`, `/shifts/` or the phone app) and opens one when there is none. Screen:
  `Notifications.tsx` (lazy, `#account/notifications`): switch on or off, test, other phones, and a box for each of
  the three kinds below that the person is offered; phones are saved with `app: "web"`. A phone switched on in both
  apps is two subscriptions and gets each message twice; the screens say one app per phone is enough.
- Backup failed (`queueBackupPushes`, `apps/server/src/kitchen-pushes.ts`): reads the same `backup.lastRun` as the
  Backups screen. A failed night is told at the last try plus the retry wait and five minutes, once (the key holds the run's time); a
  made backup whose copy did not arrive is told at once. To `settings write` together with `hr write` (owners and
  admins), in any business with push on, also one without food costing. Kind `backup`.
- Order due (`queueOrderDuePushes`, run by `queueKitchenPushes` about every 10 minutes for businesses with food
  costing): `orderReminders` (`packages/stock/src/home.ts`, the list Home draws from, for nobody in particular)
  gives the suppliers whose deadline is today; told two hours before a timed deadline, from eight in the morning
  for one that holds until the day ends, to `stock setup`. One push per supplier and deadline, naming the delivery
  day only: the supplier, the order and its lines never go on the lock screen. Kind `orderdue`.
- Allergen re-check (`tellAllergenCheckers`, from `allergen-refresh.ts` after the scheduled look): how many
  ingredients were marked, to `allergen confirm`, only while the allergen display is on. Kind `allergen`.
- The three kinds are phone only (no mail) and have tick boxes on both cards (Shifty's `NotifyKinds`, the phone app's
  screen). `noticePeople` (`@foodcost/auth`) now also lists keepers, orderers and checkers.
- Not done: nothing for a price rise, a delivery that came in short, or a stocktake due; each would be a new kind
  with its own key and window.
