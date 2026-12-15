// The library ships no types; ours are in web-push.d.ts. A reference (not an import) is what makes them travel to
// every package that type-checks this file, and it is erased when Node runs it.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./web-push.d.ts" />
/* The one file that imports the library. */
export { generateRequestDetails, generateVAPIDKeys } from "web-push";
