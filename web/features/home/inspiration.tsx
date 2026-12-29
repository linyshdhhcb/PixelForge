import * as Dialog from "@radix-ui/react-dialog";
import Link from "next/link";
import { online } from "../../shared/demo";
import { WorkspaceIcon as Icon } from "../../shared/ui/workspace-icon";
import { homeCopy, themes, type Theme } from "./home-copy";

type Locale = keyof typeof homeCopy;
export type Genre = Theme | number;

export function example(locale: Locale, genre: Genre) {
  const t = homeCopy[locale];
  if (online) {
    const [title, detail, prompt] = t.onlineTemplates[typeof genre === "number" ? themes.length + genre : themes.indexOf(genre)]!;
    return { title, detail, prompt };
  }
  if (typeof genre === "number") {
    const other = t.other[genre]!;
    return { title: other.name, detail: "", prompt: other.prompt };
  }
  return t.cards[genre];
}

export function Inspiration({ locale, active, disabled, choose }: {
  locale: Locale;
  active: Genre | null;
  disabled: boolean;
  choose: (genre: Genre, pointer: boolean) => void;
}) {
  const t = homeCopy[locale];
  return <section className="pf-section pf-inspiration" aria-labelledby="pf-inspiration-heading">
    <div className="pf-section-heading">
      <h2 id="pf-inspiration-heading"><Icon name="sparkles" />{t.tryTemplate}</h2>
      <span className="pf-template-hint">{t.templateHint}</span>
      <div className="pf-extra-genres">
        {t.other.map((_, i) => <button type="button" key={i} disabled={disabled}
          aria-pressed={active === i} onClick={event => choose(i, event.detail > 0)}>
          <Icon name={i ? "car" : "gamepad"} />{example(locale, i).title}
        </button>)}
      </div>
    </div>
    <div className="pf-genres" role="group" aria-label={t.genres}>
      {themes.map(theme => {
        const { title, detail } = example(locale, theme);
        const description = "pf-template-" + theme;
        return <button type="button" key={theme} aria-label={title} aria-describedby={description}
          disabled={disabled} aria-pressed={active === theme} onClick={event => choose(theme, event.detail > 0)}>
          <span aria-hidden="true" className={`pf-cover pf-cover--${theme}`} />
          <strong>{title}</strong>
          <span id={description}>{detail}</span>
          <Icon name={active === theme ? "check-round" : "arrow"} />
        </button>;
      })}
    </div>
  </section>;
}

const featureIcons = ["clipboard", "run", "mountains", "scan", "download"] as const;

export function CreationGuide({ locale, localTools }: { locale: Locale; localTools: boolean }) {
  const t = homeCopy[locale];
  return <Dialog.Root>
    <Dialog.Trigger className="pf-guide-trigger"><Icon name="info" />{t.guide}</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="pf-agent-overlay" />
      <Dialog.Content className="pf-agent" aria-label={t.agentPanel}>
        <div className="pf-agent-title">
          <img alt="" src="/home/agent.png" width={64} height={64} />
          <div>
            <Dialog.Title>PixelForge Agent</Dialog.Title>
            <Dialog.Description>{t.agentSubtitle}</Dialog.Description>
          </div>
          <Dialog.Close aria-label={t.close}><Icon name="close" /></Dialog.Close>
        </div>
        <ul className="pf-features">
          {t.features.map(([title, blurb], i) => (
            <li key={title}>
              <Icon name={featureIcons[i]!} />
              <div><h3>{title}</h3><p>{blurb}</p></div>
            </li>
          ))}
        </ul>
        {localTools && <Dialog.Close asChild><Link href="/settings"><Icon name="settings" />{t.setup}<Icon name="arrow" /></Link></Dialog.Close>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
