import { online } from "../shared/demo";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DocumentScrollbars } from "../shared/layout/document-scrollbars";
import { WorkspaceShell } from "../shared/layout/app-shell";
import "overlayscrollbars/overlayscrollbars.css";
import "../shared/layout/globals.css";
import "../shared/layout/workspace.css";
import "../features/projects/project-card.css";

export const metadata: Metadata = {
  title: "PixelForge · AI 游戏资产工厂",
  description: "用文字规划、生成、质检和下载像素游戏资产。",
  icons: { icon: "/home/mark.svg" },
};

// The static shell can paint before React, including on Pages. Only set
// known presentation flags here, never interpolate browser storage into HTML.
const firstPaint = `(() => {
  const root = document.documentElement;
  if (!matchMedia("(forced-colors: active)").matches)
    root.setAttribute("data-overlayscrollbars-initialize", "");
  try {
    if (localStorage.getItem("pf:canvas-theme") === "light") root.dataset.pfLight = "";
    if (localStorage.getItem("pixelforge.sidebar") === "collapsed") root.dataset.pfCompact = "";
  } catch {}
})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: firstPaint }} />
        <link rel="preload" href="/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="preload" href="/fonts/noto-sans-sc-ui.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body>
        <WorkspaceShell localTools={!online && !process.env.PIXELFORGE_WEB_ORIGIN}>{children}</WorkspaceShell>
        <DocumentScrollbars />
      </body>
    </html>
  );
}
