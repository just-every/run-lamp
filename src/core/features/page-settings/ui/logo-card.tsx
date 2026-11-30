import { useState } from "react";
import type { PageSettingsView } from "../service";
import { appApi } from "../../../app/client/ui/api";
import { markToPng, readFileAsDataUrl, uploadMark, uploadIcon } from "../../../app/client/ui/mark-image";
import { Button } from "../../../app/client/ui/button";

export function PageLogoField({ src, busy, upload, remove }: {
  src: string | null; busy: boolean; upload: (file: File) => void; remove: () => void;
}) {
  return <>
    <label className="form-label">Logo{src ? <img className="page-logo-preview" src={src} alt="Your logo" /> : null}
      <input aria-label="Logo" type="file" accept="image/svg+xml,image/png,image/jpeg,image/webp" disabled={busy} onChange={event => {
        const file = event.target.files?.[0];
        if (file) upload(file);
        event.target.value = "";
      }} />
    </label>
    {src ? <Button type="button" variant="secondary" disabled={busy} onClick={remove}>Remove logo</Button> : null}
  </>;
}

export function LogoCard({ settings, onSettings }: { settings: PageSettingsView; onSettings: (settings: PageSettingsView) => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const version = encodeURIComponent(settings.updatedAt);
  async function run(work: () => Promise<PageSettingsView>) {
    setBusy(true); setMessage(null);
    try { onSettings(await work()); setMessage("Saved · live"); }
    catch (cause) { setMessage(cause instanceof Error ? cause.message : "The image could not be saved."); }
    finally { setBusy(false); }
  }
  const upload = (file: File | undefined, icon: boolean) => {
    if (!file) return;
    void run(async () => {
      const png = await markToPng(await readFileAsDataUrl(file), file.type === "image/svg+xml", icon);
      return await (icon ? uploadIcon(png) : uploadMark(png)) as PageSettingsView;
    });
  };
  const remove = (icon: boolean) => run(async () => (await appApi<{ settings: PageSettingsView }>(icon ? "/api/app/page-settings/theme-assets/icon" : "/api/app/page-settings/logo", { method: "DELETE" })).settings);
  const sharePath = "/api/app/page-settings/theme-assets/share";
  const shareAvailable = settings.themeAssetAvailability.share;
  function uploadShare(file: File) {
    const body = new FormData();
    body.set("file", file);
    void run(async () => {
      const response = await fetch(sharePath, { method: "POST", body, headers: { Accept: "application/json" } });
      const result = await response.json() as { settings?: PageSettingsView; error?: string };
      if (!response.ok || !result.settings) throw new Error(result.error ?? "The link preview image could not be saved.");
      return result.settings;
    });
  }
  return <section className="data-card logo-card" aria-label="Logo and square icon"><p className="card-kicker">Logo and square icon</p>
    <p>Wide logos work best, at least 480 px wide. A separate square icon is optional.</p>
    <PageLogoField src={settings.logoKey ? `/api/app/page-settings/brand/logo?v=${version}` : null} busy={busy} upload={file => upload(file, false)} remove={() => void remove(false)} />
    <label className="form-label">Square icon<img width="36" height="36" src={`/api/app/page-settings/brand/mark?v=${version}`} alt="Your small mark" /><input aria-label="Square icon" type="file" accept="image/svg+xml,image/png,image/jpeg,image/webp" disabled={busy} onChange={event => upload(event.target.files?.[0], true)} /><small>Used for your tab and small mark.</small></label>
    {settings.themeAssetAvailability.icon && <Button type="button" variant="secondary" disabled={busy} onClick={() => remove(true)}>Remove square icon</Button>}
    <label className="form-label">Link preview image
      {shareAvailable && <img className="page-share-preview" width="240" src={`/api/app/page-settings/brand/share?v=${version}`} alt="Your link preview" />}
      <input aria-label="Link preview image" type="file" accept="image/png" disabled={busy} onChange={event => {
        const file = event.target.files?.[0];
        if (file) uploadShare(file);
        event.target.value = "";
      }} />
      <small>Lamp uses your square icon for link previews. Upload a separate PNG to replace it. 1200 × 630 px is recommended.</small>
    </label>
    {shareAvailable && <Button type="button" variant="secondary" disabled={busy} onClick={() => void run(async () => (await appApi<{ settings: PageSettingsView }>(sharePath, { method: "DELETE" })).settings)}>Remove link preview image</Button>}
    {message && <p role="status">{message}</p>}
  </section>;
}
