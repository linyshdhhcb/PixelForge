import { Suspense } from "react";
import manifest from "../../../starter/manifest.json";
import { online } from "../../shared/demo";
import { AssetLibrary, SampleLibraryHeader } from "./asset-library";
import "../../shared/layout/studio.css";
import "../../features/project-workspace/styles/project-detail.css";
import "./library.css";

export default function LibraryPage() {
  const { counts } = manifest;
  return <>
    <link rel="preload" as="image" href={(process.env.NEXT_PUBLIC_PAGES_BASE ?? "") + "/studio/asset-library-banner.webp"} />
    <main className="pf-studio pf-studio-main pf-library">
      {online && <SampleLibraryHeader counts={counts} />}
      <Suspense><AssetLibrary /></Suspense>
    </main>
  </>;
}
