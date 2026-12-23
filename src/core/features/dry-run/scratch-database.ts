type Value = ArrayBuffer | string | number | null;

/** Lamp's repositories speak D1. This gives them the same calls over one
 * Durable Object's own SQLite, so a dry run holds no live binding. */
export function scratchDatabase(storage: DurableObjectStorage): D1Database {
  const { sql } = storage;
  class Statement {
    constructor(readonly query: string, readonly values: Value[] = []) {}
    bind(...values: unknown[]) {
      return new Statement(this.query, values.map(value => {
        if (value === undefined) throw new Error("A dry run cannot bind an undefined value.");
        return typeof value === "boolean" ? Number(value) : value as Value;
      }));
    }
    read() {
      const cursor = sql.exec(this.query, ...this.values);
      const columns = cursor.columnNames, rows = [...cursor.raw()];
      const changes = cursor.rowsWritten ? Number(sql.exec("SELECT changes() AS changes").one().changes) : 0;
      return { columns, rows, changes };
    }
    result() {
      const { columns, rows, changes } = this.read();
      return {
        success: true, results: rows.map(row => Object.fromEntries(columns.map((column, index) => [column, row[index]]))),
        meta: { changes, changed_db: changes > 0, duration: 0, last_row_id: 0, rows_read: 0, rows_written: 0, size_after: 0 },
      };
    }
    async all() { return this.result(); }
    async run() { return this.result(); }
    async first(column?: string) {
      const row = this.result().results[0];
      return !row ? null : column === undefined ? row : row[column];
    }
    async raw(options?: { columnNames?: boolean }) {
      const { columns, rows } = this.read();
      return options?.columnNames ? [columns, ...rows] : rows;
    }
  }
  return {
    prepare: (query: string) => new Statement(query),
    batch: async (statements: Statement[]) => storage.transactionSync(() => statements.map(statement => statement.result())),
  } as unknown as D1Database;
}
