import type { LiveStatus } from "../live-status";

/** The public page as signed-in people read it on the app's hostname, whatever answers at the public address. */
export const SIGNED_IN_PAGE = "/status-pages/public/";

export const leadsElsewhere = (live: LiveStatus) => live.page?.elsewhere === true;

/** Whether the public address does not show this page yet, so that a link there would not show the owner their page. */
export const unreachedAtAddress = (live: LiveStatus) => !live.preview && live.publishedAt !== null && live.page !== null && live.page.ok !== true;
