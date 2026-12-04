# Chrome Web Store listing

## Basics

- **Name:** Assignment Solver for NPTEL
- **Short description:** Solve NPTEL assignments with OpenAI, Gemini, Claude, DeepSeek, or any models.dev provider. Bring your own key.
- **Category:** Productivity
- **Language:** English
- **Homepage:** https://mooc-utils.tashif.codes/assignment-solver
- **Support:** https://github.com/tashifkhan/MOOC-utils/issues
- **Privacy policy:** https://mooc-utils.tashif.codes/privacy

## Detailed description

Assignment Solver is a Chrome side panel for NPTEL and SWAYAM assignments. It reads the assignment page, sends the questions to the AI provider you choose, shows the answers with confidence and reasoning, and fills the answers into the page. You review everything before you submit.

**Use any provider.** The extension loads its provider and model list from models.dev. Choose OpenAI, Google Gemini, Anthropic Claude, DeepSeek, Groq, Mistral, xAI, OpenRouter, a local server, or another compatible endpoint. Configure one provider and model for extraction and another for solving.

**Bring your own key.** API keys are stored in your browser with browser.storage.local. There is no account, no developer server, and no telemetry. Requests go directly from your browser to the provider you selected.

**Set the endpoint.** Every provider gets a resolved completion endpoint. Override it for a gateway, a proxy, Azure OpenAI, or a self-hosted server.

**Pick the reasoning level.** Choose none, low, medium, or high. The extension maps the level to the provider's own reasoning controls.

**Five themes, light and dark.** Studio, Classic, Dump, Sleeck, and Material, with 23 accent combinations. Follows your system theme by default. Studio teal is the default.

**Review before submitting.** Every answer shows the selected option, a confidence level, and a short explanation. Auto-submit is optional; the listing screenshots show it off. Use the extension responsibly and follow your course's rules.

The extension works on `onlinecourses.nptel.ac.in` and `swayam.gov.in` assignment pages. The provider catalog comes from the public models.dev API.

## Screenshots

Chrome Web Store size: 1280 x 800.

1. `screenshots/01-any-model.png`  
   Caption: Solve NPTEL assignments with any model.
2. `screenshots/02-any-provider.png`  
   Caption: Bring your own key and choose any provider.
3. `screenshots/03-themes.png`  
   Caption: Five themes, including light and dark.
4. `screenshots/04-one-pass.png`  
   Caption: Watch every step, then review each answer.

## Promo tile

- `promo/small-tile-440x280.png`
- Optional marquee: not included.

## Video

- File: `video/assignment-solver-demo.mp4`
- Format: 1920 x 1080, 30 fps, H.264, 26 seconds, no audio.
- Poster: `video/poster.png`
- Captions: `video/captions.srt`
- The Chrome Web Store listing field takes a YouTube URL. Upload the MP4 to YouTube, then paste the watch URL. The video is silent and has burned-in text.

## Single purpose

Solve NPTEL and SWAYAM assignments with a user-selected AI provider in a Chrome side panel.

## Permission justification

- **storage**: Stores provider API keys, model preferences, endpoint overrides, the theme choice, and the models.dev catalog cache on the user's device.
- **activeTab**: Reads the assignment page the user is viewing when they click Solve.
- **tabs**: Finds the active NPTEL or SWAYAM assignment tab and sends page and answer messages to it.
- **scripting**: Injects the content script into an assignment tab when the page was open before the extension was installed or reloaded.
- **sidePanel**: Opens the solver in Chrome's side panel.
- **Host permissions (`<all_urls>`)**: The user can select any provider listed on models.dev and enter a custom endpoint. The permission is needed to call that provider directly and to fetch the public models.dev catalog. The content script itself only matches `https://onlinecourses.nptel.ac.in/*`. The extension does not read browsing history or other tabs.

## Data usage

- Assignment HTML, page URL and title, screenshots, and embedded images are sent to the AI provider selected by the user.
- API keys are stored locally and are sent only to the selected provider as authorization.
- The extension fetches the public provider catalog from models.dev. That request contains no user content.
- No data is sent to the developer. No analytics, crash reporting, or telemetry.
- Users can delete all local data by removing the extension or clearing the relevant settings.

## Remote code

None. All JavaScript is bundled in the extension package. The extension does not load remote scripts.

## Test instructions for review

1. Install the extension and open the side panel.
2. Open Settings.
3. Choose a provider under Provider access and enter a valid API key. The reviewer must supply their own provider key.
4. Open an NPTEL or SWAYAM assignment page from an account with an active assignment.
5. Click Solve assignment.

Assignment pages require a course login. A public demo video and the listing screenshots show the full flow because the assignment content is behind a course account.

## Assets checklist

- [x] 128 x 128 icon: `../public/icons/icon128.png`
- [x] Four 1280 x 800 screenshots
- [x] 440 x 280 small promo tile
- [x] 1920 x 1080 demo video
- [x] Captions and poster
- [x] Privacy policy page updated for multi-provider support
- [ ] Upload the video to YouTube and paste the URL
- [ ] Add a reviewer test account if the store requires one
