# Zendesk Guide category/article generator

Creates Help Center **categories**, then **sections**, then **articles** via the Zendesk API.

## Requirements

- Node.js **18+**
- A Zendesk account with Guide enabled
- Auth via either:
  - API token (recommended), or
  - OAuth access token

## Setup

1) Copy env template:

```bash
cp .env.example .env
```

2) Edit `.env` and set at least:

- `ZENDESK_SUBDOMAIN`
- Either:
  - `ZENDESK_EMAIL` + `ZENDESK_API_TOKEN`, or
  - `ZENDESK_OAUTH_TOKEN`

3) Optionally edit seed content in `seed-data.json`.

## Run

Using the shell wrapper (loads `.env` if present):

```bash
./scripts/zendesk_seed.sh
```

Or directly with Node:

```bash
npm run seed
```

## Fetch all existing articles

This will download all Help Center articles (paginated) and write them to `./articles.json` by default:

```bash
./scripts/zendesk_fetch_articles.sh
```

Optional env vars:

- `OUTPUT_PATH` (default `./articles.json`)
- `PER_PAGE` (default `100`)

## Seed data format

Edit `seed-data.json`:

- `categories[].name` (required)
- `categories[].sections[].name` (optional, but required if you want articles)
- `categories[].sections[].articles[].title` (required)
- `body_markdown` (preferred) or `body_html`
- `labels` (optional array of strings)

