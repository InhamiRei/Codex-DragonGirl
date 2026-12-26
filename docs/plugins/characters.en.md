# Create a switchable desktop character

[简体中文](characters.md)

Export the author kit from Plugins and open the [single-image example](../../examples/plugins/character). Replace `assets/idle.webp` with a transparent portrait. For PNG, change the path in `manifest.json` as well. Set your name, description, author, version and unique ID such as `lin.green-tea`. To update the character, keep the ID and increase the version.

Zip the manifest and `assets/` together. Schema 3 takes one character per ZIP, without scripts or a rules file. Run `npm run check:plugin -- examples/plugins/character` from the source tree. Import the ZIP, install and enable it, then select the portrait in Companion settings. The idle image doubles as the icon by default.

## Optional artwork

The [extended JSON example](characters.md) shows the contents of `character`. Only `portrait.idle` is required.

- Use matching full-size transparent frames for `happy`, `sad`, `blink` and `motions`. For gaze tracking, put the pupils on their own aligned layer, leaving the whites on the idle image. The `x` and `y` limits are 0 to 96 pixels each.
- The Actions menu can play up to 16 named motions with 1 to 120 frames each. Each frame lasts 16 to 5000 milliseconds, up to 30 seconds in total. Dialogue rotates independently for `chat`, `complete`, `cancelled` and `error`.
- Slots follow the order `preset`, `style`, `hair`, `clothes`, `eyes`. Each has a label and 1 to 48 choices. The first available choice is the default. Use `layer` for transparent overlays, `icon` for thumbnails, and `when` to limit choices to an earlier slot selection. Presets and styles can supply a replacement `portrait` with its own expressions.
- Place static PNG or WebP files directly under `assets/`. Limit each image to 2 MiB and 2048 pixels per side, all images to 268435456 pixels, the manifest to 128 KiB, and the ZIP to 384 entries and 64 MiB both compressed and expanded.
