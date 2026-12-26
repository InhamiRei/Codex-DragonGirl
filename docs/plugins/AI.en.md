# Create DragonGirl plugins with AI

[简体中文指南](AI.md)

For a desktop character, give your assistant the [character guide](characters.en.md) and [single-image manifest](../../examples/plugins/character/manifest.json). Use schema 3 and omit interactions that lack artwork. The following examples apply to rules and panels.

Give your coding assistant the [plugin specification](README.en.md), the [Look away example](../../examples/plugins/eye-break), and a request like the following. Share the example folder only.

> Adapt the Look away example into a standing reminder and deliver a ZIP that DragonGirl can import. Use schema version 1 and a unique community plugin ID. On weekdays from 09:00 to 18:00, remind me to stand up every 50 minutes. Make the interval configurable on the plugin page and choose between two reminder messages. A “Done” button should log a break, reset the timer, show today's break count, and trigger a happy expression. Add shortcuts for logging and viewing history in the companion menu. Use the documented rules and local media. Check the JSON, field types, references, and file paths before packaging.

Customize the schedule, labels, and messages for your use case. Bubbles support plain text and action buttons, and static images are used for plugin icons. Ask your assistant to identify which features the current format supports and explain any limitations.

## Before sharing a plugin

1. Select **Import ZIP** in Plugins. Verify the version and listed capabilities.
2. Try the preview buttons and check the feedback. Canceling should leave both installed plugins and entry history unchanged.
3. Install and enable the plugin. Temporarily set the interval to one minute and ensure the current time falls within its active window. Test button actions, disabling the plugin, and restarting the app. Restore your preferred settings afterward.
4. For updates, preserve the same plugin ID and increase the version. Share the ZIP itself, excluding your personal settings and history.

## Interactive example

> Adapt the [Focus list template](../../examples/plugins/focus) into a study planner. Use schema 2 with a new community ID. Include a 25-minute timer that pauses during sleep, a task list and a progress bar for four check-ins per day. Bind a button to a record command. Preserve control IDs on updates. Deliver the two JSON files in a ZIP. Exclude scripts and personal data.
