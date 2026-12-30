import { one } from "./db";
import type { Field } from "./types";
import { workerContext } from "./workers/context";

const profile = (fields: Field[]) => JSON.stringify(fields.map((f) => [f.id, f.access?.read ?? null, f.searchable ?? true]));
const storedTypes = new Set(["text", "number", "date", "select", "multiselect", "checkbox", "url", "email", "phone", "files"]);

/** Empty stored additions cannot change existing search text. Avoid enqueuing
 * every record inside one bounded native transaction; ordinary row writes
 * will enqueue records when those new cells actually acquire values. */
export async function searchSchemaRefresh(pageId: string, before: Field[], after: Field[], restoreValues = false): Promise<boolean> {
  if (profile(before) === profile(after)) return false;
  if (!workerContext() || restoreValues) return true;
  const known = new Set(before.map((f) => f.id));
  const kept = after.filter((f) => known.has(f.id));
  if (profile(before) !== profile(kept)) return true;
  if (before.some((f, i) => f.type !== kept[i]?.type)) return true;
  const added = after.filter((f) => !known.has(f.id));
  if (!added.length || added.some((f) => !storedTypes.has(f.type) || f.ai)) return true;
  // json_each compares literal keys, including punctuation in restored IDs.
  // Even null/empty stored keys are conservative evidence of prior values.
  const found = await one<{ present: number }>(
    `SELECT 1 present FROM rows, json_each(rows.cells) cell WHERE rows.page_id=? AND cell.key IN (${added.map(() => "?").join(",")}) LIMIT 1`,
    pageId, ...added.map((f) => f.id),
  );
  return !!found;
}
