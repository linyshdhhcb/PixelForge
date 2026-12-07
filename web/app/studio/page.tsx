import type { Metadata } from "next";
import { Suspense } from "react";
import { StudioEntry } from "../../features/projects/project-list";
import "../../shared/layout/studio.css";
import "../../features/project-workspace/styles/project-detail.css";

export const metadata: Metadata = { title: "PixelForge · 项目" };

export default function StudioPage() {
  return <Suspense><StudioEntry /></Suspense>;
}
