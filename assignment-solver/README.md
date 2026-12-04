# Assignment Solver - Browser Extension

A browser extension that extracts, analyzes, and solves online assignment questions. It works with any AI provider listed on [models.dev](https://models.dev), including OpenAI, Google Gemini, Anthropic, DeepSeek, Groq, Mistral, xAI, OpenRouter, local servers, and hundreds more. Built for platforms like NPTEL and similar MOOC sites, with Chrome and Firefox support.

## Features

- **First-run setup**: a three-step guide on first open. Pick a provider, paste a key, and choose whether to auto-submit. Models are picked for you and can be changed in Settings, which can also rerun the guide.
- **Any provider, any model**: the provider and model lists are fetched live from models.dev. Nothing is hardcoded.
- **Per-stage configuration**: use a cheap, fast model for extraction and a stronger model for solving.
- **Bring your own key**: keys stay in `browser.storage.local`. There is no backend.
- **Endpoint overrides**: every provider gets a resolved completion endpoint, and you can edit it for self-hosted servers, proxies, Azure deployments, or gateways.
- **Reasoning controls**: none, low, medium, or high, mapped to each provider's reasoning API.
- **Structured output**: native JSON schema for Gemini, Anthropic, and OpenAI; JSON mode plus a schema prompt everywhere else.
- **Image-aware**: screenshots and embedded images are sent to models with vision. Text-only models get a note for each missing figure, those questions are marked Low in the panel, and auto-submit waits for you.
- **Provider quirks handled**: if a provider rejects images, JSON mode, temperature or reasoning settings, the request is retried without that feature. Bad keys and rate limits fail straight away with the provider's message.
- **Automatic splitting**: oversized pages and question sets are split recursively when a model hits its output limit.
- **Auto-fill and submit**: answers are applied to the page, with optional auto-submit. Auto-submit is skipped if any answer did not fill.
- **Survives page redesigns**: the extension does not depend on NPTEL class names. It tags every control with a `data-as-ref`, the model answers with those refs, and the fill step falls back to ids, then to matching option text inside the right question. Custom ARIA widgets, hidden styled inputs, framework-controlled fields and confirmation dialogs are handled. Every fill is read back, and unfilled questions are marked in the panel.
- **Five taf.sh themes**: Studio, Classic, Dump, Sleeck, and Material, with 23 accent combinations. Studio teal is the default.
- **System, light, and dark modes**: follow the OS by default, or pin the mode in Settings.

## Screenshots

Solved questions, filled and ready to submit:

![Solved assignment results](docs/screenshot-results.png)

Live progress while the provider extracts and solves:

![Solve progress](docs/screenshot-progress.png)

Main panel with no assignment open:

![Assignment solver side panel](docs/screenshot-main.png)

Provider, key, endpoint, model, and theme settings:

![Provider settings](docs/screenshot-settings.png)

DeepSeek selected as the extraction provider, with its completion endpoint resolved automatically:

![DeepSeek provider settings](docs/screenshot-deepseek.png)

Live provider catalog from models.dev:

![Provider catalog](docs/screenshot-providers.png)

## Todo

- [x] Modularise the codebase a bit (this was just for testing and this works better than I expected)
- [x] Firefox Support
- [x] Modular Build System
- [x] Add Gemini Model Selector
- [x] Better UI
- [x] Any provider from models.dev, not just Gemini
- [x] Keep working when NPTEL changes its page markup

## Prerequisites

- [Bun](https://bun.sh/) package manager
- An API key for at least one provider (Google AI Studio, OpenAI, Anthropic, DeepSeek, etc.)
- Chrome 123+ or Firefox 121+

## Installation

### 1. Clone and setup

```bash
git clone <repository-url>
cd assignment-solver
bun install
```

### 2. Build the extension

```bash
# Build both browsers
bun run build

# Or individually
bun run build:chrome
bun run build:firefox
```

### 3. Load in the browser

**Chrome:**

- Open `chrome://extensions/`
- Enable **Developer mode**
- Click **Load unpacked**
- Select `dist/chrome/`

**Firefox:**

- Open `about:debugging`
- Click **This Firefox**
- Click **Load Temporary Add-on**
- Select `dist/firefox/manifest.json`

### 4. Configure a provider

- Open the side panel and click the settings icon
- Pick a theme and an accent under **Appearance**, or leave the default Studio teal on System
- Pick a provider under **Provider access** (the list comes from models.dev)
- Paste the API key and, if needed, change the completion endpoint
- Pick providers and models for **Extraction** and **Solving**
- Click **Save changes**

The old single Gemini key and Gemini-only preferences are migrated automatically to the Google provider.

## Usage

1. Open an assignment page.
2. Open the extension side panel.
3. Click **Solve Assignment**.
4. Review the answers, and submit manually or enable **Auto-submit answers**.

## Development

```bash
bun run dev:chrome    # Watch mode for Chrome
bun run dev:firefox   # Watch mode for Firefox
bun run lint
bun run format
```

Build output goes to `dist/chrome/` and `dist/firefox/`.

## Architecture

The extension keeps platform, service, and UI concerns separate and wires everything through factory functions.

```text
public/
├── sidepanel.html                # Shell, states and settings sheet
├── tokens.css                    # Cobalt palette, type, spacing, motion
├── base.css                      # Reset, focus, selection, reduced motion
└── styles.css                    # Component styles and Hallmark stamp
src/
├── services/
│   ├── ai/
│   │   ├── index.js              # Generic AI service (extract/solve/complete)
│   │   ├── prompts.js            # Provider-agnostic prompts and content parts
│   │   ├── schema.js             # JSON schemas for extraction/solving
│   │   ├── parser.js             # Tolerant JSON parser + truncation repair
│   │   ├── transport.js          # Swappable fetch transport
│   │   ├── endpoints.js          # Protocol + base URL registry
│   │   └── adapters/             # gemini, openai, anthropic, cohere, azure
│   ├── catalog/
│   │   └── index.js              # models.dev fetch, normalize, cache
│   └── storage/
│       └── index.js              # Keys, endpoints, catalog cache, prefs
├── ui/
│   ├── index.js                  # Composition root
│   └── controllers/              # solve, settings, progress, detection, theme
├── background/                   # Message router and page handlers
├── content/                      # DOM extraction and answer application
└── platform/                     # Browser API adapters
```

### Adding a provider protocol

1. Add an adapter in `src/services/ai/adapters/`.
2. Register it in `src/services/ai/adapters/index.js`.
3. Map the provider's `npm` package or id to the protocol in `src/services/ai/endpoints.js`.

Providers that expose an OpenAI-compatible endpoint need no adapter at all. Add their base URL to `PROVIDER_BASE_URLS` only when models.dev does not include an `api` field.

### How a request flows

```text
SolveController
  → AIService.extract/solve
    → CatalogService (provider + model metadata)
    → Adapter.build (URL, headers, body)
    → Transport (fetch)
    → Adapter.parse + JSON parser
  → AnswerApplicator (DOM)
```

The network call happens from the side panel, which has host permissions for provider APIs. The background worker only handles page extraction, screenshots, and answer application.

## Chrome Web Store assets

The `store/` folder contains the listing pack:

- `store/screenshots/` — four 1280 x 800 screenshots
- `store/promo/small-tile-440x280.png` — small promo tile
- `store/video/assignment-solver-demo.mp4` — 1920 x 1080 demo, 26 seconds
- `store/video/captions.srt` and `store/video/poster.png`
- `store/listing.md` — title, description, permissions, data usage and review notes
- `store/assignment-solver-store-pack.zip` — the four screenshots, promo tile, video, captions, poster and listing copy

## Notes

- Catalog responses are cached for 24 hours and can be refreshed from settings.
- Provider support is data-driven: if models.dev adds a provider with an OpenAI-compatible endpoint, it works without a code change.
- AWS Bedrock and Google Vertex need cloud IAM credentials, so they are marked as unsupported. Point an OpenAI-compatible gateway at them instead.
- Azure OpenAI requires the resource endpoint; the adapter builds deployment URLs and uses the `api-key` header.

## License

MIT
