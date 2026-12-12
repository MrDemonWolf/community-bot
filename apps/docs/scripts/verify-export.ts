import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// GitHub Pages serves the export below a project path, including legacy bookmarks.
const base = process.env.GITHUB_ACTIONS === "true" ? "/community-bot/" : "/";
const read = (file: string) => readFileSync(join("out", file), "utf8");
const home = read("index.html");
assert(home.includes(`src="${base}brand/logo.svg"`), "The guide logo must use the Pages base path");
assert(read("docs/index.html").includes(`content="0;url=${base}"`), "The previous docs home must redirect to the guide");

for (const file of readdirSync("out", { recursive: true, encoding: "utf8" })) {
  if (!file.endsWith("index.html")) continue;
  // Next can preconnect to the host root without requesting a page there.
  const html = read(file).replace(/<link rel="preconnect"[^>]*>/g, "");
  for (const [, href] of html.matchAll(/(?:href|src|content)="(?:0;url=)?(\/[^"]*)"/g)) {
    assert(href.startsWith(base), `${file} links outside the docs base at ${href}`);
    const [path, anchor] = href.slice(base.length).split("#");
    const target = !path || path.endsWith("/") ? path + "index.html" : path;
    assert(existsSync(join("out", target)), `${file} links to missing ${target}`);
    if (anchor) assert(read(target).includes(`id="${anchor}"`), `${file} links to missing section ${href}`);
  }
}
console.log("Checked documentation paths, assets and redirect targets.");
