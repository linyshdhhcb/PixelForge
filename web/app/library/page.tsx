import { Suspense } from "react";
import { AssetLibrary } from "./asset-library";
import "../studio/studio.css";
import "../studio/project-detail.css";
import "./library.css";

export default function LibraryPage() {
  return <Suspense><AssetLibrary /></Suspense>;
}
