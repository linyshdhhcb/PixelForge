import type { Metadata } from "next";
import { Suspense } from "react";
import { StudioEntry } from "../studio-projects";
import "./studio.css";

export const metadata: Metadata = { title: "PixelForge · 资产工厂" };

export default function StudioPage() {
  return <Suspense><StudioEntry /></Suspense>;
}
