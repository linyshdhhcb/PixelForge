import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DocumentScrollbars } from "./document-scrollbars";
import { WorkspaceShell } from "./workspace-shell";
import "overlayscrollbars/overlayscrollbars.css";
import "./styles.css";
import "./workspace.css";
import "./project-card.css";

export const metadata: Metadata = {
  title: "PixelForge · AI 游戏资产工厂",
  description: "用文字规划、生成、质检和下载像素游戏资产。",
  icons: { icon: "/home/mark.svg" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN">
      <body>
        <WorkspaceShell localTools={!process.env.PIXELFORGE_WEB_ORIGIN}>{children}</WorkspaceShell>
        <DocumentScrollbars />
      </body>
    </html>
  );
}
