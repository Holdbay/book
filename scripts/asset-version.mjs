// Writes src/asset-version.ts with a short hash of the CSS and JS, so a new
// deploy changes their URLs and no browser or edge cache serves an old copy.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const files = ["public/assets/app.css", "public/assets/book.js"];
const hash = createHash("sha256");
for (const f of files) hash.update(readFileSync(f));
const v = hash.digest("hex").slice(0, 10);
writeFileSync("src/asset-version.ts", `export const ASSET_V = "${v}";\n`);
console.log("asset version", v);
