import type {
  KyselyPlugin,
  PluginTransformQueryArgs,
  PluginTransformResultArgs,
  QueryResult,
  RootOperationNode,
  UnknownRow,
} from 'kysely';

const WholeMsKeys = new Set([
  'duration',
  'startTime',
  'endTime',
  'start_time',
  'end_time',
]);

function floorWholeMsValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const mapped = value.map((item) => {
      const next = floorWholeMsValue(item);
      if (next !== item) {
        changed = true;
      }
      return next;
    });
    return changed ? mapped : value;
  }

  if (value !== null && typeof value === 'object') {
    if (value instanceof Date || ArrayBuffer.isView(value)) {
      return value;
    }
    return floorWholeMsRow(value as Record<string, unknown>);
  }

  return value;
}

export function floorWholeMsRow<T extends Record<string, unknown>>(row: T): T {
  let out: Record<string, unknown> | undefined;

  for (const [key, val] of Object.entries(row)) {
    let next: unknown = val;
    if (
      WholeMsKeys.has(key) &&
      typeof val === 'number' &&
      Number.isFinite(val) &&
      !Number.isInteger(val)
    ) {
      next = Math.floor(val);
    } else if (val !== null && typeof val === 'object') {
      next = floorWholeMsValue(val);
    }

    if (next !== val) {
      out ??= { ...row };
      out[key] = next;
    }
  }

  return (out ?? row) as T;
}

// Companion to the Drizzle `wholeMs` customType for Kysely queries. Runs after
// ParseJSONResultsPlugin and CamelCasePlugin so top-level columns and nested
// jsonArrayFrom/jsonObjectFrom payloads are both floored to integer ms.
export class FloorWholeMsPlugin implements KyselyPlugin {
  transformQuery(args: PluginTransformQueryArgs): RootOperationNode {
    return args.node;
  }

  transformResult(
    args: PluginTransformResultArgs,
  ): Promise<QueryResult<UnknownRow>> {
    if (args.result.rows.length === 0) {
      return Promise.resolve(args.result);
    }

    let changed = false;
    const rows = args.result.rows.map((row) => {
      const next = floorWholeMsRow(row);
      if (next !== row) {
        changed = true;
      }
      return next;
    });

    if (!changed) {
      return Promise.resolve(args.result);
    }

    return Promise.resolve({
      ...args.result,
      rows,
    });
  }
}
