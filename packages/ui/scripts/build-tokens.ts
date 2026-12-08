// Writes src/tokens.css from tokens.ts. A test fails if the committed file is out of date.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tokensStylesheet } from "../src/tokens.ts";

const header = "/* Generated from tokens.ts by scripts/build-tokens.ts. Do not edit by hand. */\n";
writeFileSync(fileURLToPath(new URL("../src/tokens.css", import.meta.url)), header + tokensStylesheet());
