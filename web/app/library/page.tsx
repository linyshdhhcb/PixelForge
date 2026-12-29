import { Suspense } from "react";
import { AssetLibrary } from "./asset-library";
import "../../shared/layout/studio.css";
import "../../features/project-workspace/styles/project-detail.css";
import "./library.css";

export default function LibraryPage() {
  return <>
    <link rel="preload" as="image" href={(process.env.NEXT_PUBLIC_PAGES_BASE ?? "") + "/studio/asset-library-banner.webp"} />
    <Suspense><AssetLibrary /></Suspense>
  </>;
}
