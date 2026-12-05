import type { Metadata } from "next";
import { Suspense } from "react";
import { StudioEntry } from "../studio-projects";
import "./studio.css";
import "./project-detail.css";

export const metadata: Metadata = { title: "PixelForge · 项目" };

export default function StudioPage() {
  return <Suspense><StudioEntry /></Suspense>;
}
