"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { artCriteria, type ArtReviewInput } from "../../../../src/contracts/release";
import { post } from "../../../shared/api-client";
import { useProjectWorkspace } from "../project-shell";
import { errorCode, useRemote } from "../workspace-ui";

const labels = {
  silhouette: ["轮廓与辨识度", "Silhouette"],
  readability: ["游戏尺寸可读性", "Readability at game scale"],
  style: ["风格一致性", "Style consistency"],
  motion: ["动作节奏", "Motion timing"],
  impact: ["命中或动作反馈", "Impact or motion feedback"],
} as const;

export function ReleaseArtReview({ revisionId, animated }: { revisionId: string; animated: boolean }) {
  const { t, base } = useProjectWorkspace();
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (panel.current?.open) setOpen(true); }, []);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [problem, setProblem] = useState("");
  const url = base + "/release/reviews/" + revisionId;
  const { data, error } = useRemote<{ review: ArtReviewInput | null }>(url, version);
  const criteria = animated ? artCriteria : artCriteria.slice(0, 3);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (!submitter || busy) return;
    const decision = submitter.value;
    const fields = new FormData(event.currentTarget);
    const scores = Object.fromEntries(criteria.map(key => [key, Number(fields.get(key))]));
    setBusy(true); setProblem(""); setMessage("");
    try {
      await post(url, { decision, scores, note: fields.get("note") });
      setVersion(value => value + 1);
      setMessage(decision === "approved" ? t("当前修订已通过发行美术验收。", "This revision has passed release art review.") :
        t("当前修订已标为待返工。", "This revision is marked for rework."));
    } catch (failure) { setProblem(errorCode(failure)); }
    finally { setBusy(false); }
  }

  return <details ref={panel} className="pw-divider pw-release-art" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary><span>{t("发行美术验收", "Release art review")}</span> · {data?.review?
      data.review.decision==="approved"?t("已通过","Passed"):t("待返工","Needs rework"):
      data?t("尚未评分","Not rated"):error?t("读取失败","Unavailable"):t("读取中","Loading")}</summary>
    {!open ? null : error ? <p role="alert">{t("无法读取当前修订的验收记录。", "Could not read the review for this revision.")}</p>
    : !data ? <p role="status">{t("正在读取验收记录…", "Loading art review…")}</p>
    : <form className="pw-release-body" onSubmit={event => void submit(event)}>
      <p>{t("先以游戏尺寸查看，动态素材请播放整段。发行通过要求每项至少 4 分，评分绑定当前修订。",
        "Review at game scale and play the complete animation. Release requires 4/5 per criterion. Scores apply to this revision.")}</p>
      {data.review && <p>{data.review.decision === "approved" ? t("当前状态 · 美术已通过", "Status · Art approved") :
        t("当前状态 · 待返工", "Status · Needs rework")}</p>}
      <div className="pw-art-scores">{criteria.map(key => <label className="pw-field" key={key}>
        {t(labels[key][0], labels[key][1])}
        <select name={key} defaultValue={data.review?.scores[key] ?? ""} required>
          <option value="" disabled>{t("请选择", "Choose")}</option>
          {[1, 2, 3, 4, 5].map(score => <option value={score} key={score}>{score} / 5</option>)}
        </select>
      </label>)}</div>
      <label className="pw-field">{t("验收备注", "Review notes")}<textarea name="note" rows={2} maxLength={500} defaultValue={data.review?.note} /></label>
      <div className="pw-actions">
        <button type="submit" className="primary" value="approved" disabled={busy}>{t("通过美术验收", "Approve artwork")}</button>
        <button type="submit" className="outline" value="rework" disabled={busy}>{t("标记返工", "Request rework")}</button>
      </div>
      {message && <p role="status">{message}</p>}
      {problem && <p role="alert">{problem === "validation_failed" ? t("评分未达到发行门槛，请调整评分或标记返工。",
        "Scores are below the release threshold. Adjust the scores or request rework.") : t("验收保存失败，请刷新重试。", "Could not save the review. Refresh and try again.")}</p>}
    </form>}
  </details>;
}
