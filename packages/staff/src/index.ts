// Who files Dimona (ADR 0004): still parked, nothing uses it until Dimona is built (CLAUDE.md, "Reserved").
export * from "./dimona-mode.ts";
export {
  invitePerson,
  linkInvitedLogin,
  peopleOfInvitations,
  peopleToInvite,
  personForLogin,
  type InvitedPerson,
  type InvitePersonInput,
} from "./invited.ts";
export {
  DAYS,
  formatDay,
  hoursText,
  parseDay,
  parseHours,
  readHours,
  storeHours,
  type Day,
  type HoursText,
  type OpeningHours,
  type Period,
} from "./hours.ts";
export { addSite, listSites, todayOf, updateSite, type SiteInput, type SiteView } from "./sites.ts";
export {
  addPosition,
  addUsualPositions,
  listPositions,
  removePositions,
  updatePosition,
  USUAL_POSITIONS,
  type PositionView,
} from "./positions.ts";
export {
  allManagers,
  AUTHORITIES,
  managersFor,
  managersOf,
  myTeam,
  MAX_EXTRA_MANAGERS,
  passReportsUp,
  setManagers,
  teamOf,
  type Authority,
  type ManagerInput,
  type ManagerLink,
  type TeamView,
} from "./managers.ts";
export {
  addContract,
  addPerson,
  CONTRACT_KINDS,
  correctContract,
  currentContract,
  getPerson,
  linkLoginByEmail,
  listPeople,
  removeContract,
  updatePerson,
  type ContractInput,
  type ContractKind,
  type ContractView,
  type PersonInput,
  type PersonView,
} from "./people.ts";
