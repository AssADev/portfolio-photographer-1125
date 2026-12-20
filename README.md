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
    npx pnpm build
    ```

2. **Start preview:**

    ```bash
    npx pnpm preview
    ```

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

### Types

```bash
npx pnpm sb-types
```
