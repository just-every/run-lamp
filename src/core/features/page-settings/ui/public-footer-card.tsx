import { defaultPublicFooter, type PublicFooter } from "../../../shared/public-footer";

const fields = [
  ["supportEmail", "Support email", "email"],
  ["contactUrl", "Contact page", "url"],
  ["twitterUrl", "X / Twitter", "url"],
  ["facebookUrl", "Facebook", "url"],
  ["accessibilityUrl", "Accessibility report", "url"],
] as const;

export function PublicFooterCard({ value = defaultPublicFooter, onChange }: {
  value?: PublicFooter;
  onChange: (footer: PublicFooter, immediate?: boolean) => void;
}) {
  return <section className="data-card page-card" aria-labelledby="public-footer-title">
    <p className="card-kicker" id="public-footer-title">Support and public footer</p>
    <div className="settings-grid">
      {fields.map(([key, label, type]) => <label key={key} className="form-label">{label}
        <input type={type} value={value[key]} onChange={event => onChange({ ...value, [key]: event.target.value })} />
        {key === "accessibilityUrl" && <small>Leave blank to link to Lamp’s report on this status page.</small>}
      </label>)}
    </div>
    <label className="checkbox-label"><input type="checkbox" checked={value.showOperatorSignIn}
      onChange={event => onChange({ ...value, showOperatorSignIn: event.target.checked }, true)} />Show operator sign-in on the public page</label>
  </section>;
}
