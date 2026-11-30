import subscribeScript from "../subscribers/public-subscribe-form.js?raw";
import markPopoverScript from "./mark-popover.js?raw";
import pageRefreshScript from "./page-refresh.js?raw";

/** Browser-only behavior and CSS belong to generated snapshot artifacts. */
export const publicPageScript = `${pageRefreshScript}${subscribeScript}${markPopoverScript}`;
