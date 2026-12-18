# Contributing

Read [AGENTS.md](AGENTS.md) and the [quality plan](docs/specs/asset-quality/README.md). Start with a small reproduction and an isolated data directory. Include a test, expected behavior, affected routes, compatibility and rollback notes. List third-party versions and licenses. Share only approved, sanitized samples.

Run `bun run check`. For Web changes install Chromium and WebKit with `bun run --cwd web playwright install chromium webkit`, then run `bun run --cwd web test:e2e` and `bun run --cwd web test:hmr`. Include desktop and mobile results. Record skipped live tests separately. Real provider runs may cost money. Use the [private channel](SECURITY.md) for security issues.
