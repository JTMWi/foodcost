# 0043: An invitation that makes the person

Status: accepted (20 Dec 2026, phases 1 to 4 of the plan "Invite that creates the person, and the onboarding form")

## Context

A login (who signs in) and a person (who works here, with positions, shifts and private details) were two records, joined by hand or, since PR 341, by email address. John wants a manager to send one invitation that makes both, so that nobody ever links accounts, and later an "About you" page where the invited person fills in the private details themselves.

## Decision

- `POST /team/invitations` takes, besides the email and roles, an optional `name`, `phone`, `positionIds` and `managerId`, or a `staffId` to invite a person who is already in the list. The person record and the invitation are made together; the table `invitation_people` (migration 0098, `NOT_BACKED_UP`) keeps which person an invitation is for, by the invitation's id. The public invitation answer gets nothing new.
- On the first app open after joining, `linkInvitedLogin` (`packages/staff/src/invited.ts`) joins the login to the person its accepted invitation names. The email match of PR 341 runs after it and stays the fallback for invitations made without a person and for older ones. A login that already has a person, or a person that got another login meanwhile, is never touched.
- A new person's main manager is the inviter's own record (or `managerId`), through `setManagers`. An existing person is never changed by an invitation except for filling in an empty email address; a different address, a person who already signs in, and a second person of the same name (without `newPerson`) are refused with a message. If the person cannot be made the invitation is cancelled, as it is when its roles cannot be set.
- No person is made while shift planning is off: the invitation is then only a login, as before.
- New switch `people invite` (owner, admin and manager; preset `invite_people`). It lets someone send these invitations without `settings write` or `hr`: roles only up to what the inviter holds (`checkGive`), positions only inside the reach they plan for. The built-in manager role also gets `invitation create|cancel` in the sign-in library's own table of roles, which that library asks for; its organization routes stay closed. A business's own role with `people invite` and none of the three built-in roles is refused by the library for now.
- Back office: the Team form has the new fields; someone with `people invite` but not `settings write` gets a page "Invite someone" (`#invite`, `GET /team/invite-options`). Shifty's person form links to `#team/<person id>`, which opens the form with that person chosen.
- Nothing private goes through an invitation: national number, address and bank account are typed by the person after they have signed in.
- Phase 2, own details: `GET`/`PUT /my/details` (`apps/server/src/my-details-routes.ts`, any role, `APP_ONLY`, shift planning on). "Me" is the person the login is linked to, never an id from the request. John's rule: a signed-in person sees their own national number, bank account and address with no extra password step (the GKS 2.0 documents ask for a till login and the INSZ of till users, nothing about viewing one's own data). It uses the same cleaners, sealing and contexts as the `hr` routes, so what a person saves is what Dimona and the till read. `PUT` changes only the fields it names (empty takes one away), checks all of them before writing any, and is refused with a plain sentence when the server has no seal key. Every look and save is a security-log line (`my_details.read`, `my_details.changed`) naming the fields and never a value; a login may save 10 times and look 60 times a minute (`429` after). A test reads the security log, the change history and the events for every value saved.

- Phase 3, the "About you" page: `#welcome` in the phone app (`apps/web/src/screens/Welcome.tsx`, also reachable from You, About you, and from the Home nudge). It reads and saves through `/my/details`, sends only what changed, and every field is optional. Home (apps with shift planning on) shows a short nudge with a link while any of the three details is missing; the nudge sends nothing and is the only reminder (D7). Shifty's People list and person page say "Details: done / 2 of 3 / not yet" and, on the person page, which of the three are given, from `GET /people/details-status` (`staff read`; yes or no per person, never a value). The company setting `people.detailsRequired` (off until chosen; `PUT /people/details-required`, `settings write`, a switch in the People list for owners and admins) only takes the "Later" button away: no screen, roster, clock or sign-in is closed by missing details. The two `/people/details-*` routes are registered before `/people/:id`.

## Phase 4: add a member as a person

`POST /team/members/:id/person` (`settings write`, Team screen button "Add as a person") gives a login with no person one, through `personForLogin` in `packages/staff/src/invited.ts`: a live person without a login and with the same email is joined, otherwise a new person is made from the login's name and email. `GET /team` answers `shiftsOn` and each member's `person`. Resending the invitation mail was already built (`POST /team/invitations/:id/resend`, PR 286).

## Not built

- The Dimona list flagging a missing national number when the details are required (the setting only removes "Later" for now), the page opening by itself right after joining (Home shows the nudge instead), and a tick box per invitation for which details to ask for (D3: the page asks all three).
- "Add as a person" for a member who has no person record.
- A business's own role with `people invite` that holds none of the built-in roles can not yet send an invitation (the sign-in library refuses unknown role names); give such a person the built-in manager role as well, or an owner invites.
