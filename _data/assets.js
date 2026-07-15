/**
 * assets.js — content-hash first-party (and locally precached vendor) assets so
 * that CSS/JS served under fixed names can be cache-busted with a `?v=<hash>`
 * query string. This defeats the service worker's cache-first strategy for
 * stale styling after a deploy: a changed file gets a new hash, hence a new URL.
 *
 * Each key exports a 10-char slice of the sha1 of the file's content. For CSS
 * that pulls in partials via `@import`, we hash the combined content of the
 * parent plus every imported file so edits to a partial also bump the parent.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = __dirname + "/..";

function readFileSafe(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    return "";
  }
}

// Collect the parent CSS plus any files it @imports (recursively), returning the
// concatenated source so a change in any partial changes the parent's hash.
function combinedCssSource(file, seen) {
  seen = seen || new Set();
  const abs = path.resolve(file);
  if (seen.has(abs)) return "";
  seen.add(abs);

  const src = readFileSafe(abs);
  let combined = src;

  const importRe = /@import\s+(?:url\()?["']?([^"')]+)["']?\)?\s*;?/g;
  let match;
  while ((match = importRe.exec(src)) !== null) {
    const spec = match[1].trim();
    if (/^https?:\/\//i.test(spec) || spec.startsWith("//")) continue; // remote, skip
    const importPath = path.resolve(path.dirname(abs), spec);
    combined += "\n" + combinedCssSource(importPath, seen);
  }
  return combined;
}

function hash(content) {
  return crypto.createHash("sha1").update(content, "utf8").digest("hex").slice(0, 10);
}

function hashCss(relPath) {
  return hash(combinedCssSource(path.join(ROOT, relPath)));
}

function hashFile(relPath) {
  return hash(readFileSafe(path.join(ROOT, relPath)));
}

module.exports = {
  // First-party assets.
  siteCss: hashCss("assets/css/site.css"),
  siteJs: hashFile("assets/js/site.js"),
  // Locally precached vendor asset (served first-party from /assets/vendor/).
  katexCss: hashFile("node_modules/katex/dist/katex.min.css"),
};
