export type PublicSubscriptionChannels = {
  /** The page's email form. */
  email: boolean;
  /** Lamp's own confirmation mail: incident follows by email and webhook contacts. Off with MAIL_RECIPIENTS=subscribers. */
  lampEmail: boolean;
  sms: boolean;
  webhook: boolean;
  slack: boolean;
  teams: boolean;
  /** The owner's switch "Send nothing to subscribers" is on: no channel is offered and the page says so. */
  paused?: true;
};

export const noPublicSubscriptionChannels: PublicSubscriptionChannels = {
  email: false, lampEmail: false, sms: false, webhook: false, slack: false, teams: false,
};

export const updatesPaused = "This page isn’t sending updates to subscribers at the moment.";
export const emailUpdatesOff = "Email updates aren’t switched on for this page.";
export const emailSubscriptionsUnavailable = `<p>${emailUpdatesOff}</p>`;
