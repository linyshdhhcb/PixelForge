import { Suspense } from "react";
import { RigImport } from "./rig-import";
import "../../../shared/layout/studio.css";
import "../library.css";
import "./rig-import.css";

export default function RigImportPage() {
  return <Suspense><RigImport /></Suspense>;
}
