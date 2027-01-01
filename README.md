# Photographer Portfolio

My own photography portfolio, which I both **designed** and **developed** from scratch.

## Quick Start

### Requirements

- Node.js >= 22
- npm >= 10

### Setup

1. **Install dependencies:**

    ```bash
    npx pnpm install
    ```

2. **Configure environment:**

    ```bash
    cp .env.example .env
    ```

3. **Start development:**
    ```bash
    npx pnpm run dev
    ```

### Build

1. **Generate build:**

    ```bash
    npm run build:site
    ```

    Plain files in `dist`, every page written with what is published in Storyblok at that moment, under the site's real
    address (`npm run build` keeps the one of `.env`). A change in Storyblok goes online with the next build.

2. **Start preview:**

    ```bash
    npx pnpm preview
    ```

### Put online

```bash
npm run deploy       # the test address, https://portfolio.teogravel.workers.dev
npm run deploy:prod  # the real site, https://www.teogravel.com, from `env/production` only
```

Builds the site and sends it to Cloudflare (`wrangler.jsonc`), the first time after `npx wrangler@4 login`. Nothing goes
online otherwise : neither a push, nor a change in Storyblok. The work is done and tried on `master`, then merged into
`env/production` to go online.

### Checks

```bash
npm run check      # types
npm test           # small functions, nothing to start before
npm run test:site  # every page and the booking form, the site running (no mail is sent)
```

`SITE=https://…` tests another address, `CHROME=…` says where Chrome is.

## Storyblok

### Login

```bash
npx pnpm storyblok login
```

### Logout

```bash
npx pnpm storyblok logout
```

### Send the data

```bash
npm run sb:doctor  # the texts of the code, all translated ?
npm run sb:save    # keeps a copy of the whole space in scripts/storyblok/space
npm run sb:plan    # what the space lacks, nothing sent
npm run sb:sync    # sends it, once confirmed
```

`STORYBLOK_OAUTH_TOKEN` : a personal access token (Storyblok, account settings). What is already in the space is never
changed nor deleted. The texts are those of `src/assets/locales/local` ; once sent, Storyblok's go before the code's,
from the next build on.

To make the space again in an empty one : `sb:save`, then its `STORYBLOK_SPACE_ID` in `.env`, then `sb:sync` (blocks,
texts, pages ; the pictures stay those of the first space). In the same space, `npm run sb:sync -- --restore` puts back
what it has lost since the copy.

### Types

```bash
npx pnpm sb-types
```
