import styles from "./pixel-forge.module.css";

export function PixelForgeWait({ label, compact = false }: { label: string; compact?: boolean }) {
  return <div className={styles.forge} role="status" aria-label={label} data-compact={compact}>
    <div className={styles.platform} />
    <img className={styles.cat} src="/home/mark.svg" alt="" />
    <div className={styles.bits} aria-hidden="true">
      <i /><i /><i /><i /><i /><i />
    </div>
  </div>;
}
