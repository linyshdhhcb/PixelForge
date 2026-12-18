import type { SlotOutput } from "../../../src/contracts/asset-plan";
import { useProjectWorkspace } from "./project-shell";
import { reviewLabel } from "./agent/activity";

export function ReviewNote({ artifact }: { artifact?: SlotOutput | null }) {
  const { projectId, t } = useProjectWorkspace();
  const review = artifact?.visualReview;
  if (!review || !artifact) return null;
  return <div className="pw-review-note" data-status={review.status}>
    <span>{reviewLabel(review, t)}</span>
    {review.status === "applied" && <a className="pw-history-link" target="_blank" rel="noopener noreferrer"
      href={`/api/v1/projects/${encodeURIComponent(projectId)}/generation/reviews/${encodeURIComponent(artifact.revisionId)}/comparison.png`}>
      {t("对照原稿与修订图（上原稿，下修订）", "Compare original (top) and revision (bottom)")}
    </a>}
  </div>;
}
