const fs = require("fs");
const path = require("path");

function deriveTitleFromMarkdown(filepath) {
  try {
    const content = fs.readFileSync(filepath, "utf8");
    const match = content.match(/^#\s+(.+?)\s*$/m);
    return match ? match[1].trim() : null;
  } catch (e) {
    return null;
  }
}

function deriveDescriptionFromMarkdown(filepath) {
  try {
    const content = fs.readFileSync(filepath, "utf8");
    const lines = content.split(/\n/);
    let inCode = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (line.startsWith("```")) {
        inCode = !inCode;
        continue;
      }
      if (inCode) continue;
      if (!line) continue;
      if (line.startsWith("#")) continue;
      if (line.startsWith("|")) continue;
      const cleaned = line
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/[*_`]/g, "");
      // Search-result-friendly length: clip at last word boundary <= 155 chars,
      // append an ellipsis only when we actually truncated.
      if (cleaned.length <= 155) return cleaned;
      const slice = cleaned.slice(0, 155);
      const cut = slice.lastIndexOf(" ");
      return slice.slice(0, cut > 100 ? cut : 155).trimEnd() + "…";
    }
  } catch (e) {
    // ignore
  }
  return "";
}

module.exports = {
  layout: "article",
  eleventyComputed: {
    title: (data) => {
      if (data.title) return data.title;
      if (data.page && data.page.inputPath) {
        return deriveTitleFromMarkdown(data.page.inputPath) || data.page.fileSlug;
      }
      return data.page ? data.page.fileSlug : "";
    },
    description: (data) => {
      if (data.description) return data.description;
      if (data.page && data.page.inputPath) {
        return deriveDescriptionFromMarkdown(data.page.inputPath);
      }
      return "";
    },
    permalink: (data) => {
      // Strip the leading 'content/' from the default permalink so URLs match
      // the in-content links (e.g. /automated-document-ingestion-parsing/...).
      const inputPath = data.page && data.page.inputPath ? data.page.inputPath : "";
      const idx = inputPath.indexOf("/content/");
      if (idx === -1) return undefined;
      const rel = inputPath.slice(idx + "/content/".length);
      const dir = path.dirname(rel);
      return "/" + (dir === "." ? "" : dir + "/") + "index.html";
    },
  },
};
