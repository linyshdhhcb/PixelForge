import { Suspense } from "react";
import { AssetLibrary } from "./asset-library";
import "../../shared/layout/studio.css";
import "../../features/project-workspace/styles/project-detail.css";
import "./library.css";

export default function LibraryPage() {
  return <Suspense><AssetLibrary /></Suspense>;
}
