# Character Tracker

A simple plugin to track how a character changes during a story. Keep several versions of a text in one note and flip between them.

Made with Claude (AI/LLM).

## Features

- A timeline of labeled points under the text, one per version
- Click the text to edit it in Obsidian's own editor, so formatting, paragraphs and pasting work as usual
- Duplicate or delete a version
- Double-click a point to rename it, drag points to reorder them
- Everything is stored as plain text in your note

## Usage

Run the command **Insert versions block**, or type it yourself:

````markdown
```versions
=== Childhood
Shy, afraid of horses.

=== After the tournament
Speaks up for his friend.
```
````

Each line starting with `===` begins a new version. Press `Esc` or `Ctrl/Cmd+Enter` to finish editing (with Vim mode on, use `Ctrl/Cmd+Enter`).

## Limitations

- Undo works while you are editing a version. After you switch to another one, `Ctrl+Z` inside the block no longer reverts that edit.
- Blocks inside lists or quotes can't be saved.
- Text above the first `===` line is kept in the note but not shown.
- Desktop only for now: not tested on mobile.
- The editor relies on an internal Obsidian API, so an Obsidian update may break it. The plugin then tries to fall back to a plain text field.

If you disable the plugin, your text stays in the note as a code block.

## Feedback

If you have any ideas, let me know. I might add them if they're useful or interesting.

## Credits

The technique for embedding Obsidian's editor comes from [TaskNotes](https://github.com/callumalpass/tasknotes) by Callum Alpass (MIT), which builds on an example by Fevol.

## License

MIT
