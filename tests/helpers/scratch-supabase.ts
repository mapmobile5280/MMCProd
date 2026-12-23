/**
 * A tiny in-memory stand-in for the Supabase service-role client.
 *
 * Route tests need a database to write to, but a real Supabase project (or a
 * PostgREST server) is not available inside the test run. This implements just
 * the slice of the PostgREST builder the job routes use — `select`, `eq`, `is`,
 * `in`, `order`, `update`, `insert`, `single`, `maybeSingle` — with the same
 * result shape, so the route code under test is the production code.
 *
 * Differences from PostgREST are deliberate and small: rows live in memory,
 * ids are generated for inserts, and `single()` returns the same PGRST116 error
 * when it does not match exactly one row.
 */

import { defaultRolePermissionRows } from "../../src/lib/rbac";

export type Row = Record<string, any>;

/** A plain UNIQUE column, the way the real table declares it. */
export type UniqueRule = { table: string; column: string };

export class ScratchSupabase {
  private tables = new Map<string, Row[]>();

  constructor(private readonly options: { unique?: UniqueRule[] } = {}) {}

  uniqueRule(table: string, column: string, value: unknown) {
    if (value === null || value === undefined) return null;
    const rule = (this.options.unique || []).find(
      (entry) => entry.table === table && entry.column === column
    );
    if (!rule) return null;
    const taken = this.tableRows(table).some((row) => row[column] === value);
    return taken ? rule : null;
  }

  /** The `auth.getUser()` calls that hub/bearer auth may make. */
  auth: {
    getUser: (
      _token: string
    ) => Promise<{ data: { user: any }; error: any }>;
  } = {
    getUser: async () => ({ data: { user: null }, error: new Error("no session") }),
  };

  reset() {
    this.tables.clear();
  }

  seed(table: string, rows: Row[]) {
    this.tableRows(table).push(...rows.map((row) => ({ ...row })));
    return this;
  }

  tableRows(table: string): Row[] {
    let rows = this.tables.get(table);
    if (!rows) {
      rows = table === "role_permissions" ? defaultRolePermissionRows() : [];
      this.tables.set(table, rows);
    }
    return rows;
  }

  rows(table: string): Row[] {
    return this.tableRows(table);
  }

  row(table: string, id: string): Row | undefined {
    return this.tableRows(table).find((row) => row.id === id);
  }

  from(table: string) {
    return new ScratchQuery(this, table);
  }

  /** SQL functions used by routes have no effect in the scratch client. */
  async rpc(_name: string, _args?: Row) {
    return { data: null, error: null };
  }
}

class ScratchQuery {
  private filters: ((row: Row) => boolean)[] = [];
  private mode: "select" | "update" | "insert" | "upsert" | "delete" = "select";
  private patch: Row | null = null;
  private inserted: Row[] | null = null;
  private conflictColumns: string[] = [];
  private sort: { column: string; ascending: boolean } | null = null;
  private maxRows: number | null = null;

  constructor(private readonly db: ScratchSupabase, private readonly table: string) {}

  select(_columns?: string) {
    return this;
  }

  update(patch: Row) {
    this.mode = "update";
    this.patch = patch;
    return this;
  }

  insert(values: Row | Row[]) {
    this.mode = "insert";
    this.inserted = Array.isArray(values) ? values : [values];
    return this;
  }

  /** PostgREST upsert on one or more conflict columns (defaults to id). */
  upsert(values: Row | Row[], options: { onConflict?: string } = {}) {
    this.mode = "upsert";
    this.inserted = Array.isArray(values) ? values : [values];
    this.conflictColumns = String(options.onConflict || "id")
      .split(",")
      .map((column) => column.trim())
      .filter(Boolean);
    return this;
  }

  delete() {
    this.mode = "delete";
    return this;
  }

  /** Read a column, including PostgREST `->>` JSON paths as text. */
  private read(row: Row, column: string): unknown {
    if (!column.includes("->>")) return row[column];
    let current: unknown = row;
    for (const part of column.split("->>")) {
      if (current == null || typeof current !== "object") return undefined;
      current = (current as Row)[part.trim()];
    }
    if (current == null) return undefined;
    return typeof current === "string" ? current : String(current);
  }

  eq(column: string, value: unknown) {
    this.filters.push((row) => this.read(row, column) === value);
    return this;
  }

  is(column: string, value: unknown) {
    this.filters.push((row) => (this.read(row, column) ?? null) === (value ?? null));
    return this;
  }

  neq(column: string, value: unknown) {
    this.filters.push((row) => this.read(row, column) !== value);
    return this;
  }

  /** `.not(column, 'is', null)` and `.not(column, 'eq', value)`. */
  not(column: string, operator: string, value: unknown) {
    if (operator === "is" && value === null) {
      this.filters.push((row) => this.read(row, column) != null);
    } else if (operator === "eq") {
      this.filters.push((row) => this.read(row, column) !== value);
    } else {
      this.filters.push((row) => this.read(row, column) != null);
    }
    return this;
  }

  /** JSON/array containment, like PostgREST `.contains(column, value)`. */
  contains(column: string, value: unknown) {
    this.filters.push((row) => {
      const field = this.read(row, column);
      if (field == null || value == null) return false;
      if (Array.isArray(field) && Array.isArray(value)) {
        return value.every((entry) =>
          field.some((item) => JSON.stringify(item) === JSON.stringify(entry))
        );
      }
      if (typeof field === "object" && typeof value === "object") {
        return Object.entries(value as Row).every(
          ([key, expected]) => (field as Row)[key] === expected
        );
      }
      return field === value;
    });
    return this;
  }

  gte(column: string, value: unknown) {
    const bound = value as string | number;
    this.filters.push((row) => {
      const field = this.read(row, column);
      return field != null && field >= bound;
    });
    return this;
  }

  lte(column: string, value: unknown) {
    const bound = value as string | number;
    this.filters.push((row) => {
      const field = this.read(row, column);
      return field != null && field <= bound;
    });
    return this;
  }

  lt(column: string, value: unknown) {
    const bound = value as string | number;
    this.filters.push((row) => {
      const field = this.read(row, column);
      return field != null && field < bound;
    });
    return this;
  }

  in(column: string, values: unknown[]) {
    this.filters.push((row) => values.includes(this.read(row, column)));
    return this;
  }

  limit(count: number) {
    this.maxRows = count;
    return this;
  }

  order(column: string, options: { ascending?: boolean } = {}) {
    this.sort = { column, ascending: options.ascending ?? true };
    return this;
  }

  /** PostgREST `.single()`: exactly one row, or an error. */
  single() {
    return this.run("one");
  }

  /** PostgREST `.maybeSingle()`: one row or `null`. */
  maybeSingle() {
    return this.run("maybe");
  }

  /** Makes `await supabase.from(...).update(...).eq(...)` work. */
  then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
    return this.run("list").then(resolve, reject);
  }

  private async run(cardinality: "one" | "maybe" | "list") {
    const rows = this.db.tableRows(this.table);

    if (this.mode === "insert") {
      const written: Row[] = [];
      for (const values of this.inserted ?? []) {
        // Postgres refuses the whole insert on a duplicate key, with 23505.
        for (const column of Object.keys(values)) {
          const rule = this.db.uniqueRule(this.table, column, values[column]);
          if (rule) {
            return {
              data: null,
              error: {
                message: `duplicate key value violates unique constraint "${this.table}_${rule.column}_key"`,
                code: "23505",
              },
            };
          }
        }
        const row = { id: crypto.randomUUID(), ...values };
        rows.push(row);
        written.push(row);
      }
      return this.result(written, cardinality);
    }

    if (this.mode === "upsert") {
      const written: Row[] = [];
      for (const values of this.inserted ?? []) {
        const existing = rows.find((row) =>
          this.conflictColumns.every((column) => row[column] === values[column])
        );
        if (existing) {
          Object.assign(existing, values);
          written.push(existing);
        } else {
          const row = { id: crypto.randomUUID(), ...values };
          rows.push(row);
          written.push(row);
        }
      }
      return this.result(written, cardinality);
    }

    const matched = rows.filter((row) => this.filters.every((filter) => filter(row)));

    if (this.mode === "update") {
      for (const row of matched) Object.assign(row, this.patch ?? {});
    } else if (this.mode === "delete") {
      for (const row of matched) {
        const index = rows.indexOf(row);
        if (index !== -1) rows.splice(index, 1);
      }
    }

    let result = this.mode === "select" ? this.sorted(matched) : matched;
    if (this.maxRows != null) result = result.slice(0, this.maxRows);
    return this.result(result, cardinality);
  }

  private sorted(rows: Row[]) {
    if (!this.sort) return rows;
    const { column, ascending } = this.sort;
    return [...rows].sort((a, b) => {
      if (a[column] === b[column]) return 0;
      return (a[column] < b[column] ? -1 : 1) * (ascending ? 1 : -1);
    });
  }

  private result(rows: Row[], cardinality: "one" | "maybe" | "list") {
    if (cardinality === "list") return { data: rows, error: null };
    if (cardinality === "maybe" && rows.length === 0) return { data: null, error: null };
    if (rows.length !== 1) {
      return {
        data: null,
        error: {
          message: `JSON object requested, ${rows.length} rows returned`,
          code: "PGRST116",
        },
      };
    }
    return { data: rows[0], error: null };
  }
}
