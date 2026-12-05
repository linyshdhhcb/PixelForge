import type { Metadata } from "next";
import type { ReactNode } from "react";
import { WorkspaceShell } from "./workspace-shell";
import "./styles.css";
import "./workspace.css";

export const metadata: Metadata = {
  title: "PixelForge · AI 游戏资产工厂",
  description: "用文字规划、生成、质检和下载像素游戏资产。",
  icons: { icon: "/home/mark.png" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="zh-CN"><body><WorkspaceShell>{children}</WorkspaceShell></body></html>;
}
