# Multi Wildcard Processor for ComfyUI

A multi-slot wildcard processor using the original wildcard engine from [ComfyUI-Impact-Pack](https://github.com/ltdrdata/ComfyUI-Impact-Pack). It provides up to eight independent STRING outputs or one combined STRING, a searchable wildcard folder tree, hover previews and per-slot mode selection.

[한국어 안내](README.ko.md)

## Features

- 1–8 independently configurable wildcard slots
- Separate STRING sockets or a combined, tidied prompt
- Searchable folder tree and hover previews
- Populate, Fixed and Reproduce modes with queue/runtime feedback
- Compatible class ID: `MultiWildcardSlotProcessor`

## Installation

1. Install ComfyUI and ComfyUI-Impact-Pack in `ComfyUI/custom_nodes` (Impact Pack is required).
2. Extract this archive into `ComfyUI/custom_nodes/ComfyUI-MultiWildcardProcessor/` so `__init__.py` and `js/` are directly inside the folder.
3. Restart ComfyUI and refresh the browser. When upgrading, back up the existing folder first; no additional Python dependencies are required beyond those provided by ComfyUI and Impact Pack.

To install from GitHub, clone the published repository into `ComfyUI/custom_nodes/ComfyUI-MultiWildcardProcessor/` (or use Manager’s Git URL installation where available). Install Impact Pack separately first. Do not install a second copy if upgrading an existing installation.

## Usage

Find **Multi Wildcard Processor** in the node menu. Set `slot_count` (1–8). Enter wildcard syntax in `text_i` or connect a STRING node to that input. Choose the top `output_mode` widget: `separate` (default) exposes each active `processed_text N`; `combined` exposes only `processed_text` at output index 0, containing all active processed strings in slot order. The combined formatter matches [String Function 🐍](https://github.com/pythongosssss/ComfyUI-Custom-Scripts/blob/main/py/string_function.py) with `action=append` and `tidy_tags=yes` (no additional dependency). It skips empty strings, joins with comma-space, normalizes runs of whitespace, removes spaces before commas, collapses consecutive commas and trims the outer whitespace. It does not remove duplicate tags. Changing to combined deliberately removes outputs 2–8 and their links; output 1 retains its connection. Switching back restores sockets, not deleted links. The server returns eight STRING values for ComfyUI compatibility; unused outputs are empty. Connect the desired output(s) to your downstream prompt workflow. Reducing the slot count deliberately removes inactive output sockets and their links. Increasing the count does not restore those connections.

| Mode | Behavior |
| --- | --- |
| Populate | Resolve `text_i` at queue time when possible. A runtime STRING source is resolved during execution. Display the first-pass result in `populated_i`. |
| Fixed | Ignore `text_i` and use `populated_i`; wildcard syntax in this field is still processed with seed 0. |
| Reproduce | Use `populated_i` once like Fixed, then switch the widget back to Populate. |

`mode_update` updates all active modes. A STRING linked to `populated_i` takes precedence over runtime population, consistent with the previous implementation. Each Populate slot uses an internal random seed; there is intentionally no exposed seed control. The existing two-pass processing, output ordering, node class name and workflow metadata format are retained.

## Maintenance improvements

- ComfyUI's native input validation is enabled for execution inputs; picker widgets remain compatibility exceptions. Linked runtime values are also checked for valid slot count, mode and STRING type.
- Queue-time failures are isolated by slot and logged; execution retries unresolved Populate slots. Persistent failures produce a node/slot-specific error rather than silently outputting an old or empty prompt.
- Compatibility fallbacks handle Impact Pack installations lacking newer list/preview/on-demand helpers. An incompatible or missing engine is reported; these fallbacks are not a guarantee of compatibility with every historical version.
- Queue feedback is sent only to the requesting client. Runtime feedback is returned as standard ComfyUI execution UI data; no client ID is added to saved workflow metadata.
- Wildcard lists are fetched when the picker opens, with a 1.5-second refresh interval and in-flight request deduplication. Hover previews use a 30-second TTL and a 256-entry LRU cache; outdated in-flight hover requests are cancelled/ignored. Preview freshness also depends on Impact Pack's own wildcard cache/reload behavior.
- Preview rejects absolute or parent-directory paths; previews convert only the requested number of entries to strings. Failed list/preview APIs return HTTP 503 and log diagnostic information.
- Existing slot metadata indices and named widget fields are unchanged; the new output mode is displayed first but appended to the positional workflow widget array. Old workflows default to separate mode. The API prompt includes `output_mode`; metadata readers that reconstruct a combined prompt must account for this mode and all active slots. Queue-time and runtime population use the existing metadata updater.

## Troubleshooting

- If the node cannot resolve wildcards, check that Impact Pack is installed and loads successfully. Update Impact Pack if its APIs are incompatible.
- After modifying wildcard files, use Impact Pack's reload mechanism if needed; browser preview entries expire after 30 seconds.
- For errors, look for `[MultiWildcardSlot]` and the node/slot identifier in the ComfyUI console.
- If a browser still uses old JavaScript after an upgrade, perform a hard refresh (`Ctrl+F5`).

## Verification scope

The maintenance changes were checked with Python/JavaScript syntax checks and isolated mock tests. Actual ComfyUI frontend execution, real Impact Pack wildcard parsing, subgraph UI behavior and third-party Metadata Loader interoperability require testing in the target installation.

## Examples

Open `examples/combined.json` or `examples/separate.json` in ComfyUI. Both use neutral sample prompts and the built-in PreviewAny node; no checkpoint or external wildcard files are needed for these examples. For named wildcard syntax, install your own wildcard data in Impact Pack. The examples have been checked structurally but not loaded in a live ComfyUI frontend.

## Credits and license

Uses the wildcard engine from [ComfyUI-Impact-Pack](https://github.com/ltdrdata/ComfyUI-Impact-Pack). Combined formatting is adapted from [ComfyUI-Custom-Scripts](https://github.com/pythongosssss/ComfyUI-Custom-Scripts). See `THIRD_PARTY_NOTICES.md` and `LICENSE`.
