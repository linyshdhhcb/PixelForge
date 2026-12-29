"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { useRef, useState } from "react";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import "./entry.css";

type Editor = typeof import("./editor").SampleEditor;

// Keep the session alive if a task finishes and replaces the workbench empty state.
export function useSampleEditor(zh: boolean, disabled: boolean) {
  const trigger = useRef<HTMLButtonElement>(null);
  const resume = useRef<HTMLElement | null>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [Editor, setEditor] = useState<Editor>();
  const [failed, setFailed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const title = zh ? "试改样例" : "Try a sample";

  function load() {
    setFailed(false);
    void import("./editor").then(mod => setEditor(() => mod.SampleEditor), () => setFailed(true));
  }

  function close() {
    resume.current = null;
    setConfirm(false);
    setDirty(false);
    setHost(null);
  }

  const button = <button ref={trigger} type="button" disabled={disabled} className="pf-sample-entry"
    aria-haspopup="dialog" aria-expanded={!!host}
    onClick={e => {
      setHost(e.currentTarget.closest<HTMLElement>(".pf-shell") ?? document.body);
      if (!Editor) load();
    }}>
    <Icon name="palette" />{title}
  </button>;
  const dialog = <Dialog.Root open={!!host} onOpenChange={open => {
    if (open) return;
    if (dirty) {
      resume.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setConfirm(true);
    } else close();
  }}>
    {host && <Dialog.Portal container={host}>
      <Dialog.Overlay className="pf-sample-shade" />
      <Dialog.Content className="pf-sample-window" onKeyDown={e => e.stopPropagation()}
        onCloseAutoFocus={e => {
          e.preventDefault();
          if (trigger.current && !trigger.current.disabled) return trigger.current.focus();
          const controls = host.querySelectorAll<HTMLElement>(".ws-bar button:enabled, .pf-brief textarea:enabled");
          Array.from(controls).find(control => control.getClientRects().length)?.focus();
        }}>
        <header>
          <div>
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Description>{zh ? "仅在此窗口编辑，无需模型，不写入项目。" : "Local copy only. No model or project changes."}</Dialog.Description>
          </div>
          <Dialog.Close type="button" aria-label={zh ? "关闭" : "Close"}><Icon name="close" /></Dialog.Close>
        </header>
        {Editor ? <Editor zh={zh} onDirty={setDirty} /> : failed ?
          <div className="pf-sample-message" role="alert">
            {zh ? "无法加载编辑器" : "Couldn’t load the editor"}
            <button type="button" onClick={load}>{zh ? "重试" : "Retry"}</button>
          </div> :
          <div className="pf-sample-message" role="status">{zh ? "正在打开样例…" : "Opening sample…"}</div>}
        <Dialog.Root open={confirm} onOpenChange={setConfirm}>
          <Dialog.Portal container={host}>
            <Dialog.Overlay className="pf-sample-shade pf-sample-dim" />
            <Dialog.Content className="pf-sample-window pf-sample-confirm" role="alertdialog" onCloseAutoFocus={e => {
              e.preventDefault();
              if (resume.current?.isConnected) resume.current.focus();
              resume.current = null;
            }}>
              <Dialog.Title>{zh ? "放弃这次修改？" : "Discard these changes?"}</Dialog.Title>
              <Dialog.Description>{zh ? "修改尚未下载，关闭后无法找回。" : "Closing will lose your changes. You haven’t downloaded this version."}</Dialog.Description>
              <div>
                <Dialog.Close className="pf-sample-primary" type="button">{zh ? "继续编辑" : "Keep editing"}</Dialog.Close>
                <button type="button" onClick={close}>{zh ? "放弃修改" : "Discard changes"}</button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </Dialog.Content>
    </Dialog.Portal>}
  </Dialog.Root>;
  return { button, dialog };
}
