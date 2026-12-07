# what-is-that

A Claude Code mod (plugin) that marks unfamiliar technical terms, jargon, and abbreviations in replies as `term?` with plain-language explanations. It marks up to 3–5 key terms per reply and leaves code blocks and inline code untouched.

![what-is-that hover example](assets/example.png)

## How It Works

- **Desktop / VS Code (wide view):** Hovering over `term?` reveals a 1-line slim bar (`↳ term — meaning`) below the paragraph.
- **Terminal / Narrow screens:** When hover is unavailable, meanings are listed under the paragraph (`? term: meaning`).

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
