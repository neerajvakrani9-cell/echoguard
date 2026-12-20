import { readdir, readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const production = process.argv.includes("--production");
const files = ["app.js", "server.js"];
for (const folder of ["services", "public", ...(production ? [] : ["scripts", "test"])]) {
  for (const entry of await readdir(new URL(folder + "/", root), { withFileTypes: true })) {
    if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) files.push(folder + "/" + entry.name);
  }
}
for (const file of files) {
  const check = spawnSync(process.execPath, ["--check", fileURLToPath(new URL(file, root))], { stdio: "inherit" });
  if (check.error || check.status !== 0) process.exit(1);
}
if (production) {
  for (const file of ["index.html", "about.html"]) {
    const html = await readFile(new URL("public/" + file, root), "utf8");
    for (const [, link] of html.matchAll(/(?:src|href)="\/([^"]+)"/g)) {
      await readFile(new URL("public/" + (link || "index.html"), root));
    }
  }
  await readFile(new URL("migrations/001-community.sql", root));
}
console.log(`Checked ${files.length} JavaScript files${production ? " and static assets" : ""}.`);
