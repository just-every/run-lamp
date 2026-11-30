import { componentStateLabels } from "../../shared/component-state-label";
import subscribeScript from "../subscribers/public-subscribe-form.js?raw";
import markPopoverScript from "./mark-popover.js?raw";

/** Browser-only behavior and CSS belong to generated snapshot artifacts. */
export const publicPageScript = String.raw`(() => {
  const stateLabels = ${JSON.stringify(componentStateLabels)};
  const label = document.querySelector('[data-timezone-label]');
  const zone = label?.getAttribute('data-timezone') || 'UTC';
  const dateTime = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const zoneOffset = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' });
  setInterval(async () => {
    try {
      const response = await fetch('/api/public/status', { headers: { Accept: 'application/json' } });
      if (!response.ok) return;
      const data = await response.json();
      const overall = document.querySelector('[data-overall]'), generated = document.querySelector('[data-generated-at]'), latest = document.querySelector('[data-newest-update]');
      const stateLabel = Object.hasOwn(stateLabels, data.overall) ? stateLabels[data.overall] : data.overall;
      if (overall && overall.textContent !== stateLabel) {
        overall.textContent = stateLabel;
        const banner = overall.closest('.status-banner');
        if (banner) banner.className = 'status-banner ' + data.overall.toLowerCase().replaceAll(' ', '-');
      }
      const summary = data.incident ? data.incident.summary : 'There are no open incidents.';
      if (latest && latest.textContent !== summary) latest.textContent = summary;
      if (generated) {
        const time = generated.querySelector('time');
        if (time && time.dateTime !== data.generatedAt) {
          const date = new Date(data.generatedAt);
          const parts = dateTime.formatToParts(date);
          const part = type => parts.find(entry => entry.type === type).value;
          const offset = zoneOffset.formatToParts(date).find(part => part.type === 'timeZoneName').value;
          const utcOffset = offset === 'GMT' ? 'UTC+00:00' : offset.replace(/^GMT/, 'UTC');
          const shown = part('month') + ' ' + part('day') + ', ' + part('year') + ', ' + part('hour') + ':' + part('minute') + ' ' + utcOffset;
          time.dateTime = data.generatedAt;
          time.textContent = shown;
          const detailTime = document.querySelector('[data-generation-details] time');
          if (detailTime) {
            detailTime.dateTime = data.generatedAt;
            detailTime.textContent = shown;
          }
        }
      }
    } catch {
      // Keep the most recent status that loaded successfully.
    }
  }, 30000);
})();${subscribeScript}${markPopoverScript}`;
