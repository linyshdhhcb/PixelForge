"use client";

import { useEffect, useRef, useState } from "react";
import type { Provider, ProviderView } from "../../../src/contracts/runtime-settings";
import { post } from "../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { settingsError, type SettingsCopy } from "./settings-copy";

type Kind = "chat" | "image";
type Props = { kind: Kind; view: ProviderView | null; t: SettingsCopy; onSave: (value: Provider | null) => Promise<ProviderView | null> };

export function ProviderSettings({ kind, view, t, onSave }: Props) {
  const [provider, setProvider] = useState(view?.provider ?? "");
  const [baseUrl, setUrl] = useState(view?.baseUrl ?? "");
  const [modelId, setModel] = useState(view?.modelId ?? "");
  const [key, setKey] = useState("");
  const [clear, setClear] = useState(false);
  const [models, setModels] = useState<string[]>();
  const [status, setStatus] = useState<"saved" | "verified" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => () => pending.current?.abort(), []);

  function providerInput(): Provider {
    return { provider: provider.trim(), baseUrl: baseUrl.trim(), modelId: modelId.trim(),
      ...(key.trim() ? { apiKey: key.trim() } : clear ? { apiKey: null } : {}) };
  }

  async function act(action: "save" | "reset" | "models" | "test") {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setStatus(null);
    setError(null);
    try {
      const draft = providerInput();
      if (action === "save" || action === "reset") {
        const next = await onSave(action === "save" ? draft : null);
        setProvider(next?.provider ?? "");
        setUrl(next?.baseUrl ?? "");
        setModel(next?.modelId ?? "");
        setModels(undefined);
        setStatus("saved");
        setKey("");
        setClear(false);
      } else if (action === "models") {
        const result = await post<{ models: string[] }>("/api/v1/settings/" + kind + "/models", { provider: draft }, undefined, controller.signal);
        setModels(result.models);
      } else {
        await post("/api/v1/settings/" + kind + "/test", { provider: draft }, undefined, controller.signal);
        setStatus("verified");
      }
    } catch (failure) { if (!controller.signal.aborted) setError(failure); }
    finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <section className="pf-config-panel" id={kind} aria-labelledby={kind + "-heading"}>
    <div className="pf-config-subheading">
      <Icon name={kind === "chat" ? "network" : "mountains"} />
      <h2 id={kind + "-heading"}>{t[kind]}</h2>
      <span className="pf-config-state" data-active={Boolean(view?.modelId)}>{view?.source === "environment" ? t.environment : view ? t.savedSource : t.unconfigured}</span>
    </div>
    <p>{kind === "chat" ? t.chatHelp : t.imageHelp}</p>
    <form ref={form} aria-busy={busy} onSubmit={event => { event.preventDefault(); void act("save"); }}>
      <fieldset disabled={busy} className="pf-config-fields">
        <label>{t.provider}<input name={kind + "-provider"} autoComplete="off" value={provider} placeholder="OpenAI compatible…" maxLength={80} required
          onChange={event => { setProvider(event.target.value); setModels(undefined); setStatus(null); }} /></label>
        <label>{t.url}<input type="url" name={kind + "-base-url"} autoComplete="off" spellCheck={false} value={baseUrl} placeholder="https://api.example.com/v1…" maxLength={1024} required
          onChange={event => { setUrl(event.target.value); setModels(undefined); setStatus(null); }} /></label>
        <label>{t.model}<input name={kind + "-model"} autoComplete="off" spellCheck={false} value={modelId} maxLength={180}
          onChange={event => { setModel(event.target.value); setStatus(null); }} /></label>
        <label>{t.key}<input type="password" name={kind + "-api-key"} autoComplete="new-password" spellCheck={false} value={key} maxLength={4096}
          placeholder={view?.hasKey && !clear ? t.keySaved : t.keyEmpty} onChange={event => { setKey(event.target.value); setClear(false); setStatus(null); }} /></label>
        {models && (models.length ? <label>{t.chooseModel}<select name={kind + "-model-list"} value={models.includes(modelId) ? modelId : ""}
          onChange={event => { if (event.target.value) setModel(event.target.value); setStatus(null); }}>
          <option value="">{t.chooseModel}</option>{models.map(model => <option key={model} value={model}>{model}</option>)}
        </select></label> : <p role="status">{t.noModels}</p>)}
      </fieldset>
      <div className="pf-config-actions">
        <button className="pf-config-cta" type="submit" disabled={busy || !modelId.trim()}>{t.save}</button>
        <button type="button" disabled={busy || !modelId.trim()} onClick={() => { if (form.current?.reportValidity()) void act("test"); }}>{t.verify}</button>
        <button type="button" disabled={busy} onClick={() => { if (form.current?.reportValidity()) void act("models"); }}>{t.discover}</button>
      </div>
      {view && <div className="pf-config-links">
        {view.hasKey && <button type="button" disabled={busy} aria-pressed={clear}
          onClick={() => { setClear(!clear); setKey(""); setStatus(null); }}>{clear ? t.undoClear : t.clearKey}</button>}
        {view.source === "saved" && <button type="button" disabled={busy} onClick={() => void act("reset")}>{t.reset}</button>}
      </div>}
      {(busy || status) && <p role="status" className="pf-config-feedback">{busy ? t.saving : status === "verified" ? t.verified : t.saved}</p>}
      {error ? <p role="alert" className="pf-config-error">{settingsError(error, t)}</p> : null}
    </form>
  </section>;
}
