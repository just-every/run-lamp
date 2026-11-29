export type PublicSubscriptionChannels = {
  /** The page's email form. */
  email: boolean;
  /** Lamp's own confirmation mail: incident follows by email and webhook contacts. Off with MAIL_RECIPIENTS=subscribers. */
  lampEmail: boolean;
  sms: boolean;
  webhook: boolean;
  slack: boolean;
  teams: boolean;
};

export const noPublicSubscriptionChannels: PublicSubscriptionChannels = {
  email: false, lampEmail: false, sms: false, webhook: false, slack: false, teams: false,
};

export const emailUpdatesOff = "Email updates aren’t switched on for this page.";
export const emailSubscriptionsUnavailable = `<p>${emailUpdatesOff}</p>`;
