# Character Tracker

A simple plugin to track how character changes during a story. Keep several versions in one note and jump between them whenever you want!

Made with Claude (AI/LLM).

## Features

- Edit text right inside the block with Obsidian's own editor, commands and hotkeys
- A timeline of labeled points under the text, one per version
- Duplicate or delete a version
- Double-click a point to rename it, drag points to reorder them
- Everything is stored as plain text in the same note

## UI Examples

![ ](https://raw.githubusercontent.com/MeImNot-0314/character-tracker/HEAD/gifs/First.gif)

![ ](https://raw.githubusercontent.com/MeImNot-0314/character-tracker/HEAD/gifs/Second.gif)

![ ](https://raw.githubusercontent.com/MeImNot-0314/character-tracker/HEAD/gifs/Third.gif)

## Usage

Run the command **Insert versions block**, or type it yourself:

````markdown

```versions
=== Stage 1
First version

=== Stage 2
Second version
```

````

A line like `=== Stage 1` (`===`, a space, a name) begins a new version. You can't use such a line inside a version's text.

## Extra info

- Text is not saved while you type. It is saved when you leave the Block/Note/Obsidian or use its buttons and timeline.
- In Reading view and in embedded notes (![[...]]) you can't edit the text, but the buttons and timeline still work. Dont do that unless you really need it.
- Text can be edited only in Live Preview. In Reading view and embeds you can still switch and manage versions.
- If you disable the plugin, all text will stay in the note as a code block.
- If plugin for some reason fails to save, it will try to copy to clipboard
- Text above the first `===` line is kept in the note but not shown.
- Desktop only: not tested on mobile. And no support for it
- The editor relies on an internal Obsidian API, so an Obsidian update may break it. The plugin then tries to fall back to a plain text field.

## Credits

The editor technique is adapted from [TaskNotes](https://github.com/callumalpass/tasknotes)  by Callum Alpass.
TaskNotes is licensed under the MIT License.
Copyright (c) 2025 Callum Alpass.
## License

MIT
