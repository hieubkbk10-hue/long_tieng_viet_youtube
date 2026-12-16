/**
 * Pure JSON utilities:
 * - formatJsonPath: builds exact JSONPath (`$.data.users[0].email`)
 * - safeParseJson: parses JSON cleanly with friendly Vietnamese errors
 * - countJsonStats: counts total nodes & bytes
 * - jsonToTypeScript: recursive TS interface generator (nested, arrays, optional, nullable)
 * - jsonToZod: recursive Zod schema generator (z.object, z.array, .optional(), .nullable())
 * - computeJsonDiff: deep structural JSON diff with exact JSONPaths and counts
 */

const VALID_IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * Formats an array of path segments into standard JSONPath notation.
 * Example: ['data', 'users', 0, 'email'] -> '$.data.users[0].email'
 * Example: ['meta', 'x-rate-limit'] -> '$.meta["x-rate-limit"]'
 * @param {Array<string | number>} segments
 */
export function formatJsonPath(segments = []) {
  let out = '$';
  for (const seg of segments) {
    if (typeof seg === 'number') {
      out += `[${seg}]`;
    } else if (VALID_IDENT_RE.test(seg)) {
      out += `.${seg}`;
    } else {
      out += `[${JSON.stringify(String(seg))}]`;
    }
  }
  return out;
}

/**
 * Safely parses JSON text.
 * @param {string} text
 */
export function safeParseJson(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return { ok: false, error: 'Nội dung JSON đang trống.' };
  }
  try {
    const value = JSON.parse(text);
    return { ok: true, value };
  } catch (err) {
    return { ok: false, error: `Lỗi cú pháp JSON: ${err.message}` };
  }
}

/**
 * Counts nodes and top-level/nested items for quick summary pills.
 */
export function countJsonStats(value) {
  let nodes = 0;
  function walk(v) {
    nodes++;
    if (Array.isArray(v)) {
      for (const item of v) walk(item);
    } else if (v && typeof v === 'object') {
      for (const k of Object.keys(v)) walk(v[k]);
    }
  }
  walk(value);
  return { nodes };
}

/* --------------------------------------------------------------------------
   Shared Structural Schema Inference IR (used by both TypeScript & Zod)
   -------------------------------------------------------------------------- */

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function inferSchema(value) {
  if (value === null) return { kind: 'null' };
  const t = typeof value;
  if (t === 'string') return { kind: 'string' };
  if (t === 'number') return { kind: 'number' };
  if (t === 'boolean') return { kind: 'boolean' };

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return { kind: 'array', element: { kind: 'unknown' } };
    }
    let merged = inferSchema(value[0]);
    for (let i = 1; i < value.length; i++) {
      merged = mergeSchemas(merged, inferSchema(value[i]));
    }
    return { kind: 'array', element: merged };
  }

  if (isPlainObject(value)) {
    const fields = new Map();
    for (const [k, v] of Object.entries(value)) {
      fields.set(k, { schema: inferSchema(v), optional: false });
    }
    return { kind: 'object', fields };
  }

  return { kind: 'unknown' };
}

function flattenUnionMembers(schema) {
  if (schema.kind === 'union') return schema.members;
  return [schema];
}

function mergeSchemas(a, b) {
  if (a.kind === 'unknown') return b;
  if (b.kind === 'unknown') return a;

  if (a.kind === b.kind) {
    if (a.kind === 'string' || a.kind === 'number' || a.kind === 'boolean' || a.kind === 'null') {
      return a;
    }
    if (a.kind === 'array') {
      return { kind: 'array', element: mergeSchemas(a.element, b.element) };
    }
    if (a.kind === 'object') {
      const fields = new Map();
      const allKeys = new Set([...a.fields.keys(), ...b.fields.keys()]);
      for (const key of allKeys) {
        const fa = a.fields.get(key);
        const fb = b.fields.get(key);
        if (fa && fb) {
          fields.set(key, {
            schema: mergeSchemas(fa.schema, fb.schema),
            optional: fa.optional || fb.optional
          });
        } else if (fa) {
          fields.set(key, { schema: fa.schema, optional: true });
        } else if (fb) {
          fields.set(key, { schema: fb.schema, optional: true });
        }
      }
      return { kind: 'object', fields };
    }
  }

  // Merge union members cleanly, collapsing object+object and array+array inside unions
  const rawMembers = [...flattenUnionMembers(a), ...flattenUnionMembers(b)];
  const collapsed = [];

  for (const m of rawMembers) {
    if (m.kind === 'unknown') continue;
    const sameIdx = collapsed.findIndex((existing) => existing.kind === m.kind);
    if (sameIdx >= 0) {
      if (m.kind === 'object' || m.kind === 'array') {
        collapsed[sameIdx] = mergeSchemas(collapsed[sameIdx], m);
      }
      // primitives & null deduplicated automatically
    } else {
      collapsed.push(m);
    }
  }

  if (collapsed.length === 0) return { kind: 'unknown' };
  if (collapsed.length === 1) return collapsed[0];
  return { kind: 'union', members: collapsed };
}

function toPascalCase(str) {
  const cleaned = String(str || 'Item')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim();
  if (!cleaned) return 'Item';
  const pascal = cleaned
    .split(/\s+/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
  return /^[0-9]/.test(pascal) ? `T${pascal}` : pascal;
}

function singularizeHint(name) {
  if (!name) return 'Item';
  if (name.endsWith('ies') && name.length > 3) return `${name.slice(0, -3)}y`;
  if (name.endsWith('ses') && name.length > 3) return name.slice(0, -2);
  if (name.endsWith('s') && !name.endsWith('ss') && name.length > 2) return name.slice(0, -1);
  return `${name}Item`;
}

function formatObjectKey(key) {
  return VALID_IDENT_RE.test(key) ? key : JSON.stringify(key);
}

/* --------------------------------------------------------------------------
   1. JSON -> TypeScript Interface Generator
   -------------------------------------------------------------------------- */

/**
 * Converts a parsed JSON value to clean TypeScript interfaces / types.
 * @param {any} value
 * @param {string} [rootName='Root']
 */
export function jsonToTypeScript(value, rootName = 'Root') {
  const safeRoot = toPascalCase(rootName || 'Root');
  const rootSchema = inferSchema(value);

  const usedNames = new Set();
  const declarations = [];

  function reserveName(baseName) {
    let candidate = toPascalCase(baseName);
    if (!usedNames.has(candidate)) {
      usedNames.add(candidate);
      return candidate;
    }
    let idx = 2;
    while (usedNames.has(`${candidate}${idx}`)) idx++;
    const finalName = `${candidate}${idx}`;
    usedNames.add(finalName);
    return finalName;
  }

  function emitInterface(schema, suggestedName) {
    const name = reserveName(suggestedName);
    const lines = [];
    for (const [key, info] of schema.fields.entries()) {
      const propType = renderTsType(info.schema, key);
      const optMark = info.optional ? '?' : '';
      lines.push(`  ${formatObjectKey(key)}${optMark}: ${propType};`);
    }
    const body = lines.length > 0 ? `{\n${lines.join('\n')}\n}` : `{}`;
    declarations.push(`export interface ${name} ${body}`);
    return name;
  }

  function renderTsType(schema, nameHint) {
    switch (schema.kind) {
      case 'string':
      case 'number':
      case 'boolean':
      case 'null':
      case 'unknown':
        return schema.kind;

      case 'object': {
        if (schema.fields.size === 0) return 'Record<string, unknown>';
        return emitInterface(schema, nameHint || 'Item');
      }

      case 'array': {
        const elemHint = singularizeHint(nameHint || 'Item');
        const inner = renderTsType(schema.element, elemHint);
        const needsParens = inner.includes(' | ');
        return needsParens ? `(${inner})[]` : `${inner}[]`;
      }

      case 'union': {
        // Put null at the end for idiomatic TS (`string | null`)
        const nonNull = schema.members.filter((m) => m.kind !== 'null');
        const hasNull = schema.members.some((m) => m.kind === 'null');
        const rendered = nonNull.map((m) => renderTsType(m, nameHint));
        if (hasNull) rendered.push('null');
        return rendered.join(' | ');
      }

      default:
        return 'unknown';
    }
  }

  if (rootSchema.kind === 'object') {
    emitInterface(rootSchema, safeRoot);
    return declarations.reverse().join('\n\n');
  }

  const rootAliasName = reserveName(safeRoot);
  const tsType = renderTsType(rootSchema, `${safeRoot}Item`);
  const blocks = [...declarations.reverse(), `export type ${rootAliasName} = ${tsType};`];
  return blocks.join('\n\n');
}

/* --------------------------------------------------------------------------
   2. JSON -> Zod Schema Generator
   -------------------------------------------------------------------------- */

/**
 * Converts a parsed JSON value into a clean Zod schema definition.
 * @param {any} value
 * @param {string} [rootName='Root']
 */
export function jsonToZod(value, rootName = 'Root') {
  const baseName = toPascalCase(rootName || 'Root').replace(/Schema$/, '') || 'Root';
  const schemaConst = `${baseName}Schema`;
  const rootSchema = inferSchema(value);

  function renderZod(schema, indent = 0) {
    const pad = '  '.repeat(indent);
    const childPad = '  '.repeat(indent + 1);

    switch (schema.kind) {
      case 'string':
        return 'z.string()';
      case 'number':
        return 'z.number()';
      case 'boolean':
        return 'z.boolean()';
      case 'null':
        return 'z.null()';
      case 'unknown':
        return 'z.unknown()';

      case 'array': {
        const elemExpr = renderZod(schema.element, indent);
        return `z.array(${elemExpr})`;
      }

      case 'object': {
        if (schema.fields.size === 0) {
          return 'z.record(z.string(), z.unknown())';
        }
        const entries = [];
        for (const [key, info] of schema.fields.entries()) {
          let expr = renderZod(info.schema, indent + 1);
          if (info.optional) {
            expr += '.optional()';
          }
          entries.push(`${childPad}${formatObjectKey(key)}: ${expr},`);
        }
        return `z.object({\n${entries.join('\n')}\n${pad}})`;
      }

      case 'union': {
        const nonNull = schema.members.filter((m) => m.kind !== 'null');
        const hasNull = schema.members.some((m) => m.kind === 'null');

        if (nonNull.length === 1 && hasNull) {
          return `${renderZod(nonNull[0], indent)}.nullable()`;
        }
        const rendered = nonNull.map((m) => renderZod(m, indent));
        const unionExpr =
          rendered.length === 1 ? rendered[0] : `z.union([${rendered.join(', ')}])`;
        return hasNull ? `${unionExpr}.nullable()` : unionExpr;
      }

      default:
        return 'z.unknown()';
    }
  }

  const body = renderZod(rootSchema, 0);
  return [
    'import { z } from "zod";',
    '',
    `export const ${schemaConst} = ${body};`,
    '',
    `export type ${baseName} = z.infer<typeof ${schemaConst}>;`
  ].join('\n');
}

/* --------------------------------------------------------------------------
   3. Deep JSON Diff Engine
   -------------------------------------------------------------------------- */

/**
 * Deeply diffs JSON payload A (old) vs JSON payload B (new).
 * Returns exact JSONPaths, categorized entries (`added`, `removed`, `changed`), and summary counts.
 * @param {any} a
 * @param {any} b
 */
export function computeJsonDiff(a, b) {
  const entries = [];

  function walk(left, right, segments) {
    if (Object.is(left, right)) return;

    const leftIsArr = Array.isArray(left);
    const rightIsArr = Array.isArray(right);
    const leftIsObj = isPlainObject(left);
    const rightIsObj = isPlainObject(right);

    if (leftIsObj && rightIsObj) {
      const keys = Array.from(new Set([...Object.keys(left), ...Object.keys(right)])).sort();
      for (const k of keys) {
        const nextSegs = [...segments, k];
        const inLeft = Object.prototype.hasOwnProperty.call(left, k);
        const inRight = Object.prototype.hasOwnProperty.call(right, k);
        if (!inLeft && inRight) {
          entries.push({
            type: 'added',
            path: formatJsonPath(nextSegs),
            segments: nextSegs,
            newValue: right[k]
          });
        } else if (inLeft && !inRight) {
          entries.push({
            type: 'removed',
            path: formatJsonPath(nextSegs),
            segments: nextSegs,
            oldValue: left[k]
          });
        } else {
          walk(left[k], right[k], nextSegs);
        }
      }
      return;
    }

    if (leftIsArr && rightIsArr) {
      const maxLen = Math.max(left.length, right.length);
      for (let i = 0; i < maxLen; i++) {
        const nextSegs = [...segments, i];
        if (i >= left.length) {
          entries.push({
            type: 'added',
            path: formatJsonPath(nextSegs),
            segments: nextSegs,
            newValue: right[i]
          });
        } else if (i >= right.length) {
          entries.push({
            type: 'removed',
            path: formatJsonPath(nextSegs),
            segments: nextSegs,
            oldValue: left[i]
          });
        } else {
          walk(left[i], right[i], nextSegs);
        }
      }
      return;
    }

    entries.push({
      type: 'changed',
      path: formatJsonPath(segments),
      segments,
      oldValue: left,
      newValue: right
    });
  }

  walk(a, b, []);

  let added = 0;
  let removed = 0;
  let changed = 0;
  for (const e of entries) {
    if (e.type === 'added') added++;
    else if (e.type === 'removed') removed++;
    else changed++;
  }

  return {
    summary: { added, removed, changed, total: entries.length },
    entries
  };
}
