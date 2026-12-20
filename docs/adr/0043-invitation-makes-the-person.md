# 0043: An invitation that makes the person

Status: accepted (20 Dec 2026, phase 1 of the plan "Invite that creates the person, and the onboarding form"; phases 2 to 4 not built)

## Context

A login (who signs in) and a person (who works here, with positions, shifts and private details) were two records, joined by hand or, since PR 341, by email address. John wants a manager to send one invitation that makes both, so that nobody ever links accounts, and later an "About you" page where the invited person fills in the private details themselves.

## Decision

- `POST /team/invitations` takes, besides the email and roles, an optional `name`, `phone`, `positionIds` and `managerId`, or a `staffId` to invite a person who is already in the list. The person record and the invitation are made together; the table `invitation_people` (migration 0098, `NOT_BACKED_UP`) keeps which person an invitation is for, by the invitation's id. The public invitation answer gets nothing new.
- On the first app open after joining, `linkInvitedLogin` (`packages/staff/src/invited.ts`) joins the login to the person its accepted invitation names. The email match of PR 341 runs after it and stays the fallback for invitations made without a person and for older ones. A login that already has a person, or a person that got another login meanwhile, is never touched.
- A new person's main manager is the inviter's own record (or `managerId`), through `setManagers`. An existing person is never changed by an invitation except for filling in an empty email address; a different address, a person who already signs in, and a second person of the same name (without `newPerson`) are refused with a message. If the person cannot be made the invitation is cancelled, as it is when its roles cannot be set.
- No person is made while shift planning is off: the invitation is then only a login, as before.
- New switch `people invite` (owner, admin and manager; preset `invite_people`). It lets someone send these invitations without `settings write` or `hr`: roles only up to what the inviter holds (`checkGive`), positions only inside the reach they plan for. The built-in manager role also gets `invitation create|cancel` in the sign-in library's own table of roles, which that library asks for; its organization routes stay closed. A business's own role with `people invite` and none of the three built-in roles is refused by the library for now.
- Back office: the Team form has the new fields; someone with `people invite` but not `settings write` gets a page "Invite someone" (`#invite`, `GET /team/invite-options`). Shifty's person form links to `#team/<person id>`, which opens the form with that person chosen.
- Nothing private goes through an invitation: national number, address and bank account are typed by the person after they have signed in (phase 2, not built).

## Not built

- The "About you" page and the routes it writes (`/my/details`), the "done / not yet" status next to people, and the business setting that makes the details required.
- "Add as a person" for a member who has no person record.
- A business's own role with `people invite` that holds none of the built-in roles can not yet send an invitation (the sign-in library refuses unknown role names); give such a person the built-in manager role as well, or an owner invites.
