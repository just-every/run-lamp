/** One D1 fragment, bound in order. */
export interface SwitchSql { sql: string; params?: unknown[] }
interface Statement { bind(...values: unknown[]): Statement; first(): Promise<unknown> }
interface Database { prepare(sql: string): Statement }
interface BatchDatabase { prepare(sql: string): Statement; batch(statements: never[]): Promise<unknown> }
export interface SwitchOptions {
  /** RER_IMPORT_DOOR as deployed. */
  setting?: string;
}
export type ImportState = 'open' | 'off' | 'paused' | 'ended' | 'deployment';
export interface ImportRefusal { code: 'imports_closed'; message: string; next: string }
type Rule = Required<SwitchSql>;

export function importSwitch(options?: SwitchOptions & {
  /** The app's own rule while it has no Business link. Without it, closed. */
  unpaired?: SwitchSql;
}): { open: Rule; undo: Rule; own: Rule; ownUndo: Rule };
/** `signed` asks for the linked Business rather than the app's own agents. */
export function importState(db: Database, options?: SwitchOptions & { signed?: boolean }): Promise<ImportState | null>;
export function pinImportKey(key: string, setting?: string): Rule;
export function importChoice(on: boolean, key: string): SwitchSql[];
export function turnImports(db: BatchDatabase, on: boolean, key: string): Promise<void>;
export function importRefusal(state: Exclude<ImportState, 'open'>, where: { app?: string; origin: string }): ImportRefusal;
export function importsClosed(db: Database, options: SwitchOptions & { signed?: boolean; app?: string; origin: string }): Promise<ImportRefusal | null>;
