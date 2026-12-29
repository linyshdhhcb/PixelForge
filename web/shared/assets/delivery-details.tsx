import { type Locale, uiText } from "../i18n/locale";
import "./delivery-details.css";

export function formatBytes(bytes: number | undefined, locale: Locale) {
  if (bytes === undefined || !Number.isSafeInteger(bytes) || bytes < 0) return uiText(locale, "未知", "Unknown");
  return bytes.toLocaleString(locale) + " B";
}

type Props = {
  locale: Locale;
  rows: ReadonlyArray<{ label: string; value: string }>;
  note?: string;
};

export function DeliveryDetails({ locale, rows, note }: Props) {
  return <div className="pf-delivery-details">
    <dl aria-label={uiText(locale, "交付预检", "Delivery preview")}>
      {rows.map(({ label, value }, index) => <div key={label + index}>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>)}
    </dl>
    {note && <p>{note}</p>}
  </div>;
}
