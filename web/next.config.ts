import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  experimental: {
    // 复用旧的开发编译缓存会让 HMR 反复重启同一入口。保留进程内热更新和生产构建缓存。
    turbopackFileSystemCacheForDev: false,
  },
  distDir: process.env.PIXELFORGE_E2E === "1" ? ".next-e2e" : ".next",
};

export default config;
