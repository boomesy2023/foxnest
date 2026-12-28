# Foxnest

[中文](README.md) | English

**Easy to use. Free & open source.** A calm, local-first RSS and podcast reader licensed under Apache 2.0. Podcast playback, full-text reading, highlights and notes, web clipping, full-text translation and AI summaries — no recommendation feed, no ads, no account, and your data stays on your device. Available for macOS, Windows and Android, with both Chinese and English interfaces.

## Screenshots

Reading and selection translation:

![Reading and selection translation](docs/screenshots/reader.png)

Settings and translation engines:

![Translation engine settings](docs/screenshots/settings.png)

Data console:

![Data console](docs/screenshots/data.png)

## Features

### Reading & organizing

- Five main views — Read, Favorites, Feeds, Data and Settings — with top navigation on desktop and bottom navigation on mobile
- Filter by All articles, Unread (with count), Favorites, Continue reading, a single feed, or a folder; folders can be expanded and collapsed
- Remembers your reading position and list scroll position, as well as the view you came from
- Unread articles are highlighted, marked as read when opened, and do not vanish immediately from the current unread list
- Toggle read / unread and star / unstar from either the list or the reader
- Sorted newest first, with previous / next article navigation; on desktop use `J` / `K` to switch articles and `U` to go back to the list (see Keyboard shortcuts in Settings)
- Shows source, publish date, author, and type badges such as podcast, morning brief, collection and full text

### Web clipping

- Clip web content locally with the Chrome extension — no account, no third-party service in between
- Save selected text, links, screenshots or a selected area; export a full page as PDF or save an article snapshot for offline reading
- Links, images, PDFs, article snapshots and text notes each have a dedicated preview; clippings are stored locally and open offline
- Filter clippings by type in Favorites; text notes appear newest first and can be opened or deleted
- On desktop, install the extension and native host from Settings in one click; clippings sync to Favorites automatically

### Full-text reading

- Article details show only the feed excerpt by default for a clean, distraction-free view
- Click **Read full text** to fetch the original article and extract clean body text into an in-app popup; fetched content is cached for instant reopening
- When fetching fails, you see the specific reason plus **Retry** and **View original** actions
- **View original** opens the source page in your system browser
- Even excerpt-only feeds give you the complete article without leaving the app

### Podcast playback

- Automatically detects podcast episodes; a persistent bottom player supports play / pause, back 15 seconds, forward 15 seconds, seek, playback speed and episode switching
- Embedded podcast cards in articles, with timestamps in the body that jump straight to that position
- Playback progress is saved so you can resume where you left off
- Playback continues when switching pages or articles; on Android it keeps playing in the background or with the screen locked, controllable from the notification bar
- Includes curated podcast feeds such as 故事FM, 随机波动, 声东击西 and 看理想圆桌

### Highlights, notes & translation

- Select text in the reader to copy, save as a note, or translate; the translation popup labels the engine used
- Built-in offline dictionary for selection lookup — no internet required
- Supports custom online APIs or local models for both translation and AI summaries; full-text translation shows per-section progress, lets you switch between original and translated text at any time, and caches translations automatically
- Translation can be turned off entirely, and API keys can be cleared with one click

### Reading experience

- Article title pinned at the top, with the publish time right below it
- Mobile system back gesture closes the article
- Light, dark and follow-system themes
- Traditional-to-Simplified Chinese display toggle (affects display only, never the stored content)
- Tap images in articles to zoom and save them locally
- Three sharing options: system share, generated share-card image, and copy link
- Full-height side filter drawer, no pinch-zoom on the page, comfortable one-handed reading
- Dismissible prompts, keyboard focus rings, and support for the system Reduce Motion setting

### Feeds & sources

- Supports RSS / Atom, Miniflux and FreshRSS, plus any compatible feed URL
- Set a name and folder when adding a feed, and change them later; duplicate feeds are detected and blocked
- Refresh or delete individual feeds; refresh results report new and failed counts; deletion asks for confirmation
- OPML import and export preserve folder hierarchy and skip duplicate URLs
- On desktop, complete site human verification in a built-in window when required, then fetching resumes automatically
- Handles some webpage-only sources, with tailored layouts for morning briefs and headline collections
- Curated recommended feeds by category (Tech, Dev, Design, Science, News, Podcasts) available to add in one click; the list is open to community contributions, refreshed in the background and cached, with silent fallback to the bundled list if the network fails (see below)

### Auto-refresh

- Refreshes once at startup and then every 30 minutes by default; change to 15 / 60 minutes or turn it off
- Refresh a single feed manually to update only that source
- Automatic and manual refreshes never conflict

### In-app updates

- On macOS and Windows, check for and apply updates in Settings
- On Android, check for a new version in Settings with a download progress indicator and direct install

### Local-first & data management

- Articles, clippings, favorites and playback progress are stored locally; cached content is readable offline
- The data console offers reading statistics and an annual recap, full JSON backup with restore preview, a Markdown reading archive, note export, OPML export and storage cleanup

## Installation

Download installers for each platform from [GitHub Releases](https://github.com/boomesy2023/foxnest/releases). Desktop and Android apps can also check for updates in-app. iOS is not supported yet; a native implementation is planned for the future. The browser version is no longer offered — the [project site](https://foxnest.ifox.dev/) is only for downloading clients and reading the privacy notice.

The interface is available in **Simplified Chinese and English**. On first launch it follows your browser / system language, and you can switch at any time in **Settings → Appearance**.

## Maintaining recommended feeds

The list lives in [`src/data/recommendedFeeds.json`](src/data/recommendedFeeds.json). Each entry contains:

- `title`: name shown in the app
- `url`: RSS / Atom / JSON Feed address
- `category`: one of `"科技"`, `"开发"`, `"设计"`, `"科学"`, `"新闻"`, `"播客"` (Tech, Dev, Design, Science, News, Podcasts)
- `description`: a one-line summary

Validate the JSON before submitting, e.g. `python3 -m json.tool src/data/recommendedFeeds.json > /dev/null`. If you have write access you can edit the file directly on GitHub; otherwise fork the repo and open a Pull Request. Adding a new category also requires updating `FEED_CATEGORIES` in `src/features/feeds/recommendedFeeds.ts` and the icon mapping in `FeedManager.tsx`.

On startup the app uses the bundled list, then fetches remote lists in the background in this order: official site → GitHub Contents API → jsDelivr CDN. The first valid list replaces the session list; if all fail, the app silently keeps the bundled list.

GitHub is the community-maintained source, while `foxnest.ifox.dev` is the faster, more reliable distribution node in mainland China. **How changes go live**: once a pull request is merged into `main`, the maintainer rebuilds and publishes the site (`src/data/recommendedFeeds.json` is copied to the site root at build time), and installed users receive the new list on their next launch — **no app repackaging and no new release needed**. If site publishing lags, the app falls back to the GitHub Contents API for the latest list.

## Privacy & contributing

- [Privacy notice (Chinese)](PRIVACY.md): what stays on your device, every external address the client contacts, and what feedback submissions include.
- [Contributing (Chinese)](CONTRIBUTING.md): development setup, pre-commit checks and the open-core boundary.
- [Security disclosure (Chinese)](SECURITY.md): how to report a security issue privately.

## Support

Foxnest is free and open source — no membership, no in-app purchases and no paywalled features. Domain, build distribution and day-to-day maintenance costs are covered out of pocket. If the app serves you well, you're welcome to scan the code below and chip in to help keep the project going. Tipping is entirely voluntary, buys no features or privileges, and never affects usage, updates or data permissions.

![Appreciation QR code](site/appreciate.png)

## License

Licensed under the [Apache License 2.0](LICENSE).
