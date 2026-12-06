import type { NextConfig } from "next";

const config: NextConfig = {
  devIndicators: false,
  distDir: process.env.PIXELFORGE_E2E === "1" ? ".next-e2e" : ".next",
};

export default config;
