# Installation and recovery / 安装与恢复

Install Git, Node.js 20.9+ and Bun 1.4.5+. Use a writable checkout. Initial dependency installation requires network access or a populated package cache.

| 操作 / Action | Command |
| --- | --- |
| 探测依赖、端口 / Preflight | `node scripts/pixelforge.mjs doctor` |
| 首次安装或升级 / Setup or upgrade | `node scripts/pixelforge.mjs setup` |
| 查看服务 / Status | `node scripts/pixelforge.mjs status` |
| 启动 / Start | `node scripts/pixelforge.mjs start` |
| 重启 / Restart | `node scripts/pixelforge.mjs restart` |
| 停止 / Stop | `node scripts/pixelforge.mjs stop` |

If Bun is missing, install it with `npm install -g bun@1.4.5` or set `PIXELFORGE_BUN`. For occupied ports choose free values for `PORT` and `PIXELFORGE_WEB_PORT` in the local environment. Defaults are 3000 and 3001. The Web app and worker use the same API. Without a model or native tools the preloaded demo remains usable.

## Upgrade and rollback / 升级和回滚

1. Stop services and verify status. Record the exact commit and lockfile. Back up the entire configured data directory, SQLite sidecars, blobs, exports, private settings, encryption key and local environment together. Keep this backup outside Git. 使用独立目录备份，保留旧代码和密钥，禁止只复制运行中的 SQLite 主文件。
2. On a copy, run setup for the new revision. Migrations 0027 and 0028 extend schema 26 to 28. Existing workspaces do not auto-import starter data. Compare approved IDs, file hashes, previews and an export before upgrading the live copy. 先在副本核对已批准修订、媒体摘要和下载。
3. If verification fails, stop services. Keep the failed copy for diagnosis. Restore matching old code, lock, environment and the whole backup to a separate directory, point the old setup at that directory and verify status and exports. Avoid mixing schema versions or overwriting the new data. 回退只使用与旧代码匹配的备份，新版写入需要另行保留。

[Verification](../development/testing.md) · [Feature flags](../architecture/capabilities.md) · [Security](../../SECURITY.md)
