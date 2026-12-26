/** A gateway in front of the service gave up waiting for it. The service may have taken the message, so a repeat can arrive twice.
 * Its own refusals (429, 500, 503) are not among these. */
export const gatewayStatuses = [502, 504, 520, 524];
export const answerLost = (status: number) => gatewayStatuses.includes(status);

/** Whoever sent this message cannot know whether it left. */
export const isUncertain = (cause: unknown) => (cause as { uncertain?: unknown } | null)?.uncertain === true;
