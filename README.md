# Character Tracker

A simple plugin to track how character changes during a story. Keep several versions in one note and jump between them whenever you want!

Made with Claude (AI/LLM).

## Features

- A timeline of labeled points under the text, one per version
- Start and finish editing text with a single click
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

Each line starting with `===` begins a new version.

## Extra info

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
