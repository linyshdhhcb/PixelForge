# Contributing

Read [AGENTS.md](AGENTS.md) and [verification guide](docs/development/testing.md). Start with a small reproduction and an isolated data directory. Include a test, expected behavior, affected routes, compatibility and rollback notes. List third-party versions and licenses. Share only approved, sanitized samples.

For changes to page loading, interactions, APIs, queries or caching, use the [performance checklist](docs/development/performance.md). Reproduce the affected flow before editing and report both improvements and regressions under comparable conditions.

Run `bun run check`. For Web changes install Chromium and WebKit with `bun run --cwd web playwright install chromium webkit`, then run `bun run --cwd web test:e2e` and `bun run --cwd web test:hmr`. Include desktop and mobile results. Record skipped live tests separately. Real provider runs may cost money. Use the [private channel](SECURITY.md) for security issues.

Edit the [shared README template](tools/readme/template.md.in) using `{{English|简体中文}}` pairs. Use the exact English text as the key in [translations.json](tools/readme/translations.json) and update the Japanese, Korean, Spanish, Brazilian Portuguese and Russian entries together. Keep count placeholders, commands and file paths intact. Match section links to the translated headings. Run `bun run docs:write` and `bun run docs:check`. Update counts through the starter manifest.

Before closing a feature or fix, follow the [delivery checklist](docs/development/feature-delivery.md). Record the impact on all README languages, GitHub Pages, GitHub Releases, the Windows launcher and the installer. Include verification links or explain why an item is pending or unnecessary.
