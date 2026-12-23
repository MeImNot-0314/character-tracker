# Character Tracker

A simple plugin to track how character changes during a story. Keep several versions in one note and jump between them whenever you want!

Made with Claude (AI/LLM).

![First](https://raw.githubusercontent.com/MeImNot-0314/character-tracker/HEAD/gifs/First.gif)

![Second](https://raw.githubusercontent.com/MeImNot-0314/character-tracker/HEAD/gifs/Second.gif)

![Third](https://raw.githubusercontent.com/MeImNot-0314/character-tracker/HEAD/gifs/Third.gif)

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
Just a shy boy

=== ???
???

=== Ever after
MOTIVATION
```
````

Each line starting with `===` begins a new version.

## Limitations

- Blocks inside lists or quotes can't be saved.
- Text above the first `===` line is kept in the note but not shown.
- Desktop only for now: not tested on mobile.
- The editor relies on an internal Obsidian API, so an Obsidian update may break it. The plugin then tries to fall back to a plain text field.

If you disable the plugin, all text will stay in the note as a code block.

## Feedback

If you have any ideas, let me know. I might add them if they're useful or interesting.

## Credits

The technique for embedding Obsidian's editor comes from [TaskNotes](https://github.com/callumalpass/tasknotes) by Callum Alpass (MIT), which builds on an example by Fevol.

## License

MIT
