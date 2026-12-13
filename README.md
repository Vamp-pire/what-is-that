# what-is-that

A Claude Code mod (plugin) that marks unfamiliar technical terms, jargon, and abbreviations in replies as `term?` with plain-language explanations. It marks only terms this reader likely does not know (usually 0–2 per reply, at most 3), skips everyday words and words the reader has used, and leaves code blocks and inline code untouched.

![what-is-that hover example](assets/example.png)

## How It Works

- **Desktop / VS Code (wide view):** Hovering over `term?` opens a small pale-orange chip with the meaning right above the term (below it on a reply's first line).
- **Phone / narrow screens:** Tap `term?` to open its chip; tap again to close it.
- **Terminal:** Meanings are listed in one dim line under the paragraph (`↳ term meaning · term meaning`).

### Display styles

Switch with the `/wit-style` command (run it with no number to see the current one):

| Style | What it does |
| --- | --- |
| `1` | A slim line opens under the paragraph on hover |
| `2` | A row is kept under the paragraph and the meaning covers it on hover |
| `3` (default) | A chip floats right above the term; tap to open on touch screens |
| `4` | The meaning shows in a fixed row above the prompt |

## Installation

Run the following two commands in Claude Code:

```text
/plugin marketplace add Vamp-pire/what-is-that
/plugin install what-is-that@what-is-that
```

## Disable / Uninstall

You can temporarily disable the mod from the `/plugin` menu, or remove it completely with:

```text
/plugin uninstall what-is-that@what-is-that
```
