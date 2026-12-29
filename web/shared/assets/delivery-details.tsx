import "./delivery-details.css";

export function formatBytes(bytes: number | undefined, zh: boolean) {
  if (bytes === undefined || !Number.isSafeInteger(bytes) || bytes < 0) return zh ? "未知" : "Unknown";
  return bytes.toLocaleString(zh ? "zh-CN" : "en-US") + " B";
}

type Props = {
  zh: boolean;
  rows: ReadonlyArray<{ label: string; value: string }>;
  note?: string;
};

export function DeliveryDetails({ zh, rows, note }: Props) {
  return <div className="pf-delivery-details">
    <dl aria-label={zh ? "交付预检" : "Delivery preview"}>
      {rows.map(({ label, value }, index) => <div key={label + index}>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>)}
    </dl>
    {note && <p>{note}</p>}
  </div>;
}
