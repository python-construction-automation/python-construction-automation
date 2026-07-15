const path = require("path");
const fs = require("fs");
const syntaxHighlight = require("@11ty/eleventy-plugin-syntaxhighlight");
const markdownIt = require("markdown-it");
const markdownItAnchor = require("markdown-it-anchor");
const markdownItAttrs = require("markdown-it-attrs");
const markdownItFootnote = require("markdown-it-footnote");
const markdownItTaskLists = require("markdown-it-task-lists");
const markdownItKatex = require("@iktakahiro/markdown-it-katex");

const SITE_URL = "https://www.construction-automation.org";

function slugify(str) {
  return String(str)
    .toLowerCase()
    .replace(/[^\w\s/-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

function deriveTitleFromMarkdown(content) {
  const match = content.match(/^#\s+(.+?)\s*$/m);
  return match ? match[1].trim() : null;
}

function deriveDescriptionFromMarkdown(content) {
  const lines = content.split(/\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith("#")) continue;
    if (line.startsWith("```")) continue;
    if (line.startsWith("|")) continue;
    return line.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").slice(0, 200);
  }
  return "";
}

module.exports = function (eleventyConfig) {
  eleventyConfig.addPlugin(syntaxHighlight, {
    preAttributes: { tabindex: 0 },
  });

  const md = markdownIt({
    html: true,
    linkify: true,
    typographer: true,
    breaks: false,
  })
    .use(markdownItAnchor, {
      level: [2, 3, 4],
      permalink: markdownItAnchor.permalink.headerLink({
        safariReaderFix: true,
      }),
      slugify,
    })
    .use(markdownItAttrs)
    .use(markdownItFootnote)
    .use(markdownItTaskLists, { enabled: true, label: true, labelAfter: false })
    .use(markdownItKatex, { throwOnError: false, errorColor: "#b91c1c" });

  // Wrap tables in a horizontally scrollable container.
  const defaultTableOpen =
    md.renderer.rules.table_open ||
    function (tokens, idx, options, env, self) {
      return self.renderToken(tokens, idx, options);
    };
  const defaultTableClose =
    md.renderer.rules.table_close ||
    function (tokens, idx, options, env, self) {
      return self.renderToken(tokens, idx, options);
    };
  md.renderer.rules.table_open = function (tokens, idx, options, env, self) {
    return `<div class="table-scroll">` + defaultTableOpen(tokens, idx, options, env, self);
  };
  md.renderer.rules.table_close = function (tokens, idx, options, env, self) {
    return defaultTableClose(tokens, idx, options, env, self) + `</div>`;
  };

  // Add an accessible language label + copy button hook to <pre>.
  // The Prism-decorated <pre> arrives via eleventy-plugin-syntaxhighlight;
  // we leave a stable class and let client JS inject the copy button.
  const defaultFence = md.renderer.rules.fence;
  md.renderer.rules.fence = function (tokens, idx, options, env, self) {
    const token = tokens[idx];
    const info = (token.info || "").trim();
    const lang = info.split(/\s+/)[0] || "";
    if (lang === "mermaid") {
      // Render Mermaid blocks as a plain <pre class="mermaid"> for client-side init.
      return `<pre class="mermaid">${md.utils.escapeHtml(token.content)}</pre>`;
    }
    let rendered = defaultFence(tokens, idx, options, env, self);
    if (lang) {
      rendered = rendered.replace(
        /^<pre(\s[^>]*)?>/,
        (m, attrs = "") =>
          `<div class="code-block" data-lang="${md.utils.escapeHtml(lang)}"><button class="code-copy" type="button" aria-label="Copy code">Copy</button><pre${attrs}>`,
      );
      rendered = rendered.replace(/<\/pre>\s*$/, "</pre></div>");
    } else {
      rendered = rendered.replace(
        /^<pre(\s[^>]*)?>/,
        (m, attrs = "") =>
          `<div class="code-block"><button class="code-copy" type="button" aria-label="Copy code">Copy</button><pre${attrs}>`,
      );
      rendered = rendered.replace(/<\/pre>\s*$/, "</pre></div>");
    }
    return rendered;
  };

  eleventyConfig.setLibrary("md", md);

  // Pass-through copies.
  eleventyConfig.addPassthroughCopy({ "assets": "assets" });
  eleventyConfig.addPassthroughCopy("manifest.webmanifest");
  eleventyConfig.addPassthroughCopy("service-worker.js");
  eleventyConfig.addPassthroughCopy("robots.txt");
  eleventyConfig.addPassthroughCopy("favicon.ico");
  eleventyConfig.addPassthroughCopy("51c69426779d5359606fc4d039e59abf.txt");
  eleventyConfig.addPassthroughCopy({ "node_modules/katex/dist/katex.min.css": "assets/vendor/katex/katex.min.css" });
  eleventyConfig.addPassthroughCopy({ "node_modules/katex/dist/fonts": "assets/vendor/katex/fonts" });

  eleventyConfig.addWatchTarget("assets/");

  // Layout aliases.
  eleventyConfig.addLayoutAlias("base", "layouts/base.njk");
  eleventyConfig.addLayoutAlias("page", "layouts/page.njk");
  eleventyConfig.addLayoutAlias("article", "layouts/article.njk");

  // Filters.
  eleventyConfig.addFilter("absUrl", (url) => {
    if (!url) return SITE_URL;
    if (url.startsWith("http")) return url;
    return SITE_URL.replace(/\/$/, "") + (url.startsWith("/") ? url : "/" + url);
  });

  eleventyConfig.addFilter("readableDate", (date) => {
    const d = date instanceof Date ? date : new Date(date);
    return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
  });

  eleventyConfig.addFilter("dateToFormat", (date, format) => {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    if (isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
    if (format === "yyyy-MM-dd") return d.toISOString().slice(0, 10);
    return d.toISOString();
  });

  eleventyConfig.addFilter("trimSlash", (s) => String(s || "").replace(/^\/+|\/+$/g, ""));

  eleventyConfig.addFilter("startsWith", (s, prefix) => String(s || "").indexOf(String(prefix || "")) === 0);

  eleventyConfig.addFilter("describe", (content) => {
    if (!content) return "";
    // Strip HTML tags, collapse whitespace, take the first ~180 chars.
    const text = String(content).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return text.slice(0, 180);
  });

  // Collections.
  eleventyConfig.addCollection("docPages", (collectionApi) => {
    return collectionApi
      .getAll()
      .filter((item) => item.inputPath.includes("/content/"))
      .sort((a, b) => a.url.localeCompare(b.url));
  });

  eleventyConfig.addCollection("topSections", (collectionApi) => {
    return collectionApi
      .getAll()
      .filter((item) => {
        if (!item.inputPath.includes("/content/")) return false;
        // Top-level section index pages have exactly two URL segments + trailing slash.
        const segments = item.url.split("/").filter(Boolean);
        return segments.length === 1;
      })
      .sort((a, b) => a.url.localeCompare(b.url));
  });

  return {
    dir: {
      input: ".",
      includes: "_includes",
      data: "_data",
      output: "_site",
    },
    pathPrefix: "/",
    htmlTemplateEngine: "njk",
    markdownTemplateEngine: "njk",
    templateFormats: ["njk", "md", "html", "11ty.js"],
  };
};
