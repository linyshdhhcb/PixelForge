"use client";
import { uiText } from "../../shared/i18n/locale";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { AgentSelection, RuntimeSettingsInput, RuntimeSettingsView } from "../../../src/contracts/runtime-settings";
import { api } from "../../shared/api-client";
import { useWorkspace } from "../../shared/layout/app-shell";
import { AgentSettings } from "./agent-settings";
import { ProviderSettings } from "./provider-settings";
import { settingsCopy } from "./settings-copy";
import "./settings.css";

const url = "/api/v1/settings";
const fields = ["chat", "image"] as const;
export default function SettingsPage() {
  const { locale,localTools } = useWorkspace();
  const t = settingsCopy[locale];
  const [selectedMode, setSelectedMode] = useState<AgentSelection["mode"]>();
  const [acpGuide,showAcpGuide]=useState(false);
  const [draftLink,setLink]=useState("");
  useEffect(()=>{
    const q=new URLSearchParams(window.location.search),from=q.get("from"),draft=q.get("draft");
    if(localTools&&q.get("connect")==="acp"&&!from&&!draft){
      showAcpGuide(true);
      setSelectedMode("local");
    }
    if(from&&draft&&/^prj_[a-f0-9]{32}$/.test(from)&&/^draft_[a-f0-9]{32}$/.test(draft))
      setLink("/?from="+from+"&draft="+draft+"#create");
  },[localTools]);
  const [configuration, setConfiguration] = useState<RuntimeSettingsView>();
  const [failure, setFailure] = useState<string>();
  const mode = selectedMode ?? configuration?.agent.mode ?? "builtin";
  const saved = useRef<RuntimeSettingsView | undefined>(undefined);
  const pending = useRef<Promise<RuntimeSettingsView> | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api<RuntimeSettingsView>(url, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) { saved.current = value; setConfiguration(value); }
    }, error => { if (!controller.signal.aborted) setFailure(error instanceof Error ? error.message : "error"); });
    return () => controller.abort();
  }, []);

  async function update(patch: Omit<RuntimeSettingsInput, "revision">) {
    const preceding = pending.current;
    const request = (async () => {
      await preceding?.catch(() => {});
      const next = await api<RuntimeSettingsView>(url, { method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ revision: saved.current?.revision ?? null, ...patch }) });
      saved.current = next;
      setConfiguration(next);
      return next;
    })();
    pending.current = request;
    try { return await request; }
    finally { if (pending.current === request) pending.current = null; }
  }

  return <main id="settings-main" className="pf-settings">
    <header className="pf-settings-heading pf-page-banner">
      <div><h1>{t.title}</h1><p>{t.intro}</p></div>
    </header>
    {draftLink&&<Link className="outline" href={draftLink}>{uiText(locale, "返回配方草稿", "Return to recipe draft")}</Link>}
    {failure ? <p role="alert">{failure === "capability_missing" ? t.localOnly : t.error}</p>
      : configuration ? <>
        <AgentSettings guided={acpGuide} stored={configuration.agent} mode={mode} onModeChange={setSelectedMode} t={t}
          onSave={async agent => { await update({ agent }); }} />
        <div className="pf-config-models" hidden={mode === "local"}>{fields.map(kind => {
          const view = configuration[kind];
          return <ProviderSettings key={kind} kind={kind} t={t} view={view}
            onSave={async provider => (await update({ [kind]: provider }))[kind]} />;
        })}</div>
      </> : <p role="status">{t.loading}</p>}
  </main>;
}
