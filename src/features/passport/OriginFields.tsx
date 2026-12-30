import { COUNTRIES, countryByCode, flagOf } from "./countries";

/** "Where it's from" on the Edit page and the import review: a country, and how to say it ("Sichuan, China"). */
export function OriginFields({ country, label, onChange }: {
  country: string | null;
  label: string;
  onChange: (country: string | null, label: string) => void;
}) {
  function pick(code: string) {
    const next = code || null;
    const before = countryByCode(country)?.name;
    // The label follows the country unless someone wrote their own.
    onChange(next, !label.trim() || label === before ? (countryByCode(next)?.name ?? "") : label);
  }
  return (
    <fieldset className="space-y-3">
      <legend className="text-xl font-semibold">Which country is the dish from?</legend>
      <p className="text-sm text-ink-soft">For the cooking passport. For a fusion or home dish, pick the closest honest origin.</p>
      <div>
        <label htmlFor="origin-country" className="label">Country</label>
        <select id="origin-country" className="field h-14 text-lg" value={country ?? ""} onChange={(e) => pick(e.target.value)}>
          <option value="">Not sure yet</option>
          {COUNTRIES.map((c) => (
            <option key={c.code} value={c.code}>{flagOf(c.code)} {c.name}</option>
          ))}
        </select>
      </div>
      {country && (
        <div>
          <label htmlFor="origin-label" className="label">How to say it</label>
          <input id="origin-label" className="field h-14 text-lg" maxLength={60} placeholder="e.g. Sichuan, China or Chinese-American"
            value={label} onChange={(e) => onChange(country, e.target.value)} />
        </div>
      )}
    </fieldset>
  );
}
