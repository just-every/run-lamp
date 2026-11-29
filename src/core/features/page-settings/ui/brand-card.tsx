import { useState } from "react";

import type { HeaderText } from "../../../shared/page-theme";
import type { PageSettingsView } from "../service";
import type { WebsiteReadResponse } from "../../website";
import { appApi, useAppData } from "../../../app/client/ui/api";
import { Button } from "../../../app/client/ui/button";
import { isVectorMark, markToPng, uploadMark } from "../../../app/client/ui/mark-image";

type WebsiteResponse = { website: { url: string; readAt: string } | null };
const shortUrl = (value: string) => value.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

export function BrandCard({ settings, accentColor, headerText, footerCreditEnabled, onAccentChange, onHeaderTextChange, onFooterCreditChange, onSettings, busy, setBusy, setStatus }: {
  settings: PageSettingsView; accentColor: string; headerText: HeaderText; footerCreditEnabled: boolean;
  onAccentChange: (value: string, immediate?: boolean) => void; onHeaderTextChange: (value: HeaderText) => void; onFooterCreditChange: (value: boolean) => void; onSettings: (settings: PageSettingsView) => void;
  busy: boolean; setBusy: (value: boolean) => void; setStatus: (value: string | null) => void;
}) {
  const website = useAppData<WebsiteResponse>("/api/app/website");

  const [address, setAddress] = useState("");
  const [accentBlurred, setAccentBlurred] = useState(false);
  const accentInvalid = !/^#[0-9a-f]{6}$/i.test(accentColor);
  const showAccentError = accentBlurred && accentInvalid;
  const known = website.data?.website ?? null;

  async function run(work: () => Promise<string>) {
    setBusy(true); setStatus(null);
    try { setStatus(await work()); }
    catch (cause) { setStatus(cause instanceof Error ? cause.message : "That did not work. Try again."); }
    finally { setBusy(false); }
  }
  const saveMark = async (source: string, vector: boolean) => onSettings(await uploadMark(await markToPng(source, vector)) as PageSettingsView);

  const readWebsite = (input: string) => run(async () => {
    const result = await appApi<WebsiteReadResponse>("/api/app/website/read", { method: "POST", body: JSON.stringify({ website: input }) });
    website.refresh();
    if (!result.found) return result.message;
    if (result.found.mark) await saveMark(result.found.mark.dataUrl, isVectorMark(result.found.mark.contentType));
    if (result.found.accentColor) onAccentChange(result.found.accentColor);
    return `Read ${result.found.host}: ${[result.found.mark && "mark saved", result.found.accentColor && "accent updated"].filter(Boolean).join(", ") || "nothing new to use"}.`;
  });

  return <section className="data-card brand-card" aria-labelledby="brand-title">
    <p className="card-kicker" id="brand-title">Brand</p>
    <div className="form-label">
      <label htmlFor="accent-colour">Accent colour</label>
      <span className="colour-field">
        <input type="color" className="colour-picker" aria-label="Pick accent colour" value={accentInvalid ? settings.accentColor : accentColor} onChange={event => { setAccentBlurred(false); onAccentChange(event.target.value.toUpperCase(), true); }} />
        <input id="accent-colour" required pattern="#[0-9A-Fa-f]{6}" value={accentColor} aria-invalid={showAccentError || undefined} aria-describedby={showAccentError ? "accent-colour-help accent-colour-error" : "accent-colour-help"} onChange={event => { setAccentBlurred(false); onAccentChange(event.target.value); }} onBlur={() => setAccentBlurred(true)} />
      </span>
      <small id="accent-colour-help">Pick a colour, or type it like #1F3A5F.</small>
      {showAccentError && <p className="save-message" id="accent-colour-error" role="alert">This colour has not been saved. Use # followed by six letters or numbers from 0–9 and A–F, or pick a colour above.</p>}
    </div>
    <label className="form-label">Header text
      <select value={headerText} onChange={event => onHeaderTextChange(event.target.value as HeaderText)}>
        <option value="automatic">Automatic (by contrast)</option>
        <option value="white">White</option>
        <option value="dark">Dark</option>
      </select>
    </label>
    {known ? <div className="brand-website"><span>Read from {shortUrl(known.url)} on {new Date(known.readAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span><Button type="button" variant="secondary" disabled={busy} onClick={() => readWebsite(known.url)}>Read website again</Button></div>
      : <div className="brand-website"><label className="form-label">Website<input type="text" inputMode="url" placeholder="example.com" value={address} onChange={(event) => setAddress(event.target.value)} /></label><Button type="button" variant="secondary" disabled={busy || !address.trim()} onClick={() => readWebsite(address)}>Read website</Button></div>}
    <label className="checkbox-label"><input type="checkbox" checked={footerCreditEnabled} onChange={(event) => onFooterCreditChange(event.target.checked)} />Show the Powered by Lamp footer credit</label>
  </section>;
}
