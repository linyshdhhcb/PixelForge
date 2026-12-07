import type { Metadata } from "next";
import { Suspense } from "react";
import { LogsWorkspace } from "./logs-workspace";
import "../../../shared/layout/studio.css";
import "./logs.css";

export const metadata: Metadata = { title: "PixelForge · 执行日志" };

export default function LogsPage() {
  return <Suspense><LogsWorkspace /></Suspense>;
}
