# DragonGirl plugin development

[简体中文指南](README.md)

DragonGirl supports rules, interactive panels and [character packs](characters.en.md). Authors provide JSON and optional media, and users import a ZIP from the Plugins page. Rules run locally without an account, server, or compiler.

## Try a working example

1. Copy the [Look away example](../../examples/plugins/eye-break). In `manifest.json`, change `id` to your own unique identifier, such as `tanuki.stand-up`, and edit the name, author, version, and description.
2. In `rules.json`, change the reminder to “Time to stand up!” and the `done` button label to “Done”. Adjust `minutes.default` in the manifest to change the default interval.
3. Compress the directory as a ZIP. It can contain one outer directory or the two JSON files and `assets/` at its root. Use UTF-8. Exclude scripts, documentation files, system paths, network URLs, and unused assets.
4. Open **Plugins → Import ZIP**. Review the triggers and actions and try the preview buttons. Previewing creates no records or reminders. Select **Install only** or **Install and enable**.
5. Share the ZIP with users. To release an update, keep its `id` and increase its `version`, for example from `1.0.0` to `1.0.1`. Users can import the updated ZIP to preserve their history and compatible settings. A different ID creates a separate plugin. Users can keep or permanently delete local data when uninstalling. The original ZIP stays intact. To restore saved data, import the same or a newer version with the same ID.

You can also reference the [official Water break plugin](../../plugins/water/package). Change `official.water` before distributing a copy. See the [AI authoring guide](AI.en.md) if you use a coding assistant.

## Interactive panels (schema 2)

Copy the [Focus list template](../../examples/plugins/focus), change its ID and zip the folder. Try adding a task, pausing the timer and logging a session in the import preview. Cancel and import the ZIP again. The installed plugin starts without the preview data. Both examples are also available in the exported starter kit.

Set `schemaVersion` to the number `2`. Include both `rules` (an empty array is valid) and `panel` in `rules.json`. The app displays 1–24 controls in order. Each control requires a unique `id` following the setting name rules. Keep its ID and type stable across upgrades to preserve its state. Existing schema 1 plugins need no migration. App versions that only support schema 1 cannot load a schema 2 package.

| Type | Required fields | Behavior |
| --- | --- | --- |
| `text` | `text` | Plain text up to 180 characters, with bubble placeholders |
| `button` | `command` | Runs a local command with its own label. A menu entry is optional. |
| `progress` | `label`, `metric`, `target` | Shows today's `count` or `total` against a target of 1–1,000,000 or a matching numeric setting |
| `list` | `label` | Add, check and delete up to 100 tasks per list, 1–120 characters each |
| `timer` | `label`, `minutes` | Start, pause, resume or reset a countdown of 1–1440 minutes. A matching numeric setting is allowed. |

Labels accept localized text up to 64 characters. Schema 2 also supports a boolean condition such as `{"type":"enabled","value":"$remind"}` when the manifest declares a boolean `remind` setting. DragonGirl renders the controls. Packages cannot supply scripts, web pages or styles, or access accounts or other plugins' data.

### Countdown and local state

`{"id":"focus","type":"timer","label":"Focus","minutes":25}` pauses by default on sleep or app exit. Press Resume to continue. Set `"offline":"continue"` to use elapsed time. An overdue timer finishes once without replaying missed alerts. The explicit default is `"offline":"pause"`. A manual pause or disabling the plugin freezes either timer.

Closing the management window leaves the app running. Quiet hours silence notifications. Completed rounds have their own counter. To log sessions, add a button that runs `record`, as in the template. The `timer` control is independent of the interval rescheduling action with the same name.

Lists and timers are local to each installation. Choose to keep data when uninstalling, then import the same or a later version with the same ID to restore them. Preview actions simulate records and panel changes in memory without sending reminders.

### Check a package

After installing dependencies in the source repository, run `npm run check:plugin -- examples/plugins/focus` or `npm run check:plugin -- ./focus.zip`. The checker uses the app's parser. For `rules.json.panel[2].minutes`, check the third control's duration and setting limits. Unknown setting placeholders produce warnings and remain compatible. Check media decoding and duration in the app's import preview.

## manifest.json

| Field | Format |
| --- | --- |
| `schemaVersion` | Number `1` for rules or `2` for a panel |
| `id` | Starts with a lowercase English letter and contains at least two dot-separated segments. Lowercase letters, digits, underscores and hyphens are allowed, with a maximum length of 80 characters. `official.` is reserved for built-in plugins. |
| `version` | Three numeric components, such as `1.0.0` |
| `name`, `author`, `description` | Required. Name up to 48 characters, author plain text up to 60 characters, description up to 240 characters. |
| `icon` | Optional, such as `assets/cup.png` |
| `unit` | Optional, such as `mL` or `minutes`. Totals only combine records with the same unit. |
| `settings` | Optional, up to 32 fields. Each specifies `type`, `label`, and `default`. |

Names, descriptions, setting labels, button labels, and bubble text accept either a string or a localization object such as `{"zh-CN":"稍后","en-US":"Later"}`. If the current language is missing, DragonGirl uses English when available, followed by the author's first translation.

### Setting controls

- `number` and `range` provide an integer input and slider. Specify `min` and `max` within 0–1,000,000.
- `boolean` provides a toggle. `time` uses 24-hour `HH:mm`. `days` uses an array of numbers, with Sunday as 0 and Monday through Saturday as 1–6.
- `text` accepts up to 120 characters. Use `{settings.nickname}` in a bubble to insert a text or selection setting named `nickname`. `select` uses a string array named `options`; its default must be a valid option.
- Rule fields that accept integers or times can reference settings of the corresponding type, for example `"$minutes"`. Setting names start with a lowercase English letter and may contain letters, digits, underscores and hyphens, up to 40 characters.

## rules.json

The top-level object contains a `rules` array and optional `commands` object and `menu` array. It accepts up to 40 rules, 32 commands and eight menu entries. Each rule specifies a unique `id`, its trigger `on`, and an `actions` array. Each command has `label` and `actions`. Bubble buttons and menu entries reference commands in the same plugin.

| Trigger | When it runs |
| --- | --- |
| `interval` | Every `minutes` minutes, between 1 and 1440 |
| `clock` | At the daily time specified by `at` |
| `task.complete`, `task.error` | When a main task completes or fails. Other sessions may still be running. |
| `quota` | When actual quota changes, with deduplication per quota window for configured thresholds |
| `speak` | During everyday companion dialogue, including the second click. The first click still displays quota. |

Optional `start` and `end` must be specified together. The start is inclusive and the end exclusive. Equal times represent all day. Overnight windows use the weekday of the start time. Select weekdays with `days`. Rules follow DragonGirl's time zone. Interval reminders stop while the app is closed. They restart following sleep or quiet hours, without replaying missed reminders.

### Conditions

Use up to 16 `conditions`. `match` defaults to `all` and also supports `any`. Numeric comparison operators `op` include `lt`, `lte`, `eq`, `gte`, and `gt`.

| `type` | Parameters and meaning |
| --- | --- |
| `hours` | `start` and `end`, for example `09:00` to `18:00` |
| `days` | `days`, for example `[1,2,3,4,5]` |
| `cooldown` | `value` is the minimum interval in minutes |
| `daily` | `value` is the maximum number of daily reminders per rule |
| `quota` | `value` is the remaining percentage, compared with `lte` by default. Missing or stale quota is excluded. |
| `count`, `total` | `value` is today's entry count or same-unit total, compared with `gte` by default |
| `chance` | `value` is a percentage from 0 to 100. Waiting reminders do not draw again. |
| `character` | `value` is `dragon`, `maro`, `kokkoro`, `kanna` or the full ID of a character pack |

Cooldown and daily limits without an explicit `op` always apply. An explicit operator makes them ordinary conditions. Conditions only read the context exposed by DragonGirl and the plugin's own records.

### Actions

Each group supports up to eight actions and at most one of each type. Feedback appears after records are successfully saved. Clicking bubble text, closing reminders, and previewing do not execute a check-in button.

| `type` | Function |
| --- | --- |
| `bubble` | Requires `text`, either a single message or a list chosen randomly. `buttons` references up to two commands. The companion displays text and action buttons in a thought bubble above its head. Plugin and system bubbles share the Bubble size setting and can appear together. When the bubbles overlap, the first one stays in front. Clicking the lower bubble brings it forward. A second click runs the button action or dismisses the bubble. Use concise messages and labels. |
| `sound` | `file` references audio. Playback requires both plugin sound and global sound preferences to be enabled. |
| `expression` | `name` accepts `happy`, `sad`, or supported expressions such as `heart`, `white-eyes`, `spiral-eyes`, `omurice`, `prayer`, and `hair`. |
| `record` | Adds an entry with optional `amount` or a numeric setting reference. Defaults to 1. Put manual check-ins in commands. |
| `timer` | Commands only. `rule` references an interval rule. Optionally specify `minutes` to reschedule once. |
| `undo`, `history`, `dismiss` | Commands only. Undo the last entry, open the plugin's history, or close its bubble. `undo` and `record` cannot occur in the same action group. |

Bubble text supports `{count}`, `{total}`, `{unit}`, and `{amount}` for today's entry count, today's total, the unit, and the most recent amount. Substitution is plain text only.

## Resources and troubleshooting

- Each JSON file is limited to 128 KiB. A ZIP can be up to 12 MiB with 96 entries and a total expanded size of 24 MiB. Place media directly inside `assets/`.
- Static PNG or WebP images are available for the plugin icon only, up to 2 MiB and 2048 × 2048 pixels. WAV or MP3 audio may be up to 5 MiB and 30 seconds per file.
- If the manifest cannot be found, check the nesting within the ZIP. For an invalid field, review the indicated rule, setting reference, or command name. For unreadable media, re-export to a supported format and check the file name's case.
- To update an installed plugin, increase its version. Disable it temporarily to keep its data. Verify the package's source before confirming an update, since the author name is supplied by the package itself.
