---
keywords: native, original, upload, multipart, sha256, Cloudflare
---

# Native original uploads

Integrations upload large original attachments with bounded Worker memory.

### Native original uploads {since=0.15.1}

On the Cloudflare native deployment, integrations can upload non-photo originals with bounded memory using `/api/uploads`. Add `nativeSha256` (the original SHA256) and `fields.pageId` on start; use the returned part size and append `?native=1` on subsequent status, part and completion requests. The uploader must have edit permission. Parts arrive in order; a repeated part must have the same bytes. Completion verifies the complete length and digest before registering the file. Sessions belong to their uploader and expire after six hours. JPEG and PNG use the regular photo upload workflow, including location sanitization. Existing upload limits, workspace quotas and token permissions apply.
