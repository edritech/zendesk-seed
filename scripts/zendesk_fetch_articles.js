#!/usr/bin/env node
/**
 * Fetch all Zendesk Guide (Help Center) articles.
 *
 * Auth:
 * - API token: ZENDESK_EMAIL + ZENDESK_API_TOKEN
 * - OAuth: ZENDESK_OAUTH_TOKEN
 *
 * Required:
 * - ZENDESK_SUBDOMAIN
 *
 * Optional:
 * - OUTPUT_PATH (default ./articles.json)
 * - PER_PAGE (default 100)
 */

import fs from "node:fs";
import path from "node:path";

function getEnv(name, { required = false, defaultValue } = {}) {
  const v = process.env[name];
  if (v == null || v === "") {
    if (required) throw new Error(`Missing required env var: ${name}`);
    return defaultValue;
  }
  return v;
}

function toBasicAuth(email, apiToken) {
  const raw = `${email}/token:${apiToken}`;
  return Buffer.from(raw, "utf8").toString("base64");
}

function stripLeadingSlash(s) {
  return s.startsWith("/") ? s.slice(1) : s;
}

function normalizeSubdomain(input) {
  let s = String(input).trim();
  s = s.replace(/^https?:\/\//i, "");
  s = s.replace(/\/.*$/, "");
  s = s.replace(/\.zendesk\.com$/i, "");
  return s;
}

async function zdRequest({ subdomain, method, endpoint, headers = {} }) {
  const url = `https://${subdomain}.zendesk.com/${stripLeadingSlash(endpoint)}`;
  const res = await fetch(url, {
    method,
    headers: {
      "user-agent": "zendesk-seed/0.0.0 (+local-script)",
      accept: "application/json",
      ...headers
    }
  });

  const contentType = res.headers.get("content-type") || "";
  const text = await res.text();
  const isHtml = contentType.includes("text/html") || /^\s*</.test(text);
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }

  if (!res.ok) {
    if (isHtml && /Just a moment|cf-.*challenge|cloudflare/i.test(text)) {
      throw new Error(
        `Request was blocked by an anti-bot/WAF challenge (HTML response) for ${method} ${endpoint}.\n` +
          `This usually means the Zendesk domain is protected by Cloudflare or similar.\n` +
          `Try running from a different network/IP, whitelisting your IP in your security/WAF settings, or using an OAuth token with an official integration.\n` +
          `First bytes:\n${text.slice(0, 300)}`
      );
    }
    const details = json?.error || json?.description || json?.message || text;
    throw new Error(
      `Zendesk API error ${res.status} ${res.statusText} for ${method} ${endpoint}\n${details}`
    );
  }
  return json;
}

function buildAuthHeaders() {
  const oauth = getEnv("ZENDESK_OAUTH_TOKEN");
  if (oauth) return { authorization: `Bearer ${oauth}` };

  const email = getEnv("ZENDESK_EMAIL", { required: true });
  const apiToken = getEnv("ZENDESK_API_TOKEN", { required: true });
  return { authorization: `Basic ${toBasicAuth(email, apiToken)}` };
}

function writeJson(outPath, data) {
  const abs = path.isAbsolute(outPath) ? outPath : path.join(process.cwd(), outPath);
  fs.writeFileSync(abs, JSON.stringify(data, null, 2) + "\n", "utf8");
  return abs;
}

async function fetchAllArticles({ subdomain, authHeaders, perPage }) {
  const articles = [];
  let nextPage = 1;
  let pageCount = 0;

  while (true) {
    pageCount += 1;
    const endpoint = `/api/v2/help_center/articles.json?per_page=${encodeURIComponent(
      String(perPage)
    )}&page=${encodeURIComponent(String(nextPage))}`;

    const json = await zdRequest({
      subdomain,
      method: "GET",
      endpoint,
      headers: authHeaders
    });

    const pageArticles = Array.isArray(json?.articles) ? json.articles : [];
    articles.push(...pageArticles);

    const next = json?.next_page;
    console.log(
      `Fetched page ${pageCount} (page=${nextPage}) -> ${pageArticles.length} articles (total=${articles.length})`
    );

    if (!next) break;
    // next_page is a full URL; extract its "page" parameter.
    const u = new URL(next);
    const np = u.searchParams.get("page");
    if (!np) break;
    nextPage = Number(np);
    if (!Number.isFinite(nextPage) || nextPage <= 0) break;
  }

  return articles;
}

async function main() {
  const subdomain = normalizeSubdomain(getEnv("ZENDESK_SUBDOMAIN", { required: true }));
  const outputPath = getEnv("OUTPUT_PATH", { defaultValue: "./articles.json" });
  const perPage = Number(getEnv("PER_PAGE", { defaultValue: "100" }));
  const authHeaders = buildAuthHeaders();

  console.log(`Fetching Help Center articles from subdomain="${subdomain}"`);

  const articles = await fetchAllArticles({ subdomain, authHeaders, perPage });

  const savedTo = writeJson(outputPath, {
    fetched_at: new Date().toISOString(),
    count: articles.length,
    articles
  });

  console.log(`Saved ${articles.length} articles to: ${savedTo}`);
}

main().catch((err) => {
  const msg = err?.stack || String(err);
  const cause = err?.cause ? `\nCause: ${err.cause?.stack || String(err.cause)}` : "";
  console.error(msg + cause);
  process.exitCode = 1;
});

