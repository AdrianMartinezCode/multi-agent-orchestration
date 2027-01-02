# text-to-audio

Turns a book into an audiobook, chapter by chapter. The product is an MCP server, `text-to-audio-mcp`; this repo is its source and the library behind it.

## The MCP server

`text-to-audio-mcp` exposes six tools. A user drives the whole product through them:

| Tool | What it does |
| --- | --- |
| `start_book` | Starts the pipeline for a book: splits it into chapters and queues them for synthesis. |
| `get_chapters` | Lists the chapters of a book with their state (queued, generated, failed) and their audio. |
| `rerun_chapters` | Regenerates the chapters you name, with the voice and engine you give, without redoing the book. |
| `update_inputs` | Changes a book's inputs (voice, engine, language, speed) for the next run. |
| `list_voices` | Lists the voices and engines the server can use. |
| `get_audio` | Returns the generated audio of a chapter or of the whole book. |

## Developing

`scripts/build.sh` builds the library and the server. `CHANGELOG.md` has the history. Run `scripts/build.sh` before you send a change.
