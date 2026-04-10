#!/usr/bin/env node
/**
 * Zendesk Guide seeder: categories -> sections -> articles
 *
 * Auth:
 * - API token: ZENDESK_EMAIL + ZENDESK_API_TOKEN
 * - OAuth: ZENDESK_OAUTH_TOKEN
 *
 * Required:
 * - ZENDESK_SUBDOMAIN
 *
 * Optional:
 * - ZENDESK_LOCALE (default en-us)
 * - ZENDESK_BRAND_ID (if you need a non-default help center)
 * - SEED_DATA_PATH (default ./seed-data.json)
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
  // Zendesk expects: "email/token:API_TOKEN"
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

async function zdRequest({ subdomain, method, endpoint, body, headers = {} }) {
  const url = `https://${subdomain}.zendesk.com/${stripLeadingSlash(endpoint)}`;
  const res = await fetch(url, {
    method,
    headers: {
      "content-type": "application/json",
      "user-agent": "zendesk-seed/0.0.0 (+local-script)",
      accept: "application/json",
      ...headers
    },
    body: body ? JSON.stringify(body) : undefined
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

async function createCategory({ subdomain, authHeaders, locale, brandId, name, description }) {
  const endpoint = brandId
    ? `/api/v2/help_center/brands/${brandId}/categories.json`
    : `/api/v2/help_center/categories.json`;

  const body = {
    category: {
      name,
      description,
      locale
    }
  };

  const json = await zdRequest({
    subdomain,
    method: "POST",
    endpoint,
    headers: authHeaders,
    body
  });
  return json.category;
}

async function createSection({ subdomain, authHeaders, locale, categoryId, name, description }) {
  const endpoint = `/api/v2/help_center/categories/${categoryId}/sections.json`;
  const body = {
    section: {
      name,
      description,
      locale
    }
  };

  const json = await zdRequest({
    subdomain,
    method: "POST",
    endpoint,
    headers: authHeaders,
    body
  });
  return json.section;
}

function markdownToHtml(md) {
  // Keep this dependency-free and simple.
  // Zendesk accepts HTML for article body. This minimal converter handles paragraphs and line breaks.
  // If you need full Markdown, swap this for a real parser (marked/markdown-it).
  const escaped = md
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

  const blocks = escaped
    .split(/\n{2,}/g)
    .map((b) => b.trim())
    .filter(Boolean)
    .map((b) => `<p>${b.replaceAll("\n", "<br/>")}</p>`);

  return blocks.join("\n");
}

async function listPermissionGroups({ subdomain, authHeaders }) {
  // https://developer.zendesk.com/api-reference/help_center/help-center-api/permission_groups/
  const endpoint = `/api/v2/help_center/permission_groups.json`;
  const json = await zdRequest({
    subdomain,
    method: "GET",
    endpoint,
    headers: authHeaders
  });
  return Array.isArray(json?.permission_groups) ? json.permission_groups : [];
}

async function resolvePermissionGroupId({ subdomain, authHeaders }) {
  // Many accounts require permission_group_id when creating articles.
  const fromEnv = getEnv("ZENDESK_PERMISSION_GROUP_ID");
  if (fromEnv) return Number(fromEnv);

  const groups = await listPermissionGroups({ subdomain, authHeaders });
  if (!groups.length) {
    throw new Error(
      "Your Zendesk requires permission_group_id for articles, but no permission groups were returned.\n" +
        "Set ZENDESK_PERMISSION_GROUP_ID in .env to a valid permission group id."
    );
  }

  // Prefer a group that sounds like it's the default for end users.
  const preferred =
    groups.find((g) => /everyone|all users|all/i.test(String(g?.name ?? ""))) ?? groups[0];
  return Number(preferred.id);
}

function resolveUserSegmentId() {
  // Some accounts require user_segment_id on create. The API error suggests null makes it public.
  // Env may be: "null" or a numeric id.
  const fromEnv = getEnv("ZENDESK_USER_SEGMENT_ID");
  if (fromEnv == null) return null;
  const trimmed = String(fromEnv).trim().toLowerCase();
  if (trimmed === "null") return null;
  const n = Number(fromEnv);
  return Number.isFinite(n) ? n : null;
}

async function createArticle({
  subdomain,
  authHeaders,
  locale,
  sectionId,
  title,
  bodyHtml,
  labels,
  permissionGroupId,
  userSegmentId
}) {
  const endpoint = `/api/v2/help_center/sections/${sectionId}/articles.json`;
  const body = {
    article: {
      title,
      body: bodyHtml,
      locale,
      permission_group_id: permissionGroupId,
      user_segment_id: userSegmentId,
      ...(Array.isArray(labels) && labels.length ? { label_names: labels } : {})
    }
  };

  const json = await zdRequest({
    subdomain,
    method: "POST",
    endpoint,
    headers: authHeaders,
    body
  });
  return json.article;
}

function readSeedData(seedPath) {
  const abs = path.isAbsolute(seedPath) ? seedPath : path.join(process.cwd(), seedPath);
  const raw = fs.readFileSync(abs, "utf8");
  const json = JSON.parse(raw);
  if (!json || typeof json !== "object" || !Array.isArray(json.categories)) {
    throw new Error(`Seed data must be JSON with { "categories": [...] }. Got: ${abs}`);
  }
  return json;
}

function buildAuthHeaders() {
  const oauth = getEnv("ZENDESK_OAUTH_TOKEN");
  if (oauth) {
    return { authorization: `Bearer ${oauth}` };
  }

  const email = getEnv("ZENDESK_EMAIL", { required: true });
  const apiToken = getEnv("ZENDESK_API_TOKEN", { required: true });
  return { authorization: `Basic ${toBasicAuth(email, apiToken)}` };
}

async function main() {
  const subdomain = normalizeSubdomain(getEnv("ZENDESK_SUBDOMAIN", { required: true }));
  const locale = getEnv("ZENDESK_LOCALE", { defaultValue: "en-us" });
  const brandId = getEnv("ZENDESK_BRAND_ID");
  const seedPath = getEnv("SEED_DATA_PATH", { defaultValue: "./seed-data.json" });

  const authHeaders = buildAuthHeaders();
  const seed = readSeedData(seedPath);
  const permissionGroupId = await resolvePermissionGroupId({ subdomain, authHeaders });
  const userSegmentId = resolveUserSegmentId();

  console.log(`Seeding Zendesk Guide on subdomain="${subdomain}" locale="${locale}"`);
  if (brandId) console.log(`Using brand help center brand_id=${brandId}`);
  console.log(`Seed data: ${seedPath}`);
  console.log(`Using permission_group_id=${permissionGroupId} for created articles`);
  console.log(`Using user_segment_id=${userSegmentId === null ? "null" : userSegmentId} for created articles`);

  for (const cat of seed.categories) {
    const catName = cat?.name;
    if (!catName) throw new Error("Category missing required field: name");

    const createdCategory = await createCategory({
      subdomain,
      authHeaders,
      locale,
      brandId,
      name: catName,
      description: cat?.description ?? ""
    });
    console.log(`Created category: ${createdCategory.id} "${createdCategory.name}"`);

    const sections = Array.isArray(cat.sections) ? cat.sections : [];
    for (const sec of sections) {
      const secName = sec?.name;
      if (!secName) throw new Error(`Section missing required field: name (category=${catName})`);

      const createdSection = await createSection({
        subdomain,
        authHeaders,
        locale,
        categoryId: createdCategory.id,
        name: secName,
        description: sec?.description ?? ""
      });
      console.log(`  Created section: ${createdSection.id} "${createdSection.name}"`);

      const articles = Array.isArray(sec.articles) ? sec.articles : [];
      for (const art of articles) {
        const title = art?.title;
        if (!title) {
          throw new Error(`Article missing required field: title (category=${catName}, section=${secName})`);
        }

        const md = art?.body_markdown ?? "";
        const bodyHtml = art?.body_html ?? markdownToHtml(md);
        const labels = art?.labels;

        const createdArticle = await createArticle({
          subdomain,
          authHeaders,
          locale,
          sectionId: createdSection.id,
          title,
          bodyHtml,
          labels,
          permissionGroupId: Number(art?.permission_group_id ?? permissionGroupId),
          userSegmentId:
            art && Object.prototype.hasOwnProperty.call(art, "user_segment_id")
              ? art.user_segment_id
              : userSegmentId
        });
        console.log(`    Created article: ${createdArticle.id} "${createdArticle.title}"`);
      }
    }
  }

  console.log("Done.");
}

main().catch((err) => {
  const msg = err?.stack || String(err);
  const cause = err?.cause ? `\nCause: ${err.cause?.stack || String(err.cause)}` : "";
  console.error(msg + cause);
  process.exitCode = 1;
});

