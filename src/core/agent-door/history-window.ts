import { z } from "zod";
import { ToolRefusal } from "../../../modules/agent-door/index.ts";
import { COMPONENT_STATES } from "../shared/domain";
import { ulidSchema } from "../shared/ids";

const utc = z.iso.datetime().max(24).regex(/T\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/);
export const historyWindow = z.strictObject({
  component_id: ulidSchema, from: utc, to: utc,
}).describe("One currently public component. UTC from inclusive to exclusive, at most 31 days. Use Z and up to millisecond precision.");
export type HistoryWindow = z.infer<typeof historyWindow>;
export const pageLimit = z.number().int().min(1).max(50).optional();
export const timing = z.enum(["before_window", "in_window"]);
export const coverage = z.strictObject({
  window: historyWindow,
  current_component_state: z.enum(COMPONENT_STATES).nullable(),
  history_limit: z.string(),
});

// Compare instants at Lamp's stored precision. A continuation must repeat its
// scope explicitly, even if the caller only drops the filter by accident.
export function checkedWindow(window?: HistoryWindow, cursor?: { window?: HistoryWindow }) {
  const normalize = (value: HistoryWindow) => {
    const from = Date.parse(value.from), to = Date.parse(value.to);
    if (!(to > from && to - from <= 31 * 86400_000)) throw new ToolRefusal("invalid_arguments");
    return { component_id: value.component_id, from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  };
  const scope = window && normalize(window);
  if (cursor && JSON.stringify(scope) !== JSON.stringify(cursor.window && normalize(cursor.window))) {
    throw new ToolRefusal("invalid_arguments");
  }
  return scope;
}
