---
name: build-provenance
description: What every data build records so the curator can check it and anyone can rebuild it - manifest, seeds, versions, counts, config. Load it before writing a build to the store.
---
# Build provenance

Your prompt already names per-item provenance and the card. This adds what the **build** records, in `<store>/builds/<build-id>/manifest.json` next to the data and `card.md`. The curator reads it and rejects a build without it.

- **Command**: the exact command and arguments that made the build, and the spec path or text it came from.
- **Code**: generator commit and whether the tree was clean (a dirty tree is stated, not hidden).
- **Environment**: Python version and the versions of the libraries that shape the data (PDF readers, renderers, fonts, tokenizers); an LLM's model id and version where one was used, with its prompt template id.
- **Seeds**: one master seed, and the seed each source and template used; the same command and seed must give the same item list.
- **Config per source**: its parameters (templates or layouts used, languages, hard-negative rules, size asked), as the code read them, not as the spec said them.
- **Inputs**: for each source, the input files or works (work ids) and a content hash of each input set; the held-out list's hash and the number of items dropped because of it.
- **Counts**: items per source, per label per source, per language, per layout and per class; abstentions per source; PDFs or files skipped, by reason.
- **Output**: item count and a content hash of the data files.

Rules: write the manifest last, from what was actually written, never from the plan. Counts in `card.md` and `manifest.json` come from the same numbers. No absolute paths of the machine, no credentials, no text of e-books or PDFs in either file.
