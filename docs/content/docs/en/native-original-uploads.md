---
keywords: native, original, upload, multipart, sha256, Cloudflare
---

# Native original uploads

Integrations upload large original attachments with bounded Worker memory.

### Native original uploads {since=0.15.1}

On the Cloudflare native deployment, integrations can upload non-photo originals with bounded memory using `/api/uploads`. Add `nativeSha256` (the original SHA256) and `fields.pageId` on start; use the returned part size and append `?native=1` on subsequent status, part and completion requests. The uploader must have edit permission. Parts arrive in order; a repeated part must have the same bytes. Completion verifies the complete length and digest before registering the file. Sessions belong to their uploader and expire after six hours. JPEG and PNG use the regular photo upload workflow, including location sanitization. Existing upload limits, workspace quotas and token permissions apply.

### Native schema imports {since=0.15.1}

Adding empty stored properties on the native Cloudflare runtime does not reindex every existing record in the schema transaction. Later cell edits still update search and AI indexes. Changes to existing read/search rules, removed properties, computed properties and restored values retain the full refresh behavior. The native journal admission limit remains unchanged.

Native backlink refreshes also budget removed and inserted link rows per transaction. Pages remain readable after a large import without raising the journal limit.

Record previews on the native runtime refresh in batches of80 records. Both the cleared dirty markers and refreshed previews fit the unchanged journal limit, including after a large import.

Moving a page below another page in the same space preserves descendant space assignments without redundant writes. Actual space moves still update the descendants and retain permission and protection checks.
