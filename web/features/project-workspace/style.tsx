"use client";
import { planLocale } from "../../shared/i18n/locale";

import {WorkflowEditor} from "./workflow-editor";
import {StyleReferences} from "./style-references";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { online } from "../../shared/demo";
import type { StyleLock, StylePayload } from "../../../src/contracts/style";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { useWorkspace } from "../../shared/layout/app-shell";
import { startProjectPlanning } from "../projects/project-planning";
import { voxelFromSpec } from "../projects/voxel-options";
import { api, post } from "../../shared/api-client";
import { useProjectWorkspace, media } from "./project-shell";
import type { Style } from "./types";
import { artwork, errorCode, FrameStrip, Notice, PageHeading, Panel, profileIcon, profileLabel, Thumb, useProjectQuery, useRemote } from "./workspace-ui";

type Version = { id: string; number: number; createdAt: string; digest: string };
type Impact = {
  changes: { key: keyof StylePayload; before: unknown; after: unknown }[];
  assets: { assetId: string; revisionId: string; name: string; direct: number }[];
  plans: { id: string; createdAt: string }[];
  dependencies: { id: string; name: string; label: string; profile: string; unit: string; dependsOn: string[] }[];
  references: { revisionId: string; fileId: string | null; instruction: string; ordinal: number }[];
};

const lockFields: StyleLock[] = ["palette", "lighting", "outline", "references", "camera", "scale", "transparency", "detailDensity"];

function RuleLocks({ style, labels, editable, onSaved }: {
  style: Style; labels: Record<keyof StylePayload, string>; editable: boolean; onSaved: (id: string) => void;
}) {
  const { base, t } = useProjectWorkspace();
  const original = style.payload.locks ?? [];
  const [selected, setSelected] = useState(original);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const dirty = lockFields.some(field => original.includes(field) !== selected.includes(field));

  async function save() {
    if (!editable || !dirty || saving) return;
    setSaving(true);
    setProblem("");
    try {
      const result = await api<{ style: Style }>(base + "/style/locks", {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ expectedActiveStyleRevisionId: style.id, locks: selected }),
      });
      onSaved(result.style.id);
    } catch (error) {
      setProblem(errorCode(error));
    } finally {
      setSaving(false);
    }
  }

  return <div className="pw-rule-locks">
    <fieldset disabled={!editable || saving}>
      <legend>{labels.locks} <small>{selected.length} / {lockFields.length}</small></legend>
      <p>{t("锁定的规则需先解锁才能修改。锁定色板后，新计划严格使用项目配色及已批准的例外。", "Unlock a rule before editing it. A locked palette limits new plans to project colors and approved exceptions.")}</p>
      <div className="pw-lock-options">
        {lockFields.map(field => <label key={field}>
          <input type="checkbox" name={"lock-" + field} checked={selected.includes(field)} onChange={() => {
            setProblem("");
            setSelected(list => list.includes(field) ? list.filter(key => key !== field) : [...list, field]);
          }} />
          {labels[field]}
        </label>)}
      </div>
    </fieldset>
    {dirty && editable && <div className="pw-actions">
      <button type="button" className="primary" disabled={saving} onClick={save}>
        {saving ? t("保存中…", "Saving…") : t("保存锁定规则", "Save locks")}</button>
      <button type="button" className="outline" disabled={saving} onClick={() => {
        setSelected(original); setProblem("");
      }}>{t("取消", "Cancel")}</button>
    </div>}
    {problem && <Notice code={problem} />}
  </div>;
}

export function StyleWorkspace() {
  const { t, base, summary, projectId, refresh, date } = useProjectWorkspace();
  const { locale } = useWorkspace();
  const { query, replace } = useProjectQuery();
  const [version, setVersion] = useState(0);
  const { data: versions } = useRemote<{ versions: Version[]; next: number | null }>(base + "/style-revisions", version);
  const current = summary?.project.activeStyleRevisionId;
  const chosen = query.get("styleId") ?? current;
  const compare = query.get("compare") ?? versions?.versions.find(item => item.id !== chosen)?.id;
  const plan = summary?.history ? undefined : summary?.plan ?? summary?.latest;
  const { data, error } = useRemote<{ style: Style; references?: Impact["references"] }>(chosen ? base + "/style/" + chosen : null, version);
  const [impactState, setImpact] = useState<{ key: string; value: Impact }>();
  const [impactError, setImpactError] = useState<{ key: string; error: string }>();
  const [draft, setDraft] = useState<StylePayload | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("all");
  const [previewed, setPreviewed] = useState(false);
  const [before, setBefore] = useState<number | null>(null);
  const [older, setOlder] = useState<Version[]>([]);
  const keys: Record<keyof StylePayload, string> = {
    locks: t("风格锁定", "Style locks"), camera: t("视角", "Camera"), scale: t("像素尺寸", "Scale"), palette: t("色板", "Palette"), lighting: t("光照", "Lighting"),
    outline: t("轮廓", "Outline"), detailDensity: t("细节密度", "Detail density"), transparency: t("透明度", "Transparency"),
    guide:t("风格指导","Style guide"), exceptions: t("例外规则", "Exceptions"), references: t("参考图", "References"),
    approvedExampleRevisionIds: t("资产示例", "Approved examples"), briefLanguage: t("需求语言", "Brief language"),
  };
  const style = data?.style;
  const directions: Record<string, string> = {
    N: t("北", "North"), NE: t("东北", "Northeast"), E: t("东", "East"), SE: t("东南", "Southeast"),
    S: t("南", "South"), SW: t("西南", "Southwest"), W: t("西", "West"), NW: t("西北", "Northwest"),
  };
  const references = data?.references ?? [];
  const viewKey = [chosen, compare, plan?.planId].join("/");
  const impact = impactState?.key === viewKey ? impactState.value : undefined;
  const versionsList = [...(versions?.versions ?? []), ...older];
  const characterExamples = summary?.variants.filter(item => item.slot.spec.profile === "character" && item.artifact).slice(0, 4) ?? [];
  const slots = summary?.wholeProject ? summary.variants.map(item => summary.history
    ? { ...item.slot, id: item.planId + "/" + item.slot.id, dependencies: item.slot.dependencies.map(id => item.planId + "/" + id) }
    : item.slot) : plan?.plan.slots ?? [];
  const byId = new Map(slots.map(slot => [slot.id, slot]));
  const results = new Map(summary?.variants.filter(item => summary.wholeProject || item.planId === plan?.planId).map(item => [summary.history ? item.planId + "/" + item.slot.id : item.slot.id, item.artifact?.fileId]));
  const visibleDependencies = slots.filter(slot => slot.dependencies.length && (filter === "all" || slot.spec.profile === filter));
  const name = (slot: (typeof slots)[number]) => slot.spec.name === slot.spec.variant.label ? slot.spec.name : slot.spec.name + " · " + slot.spec.variant.label;
  const upstream = (slot: (typeof slots)[number]) => slot.dependencies.map(id => {
    const source = byId.get(id);
    if (!source) return id;
    return source.spec.key === slot.spec.key ? source.spec.variant.label : name(source);
  }).join(" / ");

  // Read-only impact uses POST so validated draft contracts can share this endpoint.
  const [requested, setRequested] = useState("");
  const loadImpact = (body: object) => post<Impact>(base + "/style-impact", body);
  const requestImpact = () => {
    if (!chosen) return;
    setRequested(viewKey);
    void loadImpact({ from: compare ?? chosen, to: chosen, planId: plan?.planId }).then(value => {
      setImpact({ key: viewKey, value }); setImpactError(undefined);
    }, failure => setImpactError({ key: viewKey, error: errorCode(failure) }));
  };

  async function edit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !current) return;
    setBusy(true);
    setProblem("");
    try {
      if (!previewed) {
        const result = await loadImpact({ from: current, draft, planId: plan?.planId });
        setImpact({ key: viewKey, value: result });
        setPreviewed(true);
      } else {
        await api(base + "/style", { method: "PUT", headers: { "content-type": "application/json" },
          body: JSON.stringify({ payload: draft, expectedActiveStyleRevisionId: current }) });
        setDraft(null);
        setPreviewed(false);
        replace({ styleId: null });
        refresh();
        setVersion(value => value + 1);
      }
    } catch (failure) { setProblem(errorCode(failure)); }
    finally { setBusy(false); }
  }

  function replan() {
    const latest = summary?.latest;
    if (latest?.prompt) startProjectPlanning(projectId, { prompt: latest.prompt, locale: planLocale(locale), previousPlanId: latest.planId,
      voxel: voxelFromSpec(latest.plan.slots[0]?.spec) });
  }

  return <>
    <PageHeading icon="palette" title={t("风格与依赖", "Style and dependencies")}>
      {t("检查风格合约、历史版本及引用关系。已确认批次使用确认时的版本。", "Inspect style contracts, version history, and references. Confirmed batches retain their original version.")}
    </PageHeading>
    <Panel title={t("风格合约", "Style contract")} icon="palette" accent className="pw-style-contract"
      aside={<div className="pw-actions">{style && <span className="pw-state pw-version-badge">v{style.number}</span>}
        {style && chosen === current && !draft && <button type="button" className="outline" onClick={() => setDraft(style.payload)}>{t("编辑风格", "Edit style")}</button>}</div>}>
      {error ? <Notice code={error} /> : !style ? <p role="status">{t("正在读取风格…", "Loading style…")}</p> : <>
        <div className="pw-split pw-style-media">
          <figure className="pw-reference" data-real={!!references[0]?.fileId}>
            <img src={references[0]?.fileId ? media(projectId, references[0].fileId) : artwork + "style-reference.webp"}
              width={960} height={640} alt="" loading="lazy" />
            <figcaption>{references[0]?.fileId ? references[0].instruction : t("示例美术参考 · 溪谷光照与材质", "Example artwork · Creek lighting and materials")}</figcaption>
          </figure>
          <div className="pw-style-examples">
            <div className="pw-style-examples-title"><Icon name="palette" />
              <h3>{t("视觉规则", "Visual rules")}</h3>
              <span>{style.payload.scale.logicalResolution.join(" × ")} px</span></div>
            {characterExamples.length > 0 && <div className="pw-style-characters" aria-label={t("已生成的角色示例", "Generated character examples")}>
              {characterExamples.map(item => <figure key={item.id}>{item.artifact && <FrameStrip artifact={item.artifact} count={1} />}
                <figcaption>{directions[item.slot.spec.variant.direction ?? ""] ?? item.slot.spec.variant.label}</figcaption></figure>)}
            </div>}
            <dl className="pw-facts">
              <div><dt>{keys.camera}</dt><dd>{({ three_quarter:t("斜俯视","Three-quarter"), top_down: t("俯视", "Top-down"), side: t("侧视", "Side"), isometric: t("等距", "Isometric"), front: t("正面", "Front") } as Record<string, string>)[style.payload.camera.projection.kind] ?? style.payload.camera.projection.kind}{"tiltDeg" in style.payload.camera.projection && " · "+style.payload.camera.projection.tiltDeg+"°"}</dd></div>
              <div><dt>{keys.lighting}</dt><dd>{directions[style.payload.lighting.lightFrom]}{t("侧来光", " light")}</dd></div>
              <div><dt>{keys.outline}</dt><dd>{style.payload.outline.widthPx} px</dd></div>
              <div><dt>{keys.detailDensity}</dt><dd>{{ low: t("低", "Low"), medium: t("中", "Medium"), high: t("高", "High") }[style.payload.detailDensity]}</dd></div>
              <div><dt>{keys.transparency}</dt><dd>{style.payload.transparency === "binary" ? t("二值透明", "Binary alpha") : t("部分透明", "Partial alpha")}</dd></div>
            </dl>
          </div>
        </div>
        {style.payload.lighting.notes && <details className="pw-secondary-disclosure">
          <summary>{t("光照原始备注", "Original lighting notes")}</summary><p>{style.payload.lighting.notes}</p>
        </details>}
        <div className="pw-style-meta">
          <div><h3><Icon name="grid" />{keys.palette} <small>（{style.payload.palette.colors.length}）</small></h3>
            <Palette key={chosen} colors={style.payload.palette.colors} /></div>
          <div><h3>{t("色板规则", "Palette policy")}</h3><div className="pw-style-tags">
            <span><Icon name="palette" />{style.payload.locks?.includes("palette") || style.payload.palette.policy === "strict" ? t("严格色板", "Strict palette") : t("指导性色板", "Guided palette")}</span>
          </div></div>
          <label className="pw-field">{t("版本", "Version")}<select name="style-version" value={chosen ?? ""} onChange={event => {
            setDraft(null); replace({ styleId: event.target.value });
          }}>
            {!versionsList.some(item => item.id === chosen) && <option value={chosen ?? ""}>v{style.number}</option>}
            {versionsList.map(item => <option key={item.id} value={item.id}>v{item.number}</option>)}
          </select></label>
        </div>
        {!online && <RuleLocks key={`locks-${style.id}`} style={style} labels={keys} editable={style.id === current && !draft}
          onSaved={id => {
            setPreviewed(false); replace({ styleId: id }); refresh(); setVersion(value => value + 1);
          }} />}
        {style.payload.exceptions.length > 0 && <details className="pw-style-exceptions"><summary>{keys.exceptions}</summary><ul>{style.payload.exceptions.map((item, index) =>
          <li key={item.family + item.rule + index}>{item.family} · {item.rule} · {item.notes}</li>)}</ul></details>}
        <StyleReferences key={style.id} style={style} files={references} editable={style.id===current&&!draft&&!style.payload.locks?.includes("references")} onSaved={(id)=>{
          setPreviewed(false);replace({styleId:id});refresh();setVersion(value=>value+1);
        }}/>
      </>}
      {draft && <form className="pw-form pw-divider" onSubmit={edit} aria-busy={busy}>
        <div className="pw-filter">
          <label className="pw-field">{t("色板约束", "Palette policy")}<select name="palette-policy" disabled={draft.locks?.includes("palette")} value={draft.palette.policy}
            onChange={event => { setPreviewed(false); setDraft({ ...draft, palette: { ...draft.palette, policy: event.target.value as "guided" | "strict" } }); }}>
            <option value="guided">{t("指导性", "Guided")}</option><option value="strict">{t("严格", "Strict")}</option></select></label>
          <label className="pw-field">{keys.outline}<input name="outline" disabled={draft.locks?.includes("outline")} type="number" min={0} max={4} value={draft.outline.widthPx}
            onChange={event => { setPreviewed(false); setDraft({ ...draft, outline: { ...draft.outline, widthPx: Number(event.target.value) } }); }} /></label>
          <label className="pw-field pw-fill">{t("光照说明", "Lighting notes")}<input name="lighting-notes" disabled={draft.locks?.includes("lighting")} value={draft.lighting.notes} maxLength={500}
            onChange={event => { setPreviewed(false); setDraft({ ...draft, lighting: { ...draft.lighting, notes: event.target.value } }); }} /></label>
        </div>
        <div className="pw-actions"><button type="submit" className="primary" disabled={busy}>{previewed ? t("发布风格版本", "Publish style version") : t("预览变更影响", "Preview impact")}</button>
          <button type="button" className="outline" onClick={() => { setDraft(null); setPreviewed(false); }}>{t("取消", "Cancel")}</button></div>
        {problem && <Notice code={problem} />}
      </form>}
    </Panel>
    <Panel title={t("资产依赖", "Asset dependencies")} icon="network" accent
      description={t("上游资产变更时，可在这里确认受影响的变体。", "See which variants are affected when an upstream asset changes.")}
      aside={slots.length > 0 && <label className="pw-field">{t("聚焦领域", "Focus domain")}<select name="dependency-domain" value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="all">{t("所有领域", "All domains")}</option>
          {[...new Set(slots.map(slot => slot.spec.profile))].map(profile => <option key={profile} value={profile}>{profileLabel(profile, t)}</option>)}
        </select></label>}>
      {!online && plan && !summary?.wholeProject && <WorkflowEditor key={plan.planId} plan={plan.plan} planId={plan.planId}/>}
      {visibleDependencies.length ? <>
        <div className="pw-graph">
          <strong className="pw-graph-root"><Icon name="palette" />{t("风格合约", "Style contract")}</strong>
          <ul className="pw-graph-branches">{visibleDependencies.slice(0, 6).map(slot => <li className="pw-edge" data-profile={slot.spec.profile} key={slot.id}>
            {slot.dependencies.length > 0 && <><span className="pw-upstream">{upstream(slot)}</span><Icon name="arrow" /></>}
            <strong><Thumb fileId={results.get(slot.id)} icon={profileIcon(slot.spec.profile)} />{name(slot)}</strong>
          </li>)}</ul>
        </div>
        <details><summary>{t("展开依赖清单", "Expand dependency list")}</summary><ul className="pw-rows">
          {visibleDependencies.map(slot => <li className="pw-row" key={slot.id}>
            <strong className="pw-fill">{name(slot)}</strong><small>{upstream(slot) || t("仅风格约束", "Style only")}</small></li>)}
        </ul></details>
      </> : <p>{slots.length
        ? t("此筛选范围内没有上游资产依赖，各变体仍遵循选定的风格合约。", "Variants in this selection have no upstream assets. They still follow the selected style contract.")
        : t("规划资产后可检查依赖。", "Plan your assets to inspect dependencies.")}</p>}
    </Panel>
    <div className="pw-split pw-style-history">
      <Panel title={t("变更影响", "Change impact")} icon="layers"
        aside={<button type="button" className="outline" disabled={!chosen || !compare} onClick={requestImpact}>{t("对比版本", "Compare versions")}</button>}>
        {compare && <label className="pw-field">{t("对比版本", "Compare with")}
          <select name="compare" value={compare ?? ""} onChange={event => replace({ compare: event.target.value || null })}>
            <option value="">{t("选择旧版本", "Choose version")}</option>
            {[...(versions?.versions ?? []), ...older].filter(item => item.id !== chosen).map(item => <option key={item.id} value={item.id}>v{item.number}</option>)}
          </select>
        </label>}
        {impactError?.key === viewKey ? <Notice code={impactError.error} /> : impact ? <>
          {impact.changes.length > 0 && <table className="pw-impact"><thead><tr><th scope="col">{t("资产 / 规则", "Asset / rule")}</th>
            <th scope="col">{t("变更前", "Before")}</th><th scope="col">{t("变更后", "After")}</th></tr></thead>
            <tbody>{impact.changes.map(change => <tr key={change.key}><th scope="row">{keys[change.key]}</th>
              <td><code>{JSON.stringify(change.before)}</code></td><td><code>{JSON.stringify(change.after)}</code></td></tr>)}</tbody></table>}
          {!impact.changes.length && <p>{t("所选版本没有合同差异。", "There are no contract differences.")}</p>}
          <p>{impact.plans.length} {t("个计划", "plans")} · {impact.assets.length} {t("个已登记产物", "registered revisions")}</p>
          <ul className="pw-rows">{impact.assets.map(item => <li className="pw-row" key={item.revisionId}>
            <Link href={"/library?" + new URLSearchParams({ project: projectId, asset: item.assetId, revision: item.revisionId })}>{item.name}</Link><small>{item.direct ? t("直接引用", "Direct reference") : t("传递影响", "Indirect impact")}</small></li>)}</ul>
        </> : requested === viewKey ? <p role="status">{t("正在读取影响…", "Loading impact…")}</p>
          : !compare && <p>{t("发布后续版本后，即可对比风格变更。", "Publish another version to compare style changes.")}</p>}
      </Panel>
      <Panel title={t("版本记录", "Version history")} icon="clock">
        <ul className="pw-rows pw-version-list">{versionsList.map(item => <li className="pw-row" key={item.id}>
          <button className="outline" type="button" aria-pressed={chosen === item.id} onClick={() => { setDraft(null); replace({ styleId: item.id }); }}>v{item.number}</button>
          <div className="pw-fill"><strong>{t("风格合约", "Style contract")} v{item.number}</strong><time dateTime={item.createdAt}>{date(item.createdAt)}</time></div>
          {item.id === current && <span className="pw-state">{t("当前", "Current")}</span>}<code>{item.digest.slice(0, 10)}</code></li>)}</ul>
        {(before ?? versions?.next) != null && <button type="button" className="outline" onClick={() => {
          const cursor = before ?? versions?.next;
          void api<{ versions: Version[]; next: number | null }>(base + "/style-revisions?before=" + cursor).then(result => {
            setOlder(items => [...items, ...result.versions]); setBefore(result.next ?? 0);
          }, failure => setProblem(errorCode(failure)));
        }} disabled={before === 0}>{t("加载更早版本", "Load older versions")}</button>}
      </Panel>
    </div>
    {summary?.latest?.prompt && <div className="pw-actions"><Link className="outline" href={"/studio/projects/" + projectId + "/scope"} onNavigate={replan}>
      <Icon name="sparkles" />{t("用当前版本重新规划", "Replan with the active version")}
    </Link></div>}
  </>;
}

function Palette({ colors }: { colors: StylePayload["palette"]["colors"] }) {
  const { t } = useProjectWorkspace();
  const [selected, setSelected] = useState("");
  const [copied, setCopied] = useState("");
  async function copyColor(hex: string) {
    setSelected(hex);
    setCopied("");
    try {
      await navigator.clipboard.writeText(hex);
      setCopied(hex);
    } catch {
      // Leave a selectable value when clipboard access is unavailable.
    }
  }
  return <>
    <div className="pw-swatches">{colors.map(color => {
      const label = [color.name, color.hex].filter(Boolean).join(" ");
      return <button key={color.index} type="button" style={{ backgroundColor: color.hex }}
        title={label} aria-label={t("复制色值 ", "Copy color ") + label}
        data-selected={selected === color.hex} onClick={() => void copyColor(color.hex)} />;
    })}</div>
    <small className="pw-color-value" role="status">{!selected ? t("点击色块复制色值", "Select a color to copy its hex value")
      : <>{copied === selected ? t("已复制 ", "Copied ") : t("色值 ", "Hex ")}<code>{selected}</code></>}</small>
  </>;
}
