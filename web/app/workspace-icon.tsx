export function WorkspaceIcon({ name, className }: { name: string; className?: string }) {
  return <svg className={className ? `pf-icon ${className}` : "pf-icon"} viewBox="0 0 24 24" aria-hidden="true">
    <use href={`/icons/home-ui.svg#${name}`} />
  </svg>;
}
