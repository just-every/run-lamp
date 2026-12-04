import { z } from "zod";
import { ToolRefusal, type ClassAndFacts, type JsonSchemaObject, type ToolContext } from "../../../modules/agent-door/index.ts";
import { allowsOperatorRequest, OPERATOR_ROLES } from "../features/operators/permissions.ts";

export const emptyInput: JsonSchemaObject = { type: "object", additionalProperties: false };

export function parseInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ToolRefusal("invalid_arguments");
  return parsed.data;
}

export function requireOperatorAction(ctx: ToolContext, method: string, path: string) {
  const role = OPERATOR_ROLES.find(value => value === ctx.person.role);
  if (!ctx.person.active || !role || !allowsOperatorRequest(role, method, `/api/app/${path}`)) {
    throw new ToolRefusal("native_permission_required");
  }
}

export function customerVisibleClasses(recipients: number, publicPage = true): ClassAndFacts[] {
  return [
    { class: "external", facts: { measure: recipients + 1, counterparty: publicPage ? "public" : "known" } },
    { class: "live", facts: { measure: 1, service: "lamp-status-page" } },
  ];
}

export const standard: ClassAndFacts = { class: "standard", facts: { measure: 1 } };
