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

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Esc` / `Ctrl + Enter` | Finish editing and save changes. |
| `←` / `→` | Switch to the previous / next version. Click a timeline point or navigation arrow to focus on the timeline. |
| `Ctrl + Z`  (while editing a version) | Undo current text changes in the current version only. Does not switch versions. |
| `Ctrl + Z`  (cursor on the note) | Undo all changes you made both in the note and in the versions block, including text edits and structural changes such as renaming, duplicating, deleting, or reordering versions.
 |

## Mouse & Timeline Controls

- **Single-click** a timeline point to switch to that version.
- **Double-click** a timeline point to rename it. Press `Enter` to confirm or `Esc` to cancel.
- **Drag & drop** a timeline point to reorder versions.
- **Duplicate button** creates a copy of the current version.
- **Delete button** removes the current version. The last remaining version cannot be deleted.

## Extra info

- Text is saved when you leave the Block/Note/Obsidian or use plugins buttons and timeline.
- If you disable the plugin, all text will stay in the note as a code block.
- If plugin for some reason fails to save, it will try to copy to clipboard
- Text above the first `===` line is kept in the note but not shown.
- Desktop only: not tested on mobile. And no support for it
- In Reading view and in embedded notes (![[...]]) you can't edit the text, but the buttons and timeline still work. Dont do that unless you really need it.
- The editor relies on an internal Obsidian API, so an Obsidian update may break it. The plugin then tries to fall back to a plain text field.

## Credits

The editor technique is adapted from [TaskNotes](https://github.com/callumalpass/tasknotes)  by Callum Alpass.
TaskNotes is licensed under the MIT License.
Copyright (c) 2025 Callum Alpass.

## License

MIT
