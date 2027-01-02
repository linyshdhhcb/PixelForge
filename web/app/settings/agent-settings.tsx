"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { AgentCatalogEntry, AgentCommand, AgentSelection } from "../../../src/contracts/runtime-settings";
import { api, post } from "../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { settingsError, type SettingsCopy } from "./settings-copy";

type Source = "installed" | "registry" | "manual";
const blank = { name: "", command: "", args: [] as string[] };
type Props = {
  guided?:boolean;
  stored: AgentSelection;
  mode: AgentSelection["mode"];
  onModeChange: (mode: AgentSelection["mode"]) => void;
  t: SettingsCopy;
  onSave: (value: AgentSelection) => Promise<void>;
};
const endpoint = "/api/v1/settings/agents";

export function AgentSettings({ guided, stored, mode, onModeChange, onSave, t }: Props) {
  const initial = stored.mode === "local" ? stored.command : blank;
  const [source, setSource] = useState<Source|null>(guided&&stored.mode!=="local"?null:"manual");
  const [draft, setDraft] = useState(initial);
  const [args, setArgs] = useState(initial.args.join("\n"));
  const [agents, setAgents] = useState<AgentCatalogEntry[]>([]);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function act(task: (signal: AbortSignal) => Promise<void>) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setSaved(false);
    setError(null);
    try { await task(controller.signal); }
    catch (failure) { if (!controller.signal.aborted) setError(failure); }
    finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function select(entry: AgentCommand) {
    setDraft(entry);
    setArgs(entry.args.join("\n"));
    setSource("manual");
    setChecked(false);
    setSaved(false);
    setError(null);
  }

  function open(next: Source) {
    setSource(next);
    setAgents([]);
    setQuery("");
    setError(null);
    if (next === "manual") return;
    void act(async signal => {
      const result = await api<{ agents: AgentCatalogEntry[] }>(endpoint + "/" + next, { signal });
      setAgents(result.agents);
    });
  }

  const command = { name: draft.name.trim(), command: draft.command.trim(), args: args.split(/\r?\n/).filter(line => line.length > 0) };
  const valid = mode === "builtin" || Boolean(command.command && command.name && command.args.length <= 32);
  const shown = agents.filter(agent => (agent.name + " " + agent.id).toLowerCase().includes(query.trim().toLowerCase()));

  const currentStep=guided&&mode==="local"&&!saved?(checked?2:valid?1:0):null;

  return <section className="pf-config-panel pf-config-agent" id="agent" aria-labelledby="agent-heading">
    <div className="pf-config-subheading"><Icon name="sparkles" /><h2 id="agent-heading">{t.agent}</h2>
      {mode===stored.mode&&<span className="pf-config-state" data-active="true">{stored.mode === "local" ? stored.command.name : t.builtin}</span>}
    </div>
    <p>{mode === "local" ? t.localAgentHelp : t.agentHelp}</p>
    <form aria-busy={busy} onSubmit={event => {
      event.preventDefault();
      if (!valid) return;
      void act(async () => { await onSave(mode === "builtin" ? { mode } : { mode, command }); setSaved(true); });
    }}>
      <fieldset className="pf-config-modes" disabled={busy} aria-label={t.agent}>
        <label><input type="radio" name="agent-mode" checked={mode === "builtin"} onChange={() => { onModeChange("builtin"); setSaved(false); }} />{t.builtin}</label>
        <label><input type="radio" name="agent-mode" checked={mode === "local"} onChange={() => { onModeChange("local"); setSaved(false); }} />{t.local}</label>
      </fieldset>
      {mode === "local" && <div className="pf-config-local">
        {guided&&<div className="pf-acp-steps">
          <ol>
            {[t.installed,t.verifyAgent,t.saveAgent].map((step,i)=><li key={step} aria-current={currentStep===i?"step":undefined}>
              <span>{i+1}</span>{step}
            </li>)}
          </ol>
          <p>{t.acpHint}</p>
        </div>}
        <p>{t.trust}</p>
        <div className="pf-config-actions" role="group" aria-label={t.local}>
          <button type="button" className={currentStep===0&&source===null?"pf-config-cta":undefined} disabled={busy} aria-pressed={source === "installed"} onClick={() => open("installed")}>{t.installed}</button>
          <button type="button" disabled={busy} aria-pressed={source === "registry"} onClick={() => open("registry")}>{t.registry}</button>
          <button type="button" disabled={busy} aria-pressed={source === "manual"} onClick={() => open("manual")}>{t.manual}</button>
        </div>
        {source && source !== "manual" && <>
          {source === "registry" && <label className="pf-config-search">{t.registrySearch}
            <input type="search" name="registry-search" autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} />
          </label>}
          {!busy && !shown.length && !error && <p role="status">{source === "registry" ? t.registryEmpty : t.installedEmpty}</p>}
          {shown.length > 0 && <ul className="pf-config-list">{shown.map(agent => <li key={agent.id}>
            <div><strong>{agent.name}</strong>{agent.version && <span> {agent.version}</span>}
              {!agent.supported && <small>{t.unavailable}</small>}</div>
            <button type="button" disabled={!agent.supported || busy} onClick={() => {
              if (agent.command) { select(agent.command); return; }
              void act(async signal => {
                const result = await post<{ command: AgentCommand }>(endpoint + "/registry", { id: agent.id, version: agent.version }, undefined, signal);
                select(result.command);
              });
            }}>{agent.command ? t.use : t.install} <span className="pf-config-sr">{agent.name}</span></button>
          </li>)}</ul>}
        </>}
        {source === "manual" && <fieldset className="pf-config-fields" disabled={busy}>
          <label>{t.name}<input name="agent-name" autoComplete="off" maxLength={80} value={draft.name} required
            onChange={event => { setDraft({ ...draft, name: event.target.value }); setChecked(false); setSaved(false); }} /></label>
          <label>{t.command}<input name="agent-command" autoComplete="off" spellCheck={false} maxLength={1024} value={draft.command}
            aria-describedby="agent-command-hint" required onChange={event => { setDraft({ ...draft, command: event.target.value }); setChecked(false); setSaved(false); }} />
            <small id="agent-command-hint">{t.commandHint}</small></label>
          <label className="pf-config-wide">{t.args}<textarea name="agent-args" spellCheck={false} maxLength={8192} rows={3} value={args}
            onChange={event => { setArgs(event.target.value); setChecked(false); setSaved(false); }} /></label>
        </fieldset>}
        {source !== "manual" && command.name && <p>{t.selected} · {command.name}</p>}
      </div>}
      <div className="pf-config-actions">
        <button className={!guided||mode==="builtin"||currentStep===2?"pf-config-cta":undefined} type="submit" disabled={busy || !valid}>{t.saveAgent}</button>
        {mode === "local" && <button type="button" className={currentStep===1?"pf-config-cta":undefined} disabled={busy || !valid} onClick={() => {
          setChecked(false);
          void act(async signal => { await post(endpoint + "/test", command, undefined, signal); setChecked(true); });
        }}>{t.verifyAgent}</button>}
      </div>
      {(busy || checked || saved) && <p className="pf-config-feedback" role="status">{busy ? t.saving : saved ? t.saved : t.acpOk}</p>}
      {guided&&saved&&mode==="local"&&<Link className="pf-acp-return" href="/#create">{t.backToCreate}<Icon name="arrow"/></Link>}
      {error ? <p role="alert" className="pf-config-error">{settingsError(error, t)}</p> : null}
    </form>
  </section>;
}
