# GPT DragonGirl (DragonGirl Desktop Companion)

English · [简体中文](README_CN.md)

![DragonGirl, Maro, Kokkoro, and Kanna](assets/readme/banner.png?v=bae21e661c73)

<p align="center">
  <a href="https://github.com/InhamiRei/Codex-DragonGirl/releases/latest"><img alt="Download the latest release" src="https://img.shields.io/github/v/release/InhamiRei/Codex-DragonGirl?label=Release&color=8b72d9" /></a>
  <img alt="Windows 10 / 11 x64" src="https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-587bd8" />
  <img alt="macOS 15+ Apple Silicon" src="https://img.shields.io/badge/macOS-15%2B%20Apple%20Silicon-8272b8" />
  <img alt="Linux x86-64" src="https://img.shields.io/badge/Linux-x86--64-617d71" />
  <img alt="Author Hey、小怪兽" src="https://img.shields.io/badge/Author-Hey、小怪兽-b994e3" />
</p>

DragonGirl is a desktop companion and a **dashboard for Codex quotas and local usage**. Leave her on the desktop or have her follow your Codex window. Click her to see your quota, or open the usage ledger from the system tray or menu bar.

**Created by Hey、小怪兽** · Support DragonGirl on [Patreon](https://www.patreon.com/InhamiRei) or [Afdian](https://afdian.com/a/Codex-DragonGirl)

[Download the latest release](https://github.com/InhamiRei/Codex-DragonGirl/releases/latest) · [Release history](https://github.com/InhamiRei/Codex-DragonGirl/releases) · [Report an issue](https://github.com/InhamiRei/Codex-DragonGirl/issues)

## Features

- **Task animations.** DragonGirl starts thinking when Codex begins a main task. She types when Codex uses a tool, or after about 2.5 seconds if there are no further progress updates. She pauses for your answer or approval and celebrates when the last main task succeeds. A failed task brings a sad expression. Cancelling a task skips the celebration.
  - Right-click DragonGirl and choose **Actions** to preview **Think**, **Type on keyboard**, **Wait for input** or **Celebrate**. Previews still work when you turn off **Task animations** in **System Settings → Appearance**. Both automatic animations and previews require **Motion feedback** and **Animated expressions**.
  - DragonGirl tracks main tasks started after launch. Subagents alone do not trigger animations. Task animations stop after ten minutes without a session log update.

- **Plugins** let you install official add-ons in one click or import community ZIP files. Installed official plugins update automatically when compatible versions are available. They work offline and keep their previous version if an update fails. Install Water break under Plugins, set hours and serving size, then log drinks from the thought bubble above the companion or from its menu. Plugin reminders can appear alongside system bubbles. When they overlap, the first bubble stays in front. Click the exposed part of the other bubble to bring it forward. Even if you click a button, it takes a second click to log a drink. History lets you review estimated intake, edit entry times and amounts, delete entries, and add missing drinks. Disabling keeps your data. When uninstalling, choose whether to keep it for a future install or delete it permanently.
- **DragonGirl Match 3** is an optional official plugin. Install it from **Plugins** and choose **Start game** on its card. Drag or select adjacent gems on the 8×8 board and use power-ups to clear levels offline. Your game saves automatically when you play. Replaying a level keeps your level number and total score. With Boss mode enabled, press `Esc` to hide the board and mute game sounds. Press it again to resume.
  - Each new piece on a starting board, replay, or refill has a 5% chance of one ice layer, 3% of two layers, and 3% of being a power-up. The rest are ordinary gems. Frozen gems can fall but cannot swap. A color match or power-up breaks one layer per round. Breaking the last layer also clears the gem.
- **Composer Tokens** are off by default. On macOS and Windows, enable **Show Tokens in the composer** under **System Settings → Appearance** and save. The overlay shows this turn’s usage and the cache hit rate for the current local conversation. DragonGirl locates the composer by analyzing the bottom of the Codex window locally. It never saves or uploads frames and stops capture when you leave the local conversation. macOS requires Screen Recording permission.
  On Windows 10 and Windows 11 before 24H2, DragonGirl automatically avoids the capture API that can slow down virtual desktop switching. After repeated capture failures, the counter pauses. Reopen the conversation to retry.
- **Create a plugin** with the [single-image character](examples/plugins/character), [reminder](examples/plugins/eye-break) or [interactive focus list](examples/plugins/focus), [format reference](docs/plugins/README.en.md) and [AI authoring guide](docs/plugins/AI.en.md). Plugins use declared rules and local media. The app does not execute third-party scripts.

- **Desktop companion.** Drag, snap, resize, or flip the character. Transparent areas let clicks pass through. Import a custom character image or tap your selected companion to interact. In **System Settings**, find **Snap to edges** under **Appearance** and **Show bubble on click** under **Bubble**. Set **Bubble size** to match the companion (default) or choose 100%, 125%, or 150% of the standard size. Text, thought dots, and plugin buttons scale together. Turning off **Show bubble on click** also hides task and quota alert bubbles. Changing either switch applies it to all instances, including those you open later.
- **Switch companions.** A fresh install includes DragonGirl. Add Maro, Kokkoro or Kanna under **Plugins**, then switch in **Companion Setup**, the context menu or the tray. Upgrading restores your active companion. Offline, DragonGirl appears until the next successful retry. [Custom character packs](docs/plugins/characters.en.md) can start with a single idle image and optionally add outfits, dialogue and interactions.
- **Appearance and outfits.** DragonGirl's six hairstyles work with the GPT white outfit, Halloween and Christmas costumes, Year of the Sheep outfits, and the Plump Fish costume. Hairstyles, outfits, and eye colors save independently and sync to the desktop. The fish hood and the two sheep hats show both horns. The Pine Green Plaid and Midnight Duffle hoods tuck them in. Kokkoro's original accessories can be expanded in Companion Setup.
- In **Companion Setup**, choose a character and click **Art style** in the middle of the left column. Pick a style below the portrait. All six styles work with DragonGirl’s 10 outfits and six hairstyles, Maro’s three outfits, Kokkoro’s original outfit, and Kanna’s four outfits. Each character remembers their style through outfit changes, hairstyle changes, and restarts. The GPT white outfit below shows Original (default), Colored pencil, Layered cardstock, Fluffy wool felt, Fine-knit appliqué, and Cloisonné enamel, in reading order.

  ![DragonGirl with loose hair in all six white outfit art styles](assets/readme/white-outfit-art-styles.webp)

- **White outfit idle actions.** In System Settings → Appearance, turn on **Cycle idle actions** to play an action after every three natural blinks. DragonGirl keeps her eyes open for 0.9 seconds before starting the action. The cycle runs through crying, praying, heart eyes, stunned eyes, spiral eyes, and omurice, then repeats. Tap DragonGirl at any point for her usual ear movement, eye glow, and bounce. The cycle is off by default, works with all six white outfit hairstyles and art styles, and pauses while hidden or dragged. It requires **Motion feedback**, **Natural blinking**, and **Animated expressions**.

  [Compare the six expressions before and after the change](assets/readme/white-action-eyes-comparison.webp). The columns show the same animation time, first during the transition and then during the hold.

- **Maro.** Maro blinks, follows the pointer, smiles with closed eyes on clicks and task completion, and wears a bandage on task failure. Her five-second hair-brushing animation uses 30 transparent frames at 1254 × 1254. Preview it from **Actions → Brush hair**. The original outfit, caramel cardigan, and red bean bun hoodie follow every expression and animation.
- **Kokkoro.** Her transparent portrait sways gently and leans after her gaze follows the pointer. She smiles and nods when the main task finishes and opens her eyes wide if it fails. Both expressions are available in the **Actions** menu.
- **Kanna.** Her tilted portrait follows the pointer with her eyes and body. Her blue eyes brighten on a tap or main-task completion, and tears appear when it fails. Companion Setup shows her horns, eyes, and hair beads. She has her original outfit, school uniform, sports uniform, and festival hydrangea yukata. All outfits share the original linework and expressions.
- **DragonGirl animation rate.** In System Settings → Appearance, Auto runs gaze and hair movement at up to 60 fps and idle breathing at up to 30 fps. Match the display refresh rate for full-speed motion, or use Power saver for a 30 fps limit. Clicks, drags, blinks, and expressions keep their usual timing.
- **Auto-facing, gaze, and blinking.** The companion faces inward after a drag or as the followed window moves across the screen. Flipping takes about 0.3 seconds or happens instantly with **Motion feedback** off. Manual flip is available. Built-in companions pause blinking while hidden or dragged. Adjust **Auto-facing**, **Eye tracking**, **Natural blinking**, and **Motion feedback** separately in **System Settings → Appearance**. These settings control companion animations even when the operating system requests reduced motion. Dashboard and bubble transitions still follow the system preference.
- **Completion and failure expressions.** Tapping DragonGirl or finishing a main task adds soft stars to her purple irises and a small bounce for about two seconds. A failed main task makes her lower her eyelids and shed a tear before recovering in about six seconds. Canceling a task, a failed subagent, or a quota query error does not trigger the sad expression. **Animated expressions** controls these reactions.
- **Action previews and Prayer Coding.** Preview heart eyes, spiral eyes, omurice, glowing, crying, praying, or a stunned expression from **Actions**. Maro can preview completion, failure, and hair brushing. Action previews use **Animated expressions**, and hair brushing also uses **Motion feedback**. Choose **Prayer coding** from DragonGirl's menu to see a prayer build in the bubble and a ripple travel across the current Codex window. Click the companion or bubble to stop reading.
- **Window following.** DragonGirl tracks the current Codex window's position and stacking order. You can enable a companion per running instance. She stays visible where the window is exposed and hides when it is minimized. File dialogs on macOS and modal dialogs that block their parent on Windows temporarily hide the companion and bubble. Follow positions save per account. **Return to lower-right corner** resets the current account's follow position, while standalone desktop mode remembers its own position.
- **Quota bubble.** A ten-segment battery shows the remaining quota and reset time, with today's Tokens below. When a weekly quota is exhausted, the 5-hour window in the same bucket shows 0% until the weekly limit resets. Pro accounts that report only a weekly quota can show an optional **Unlimited** 5-hour row whose progress follows the weekly quota. Reset times use the reporting time zone, and background updates preserve the reading position.
- **Dialogue and sounds.** Tap once for usage, again for dialogue, and a third time to close. You can also click the open bubble for the last two steps. DragonGirl has 50 everyday lines, and Maro, Kokkoro, and Kanna each have 24. Each companion has 10 additional task lines. Assign sounds and volume per event, set quiet hours, or add your own audio clips.
- **Accounts, local ledger, and tests.** Discover default and Cockpit instance folders or add a folder manually. Shared-account quotas are marked. The ledger includes date, instance, project, model, source, and speed filters, a model breakdown, a yearly heatmap, session details, and CSV or JSON export. Account tests compare the same prompt across accounts and support shared models, reasoning effort, concurrency, cancellation, previews, and local history.
- **Token activity.** The ledger opens with a yearly heatmap. Choose the line chart to see the latest 30 days. Scroll horizontally or drag to see earlier dates. The summary covers the selected year.
- **Task and budget alerts.** Task notifications read session logs independently of the ledger. The default check interval is 2 seconds, adjustable from 2–60 seconds in **System Settings → Sound**. Optional subagent completion alerts are shown individually and give main tasks priority. Low quota, token budget, and estimated-cost alerts are also available.
- **Star envelope.** When Codex Desktop sends a question or approval notification, a count appears beside your companion. Click the envelope to see conversation names, request types, and wait times. The top × collapses the list. The ⊖ beside an entry dismisses just that reminder. Requests stay visible when bubbles disappear or you switch characters. Each character has a matching envelope. Custom images use purple.
- With multiple Codex instances, a single companion shows the total count and labels each request with its instance name or alias. If you enable one companion per instance in Follow mode, each companion shows only its own requests and hides the envelope when it has none.
- A card with several questions counts once. Both sounds start off. Enable them separately under **System Settings → Sound**. Your volume and quiet hours apply. DragonGirl sends no extra system notification.
- **Reset tracker.** See public Codex reset statistics, a calendar, and announcements. Use **Refresh** to check for new posts and **System Settings → Sound** to enable Tibo alerts. [Data from Codex Resets](https://codex-resets.com/)
- **Local data.** Settings and statistics stay on this device. You can import or export settings, back up the ledger, and rebuild the index.

## Download and install

Open [Releases](https://github.com/InhamiRei/Codex-DragonGirl/releases/latest), expand **Assets**, and pick the file for your system. The release apps include their runtime.

| System | File | Installation |
| --- | --- | --- |
| Windows 10 / 11, Intel or AMD 64-bit | `Codex-DragonGirl-<version>-Windows-x64-Setup.exe` | Run the per-user installer. Future updates can restart the app to install. |
| Windows portable, same architecture | `Codex-DragonGirl-<version>-Windows-x64.zip` | Extract the whole folder and open `DragonGirl.exe`. |
| macOS 15+, Apple Silicon | `Codex-DragonGirl-<version>-macOS-arm64.dmg` | Drag **Codex 龙娘.app** to Applications. |
| macOS ZIP, same architecture | `Codex-DragonGirl-<version>-macOS-arm64.zip` | Extract the app, then open it or move it to Applications. |
| Linux, Intel or AMD 64-bit, X11 or XWayland | `Codex-DragonGirl-<version>-Linux-x64.deb` | Use `apt` on Ubuntu or Debian. |
| Linux portable, same architecture | `Codex-DragonGirl-<version>-Linux-x64.AppImage` | Mark it executable and open it. |

Keep the full portable Windows folder so its runtime files stay beside the executable. Packages currently target Windows x64, Linux x64, and Apple Silicon macOS. The release uses ad-hoc signing on macOS and has no Apple Developer ID notarization. Download from the project's Releases page and check the package against the SHA-256 digest shown by GitHub. On first launch, macOS may ask you to allow the app in **System Settings → Privacy & Security**.

### Linux command-line installation

Run one of these from the download directory. Substitute the version you downloaded.

```sh
# Ubuntu / Debian
sudo apt install ./Codex-DragonGirl-1.9.12-Linux-x64.deb

# Portable AppImage
chmod +x ./Codex-DragonGirl-1.9.12-Linux-x64.AppImage
./Codex-DragonGirl-1.9.12-Linux-x64.AppImage
```

Linux supports standalone desktop mode, character interactions, quota bubbles, local usage, and task alerts. Quota checks use an installed Codex CLI that is already signed in. On Wayland, run the app through XWayland. Window following is available on Windows and macOS. Tray availability depends on your desktop environment, and launching the app again opens the existing manager.

### Updating

In-app updates are available from **v1.7.0**. The app checks GitHub at launch, every six hours while running, and when you open the manager if the last check is over 15 minutes old. A temporary network error triggers a retry after about five minutes. Choose **Update** beside the version number to read the notes and download. The app verifies SHA-256 after download, even if the manager is closed.

- **macOS.** When the download finishes, choose **Open installer**, quit DragonGirl, and replace the app in Applications.
- **Windows installer.** Choose **Restart and update**. The app saves its data, exits, and reopens when installation finishes.
- **Windows portable.** Choose **Download installer** to switch to the installed version, or get the ZIP from the GitHub release page to keep a portable copy.
- **Linux.** Open the release page, quit DragonGirl, and install the new Debian package or replace the AppImage.

If you are on v1.6.7 or older, first install v1.7.0 manually. Upgrades reuse the settings and ledger in your user data folder.

## First use

1. Install and sign in to **Codex**. DragonGirl reads existing local instances. If Windows cannot find the bundled CLI, install the official Codex CLI and restart DragonGirl.
2. Open DragonGirl. The manager lists detected accounts and folders. The first ledger scan can take a few minutes. Quota retrieval runs separately.
3. In **System Settings → Appearance**, choose a window-following or standalone desktop mode. Right-click the character to reset its position, resize it, or open the manager.
4. In **System Settings → Sound**, choose sounds for press, release, and alerts. To import a clip, open **Sound library → Import sound**, select a region on the waveform or enter start and end times, preview it, and save.
5. Tap the character to cycle between usage, dialogue, and closing the bubble. Click the tray or menu-bar icon for Account Overview, Usage Ledger, and System Settings.

Choose **Light**, **Dark**, or **Follow system** in **System Settings → Appearance → Interface theme**. The management window previews the choice immediately. Save to use it the next time you open the window.

Show or hide DragonGirl with `⌘⌥⇧D` on macOS or `Ctrl+Alt+Shift+D` on Windows. The context menu offers the same control.

### Automatic startup

Open **System Settings → Appearance → Startup mode**. New installations start manually by default. Upgrades keep the existing choice.

| Mode | Behavior |
| --- | --- |
| Start manually | Open DragonGirl when needed. The manager opens with it. |
| Start at login | DragonGirl opens quietly at desktop login. Open the manager from the tray or menu bar. |
| Start with Codex | A helper waits for Codex after login. In follow mode, an automatically started DragonGirl saves and exits when all Codex or ChatGPT hosts quit. |

Minimizing a followed window hides the character until the window is restored. Quitting DragonGirl pauses automatic relaunch for the current batch of Codex instances. Opening it manually resumes use immediately. Opening the manager manually or using standalone desktop mode lets you continue using the ledger after the host closes.

Windows and macOS include the helper. Save **Start manually** to remove the login item before uninstalling. After updating or moving the app, open it once to refresh the startup path. Keep the app in Applications on macOS and the complete extracted folder on Windows.

Linux uses a per-user XDG autostart entry. **Start with Codex** waits for the same user to start Codex CLI or the official ChatGPT desktop app. Open a moved AppImage once to update its login entry. If the helper shows as disconnected, save **Start manually** and re-enable automatic startup. Check that your system allows DragonGirl to start at login.

On Windows, following targets Codex and ChatGPT desktop windows run by the same system user. If the app cannot see a protected window or a process run by another user, use standalone desktop mode and add the data folder manually. WSL accounts and Linux windows use their own environments.

### Account tests

A test consumes the selected accounts' real quota. It launches new sessions in an empty working directory with restricted tools. Compare responses yourself with the pelican animation or a custom prompt. For an HTML preview, ask for a self-contained page with inline assets.

New tests default to GPT-6 Astra, medium reasoning effort, and one concurrent run. History shows ten runs per page, with preview, status, duration, and token counts for each account. Choose **View** for details. Some CLI versions load global instructions from each account directory. The app records the instruction count locally, and those differences can affect comparisons.

### API usage queries

DragonGirl reads plan quotas automatically when you sign in with ChatGPT. With an API key or a gateway that handles sign-in, Codex may have no subscription quota to show. Local token tracking still works without additional setup. To check a balance or bill, choose **Configure API usage** on the instance card or select an instance in **System Settings → Instance**.

- **New API · API key** requires only the gateway URL and API key. If the provider supports [`/api/usage/token/`](https://github.com/QuantumNous/new-api/blob/main/controller/token.go), you can see usage, remaining quota, and the limit for that key. The account balance appears separately when the provider shares it. Even an unlimited key can draw from a limited account balance. Leave both conversion fields blank to show points, or enter the provider’s rate and unit.
- **New API · Account balance** uses the dashboard access token and user ID to query `/api/user/self`. Leave both conversion fields blank to show points. Existing configurations keep their saved rate and unit.
- **Sub2API** reads `/v1/usage` with the gateway URL and key. New API and Sub2API both accept base URLs with or without a trailing `/v1`.
- **Custom gateways** support GET and JSON POST with Bearer, custom header, query parameter, or no authentication. Use numeric field paths like `data.balance` or `data.0.balance`. To enable estimates, choose a field that the provider documents as cumulative usage or as a balance without a time window, and enter the provider's unit and scope.
- **OpenAI API** uses an organization Admin API Key with usage read access to show spend, tokens, and requests for the current UTC month. The report covers the whole organization or the selected project. With a standard API key, check [OpenAI Usage](https://platform.openai.com/usage) for activity and [organization billing](https://platform.openai.com/settings/organization/billing/overview) for prepaid balances.

Choose **Save and query** to see results on the instance card and in the usage bubble. Configured relays refresh periodically and when a main task ends. Completion bubbles show the turn estimate and today's observed spend. Tap the companion for the last turn, today's observed spend, and the available balance. Custom templates can show these values with `{quota}`. The account overview also shows the latest readings and query status.

Estimates use changes in cumulative usage where available, or decreases in a wallet balance or remaining key quota. When Sub2API reports the key's actual daily spend, the bubble displays that figure using the provider's date boundary. Otherwise, today's estimate covers changes between successful readings on the same day in the ledger time zone. Shared wallet or key usage can contribute to the change. A missing starting reading, overlapping tasks, or delayed reporting can leave the turn estimate unknown. Observation data is stored separately on the device and remains available after a restart.

Each source is tied to an instance directory. Update or remove it when switching providers. Codex gateways that support `usage_url` and official OpenAI reports continue to show their respective monthly figures.

Use each credential only with its trusted provider. Remote URLs require HTTPS. HTTP is available for loopback addresses. Enter secrets in the credential field and keep them out of URLs and JSON bodies. DragonGirl encrypts the configuration locally using the system credential store and excludes it from settings exports. Linux requires a working system keyring.

<details>
<summary>How usage is counted and stored</summary>

### Usage accounting

In System Settings → Statistics → Ledger time zone, follow the system or search by city or time zone, such as `Asia/Singapore`. New installations follow the system. Upgrades keep your saved time zone. The ledger, daily totals, quota reset times, and quiet hours use the same zone. Presets such as Today roll over at midnight. Manually selected dates stay fixed. JSON exports include the time zone used for filtering. CSV timestamps remain in UTC.

- **Account quotas** come from the official account interface and preserve the returned buckets, window lengths, reset times, and reset credits. Unknown, offline, stale, and actual zero values are shown separately.
- **Local usage** comes from logs and Zstandard archives in `sessions/` and `archived_sessions/`. Request records and changes in legacy totals are supported. Cached and reasoning tokens are not counted twice.
- **Local token total** and the default activity chart use indexed session records in the ledger time zone. The same records supply token breakdowns, costs, sessions, exports, budgets and the bubble.
- **Official usage** is available from the activity chart's source selector. The signed-in Codex CLI fetches `account/usage/read` once per shared account, with an in-memory cache. The chart uses service-reported dates and totals, including explicit zeros. Account and date filters apply to this view. Instance, project, model, speed and source filters apply to local records. The line connects the dates with records.
- **Estimated API costs** use rates for the date of usage. The official bill determines actual charges. The ledger lists unpriced usage with model, reason, date, and token count. Add prices in System Settings when you have applicable rates.
- **Task alerts** come from observed log events. A manual refresh waits for account queries and incremental indexing. Folders sharing an account do not add independent quota.
- **Request detection.** DragonGirl matches local desktop notifications to a conversation name through a read-only lookup. A matching answer, a matching operation ending, the end of the turn, or the next turn clears the reminder. If an approval lacks a matching result, you can dismiss it manually. Opening a notification keeps the reminder. Dismissing it never answers or approves anything. The list lives in memory for the current run. Restarting does not replay older notifications. Suppressed notifications, incompatible logs, and missing names or request IDs can prevent an alert. DragonGirl never shows question text or commands or guesses from how long a command takes.

### User data folders

| System | Location |
| --- | --- |
| Windows | `%APPDATA%\Codex DragonGirl\${tick} |
| macOS | `~/Library/Application Support/Codex DragonGirl/` |
| Linux | `~/.config/Codex DragonGirl/`, or the corresponding `XDG_CONFIG_HOME` directory |

The folder holds `preferences.json`, `settings.json`, `usage.sqlite`, quota snapshots, and local character and sound files. Imported WAV clips and names live in `sound-library/`. Copy that folder with `settings.json` to migrate clips and event assignments. The index stores statistical fields. It excludes conversation text, answers, and tool output. Releases contain no personal account, conversation, or database files.

DragonGirl leaves original session logs intact. The official CLI can refresh its own login cache. Keep your user data folder through upgrades. Deleting it clears DragonGirl's settings and ledger.

</details>

## Development and builds

[Architecture](docs/architecture/README.md) · [Contributing](CONTRIBUTING.md) · [Official plugins](plugins)

Use Node.js 24 or newer. Windows native components use the system .NET Framework compiler. macOS native components require the Xcode Command Line Tools.

```sh
npm ci
# Windows and macOS only
npm run build:native
npm start

# Local checks list native desktop cases as skipped
node scripts/tools/fetch-reference-audio.mjs --offline
npm run check
npm run test:quiet
# Optional. Install the headless runtime once with npx playwright install --only-shell chromium
npm run test:match3:headless

# Run desktop checks on GitHub-hosted runners or a dedicated test machine
npm run test:isolated
npm run test:match3
# Composer test on macOS and Windows. The test app needs Screen Recording permission on macOS.
npm run test:composer
npm run verify:project
```

Local `npm test` defaults to quiet mode. To test a pushed branch on all three platforms, run **三端桌面专项验收** in GitHub Actions. On dedicated test machines, configure `DRAGONGIRL_TEST_DESKTOP=isolated` only in the isolated test session. Desktop tests use their own app and data folders. The sound tests use a cached copy of the original audio. Builds are written to `output/`, and test reports are under `.artifacts/`.

```sh
# Windows x64, on Windows or GitHub Actions
npm run test:windows
npm run package:win
npm run verify:windows

# Linux x86-64, X11 desktop with xdotool and xprop
npm run test:linux
npm run package:linux
npm run verify:linux

# Apple Silicon macOS
npm run test:desktop
npm run test:app
npm run test:startup
npm run test:position
npm run test:follow
npm run test:bubble
npm run test:eyes
npm run test:blink
npm run test:expression
npm run test:menu
npm run test:performance
npm run test:sad
npm run test:characters
npm run test:kanna
npm run test:dragon-config
npm run test:art-styles  # Compare every outfit and style with the desktop, including actions and restart checks
npm run test:accounts
npm run package:mac
npm run verify:package
```

Kanna's expression and gaze overview is in `.artifacts/kanna/expressions.png`. The transparent originals and linework report are in the adjacent `linework/` folder. The full project audit covers syntax, unit tests, and desktop behavior. Find the report and logs in `.artifacts/project-audit/`.

For a release, synchronize the app and lockfile with `npm version <version> --no-git-tag-version`. Run the three-platform release workflow in GitHub Actions or push a `codex/release-v*` packaging branch. It builds Windows x64, Linux x64, and Apple Silicon macOS from the same commit.

Attach only the six installable packages, including portable builds, from the **Release** workflow artifact to the draft GitHub Release. The workflow verifies each package’s version, size, and SHA-256 digest. After upload, confirm that GitHub’s SHA-256 digest matches the local digest for each file before publishing with the `v<version>` tag. Keep checksum files such as `SHA256SUMS.txt`, build manifests, build reports, and verification reports locally or in the platform workflow artifacts.

## Assets and credits

Thanks to [zozoshine](https://github.com/InhamiRei/Codex-DragonGirl/issues/37) for requesting time zone options and [Furinasd](https://github.com/InhamiRei/Codex-DragonGirl/issues/34) for profiling CPU usage. Hust-wzw contributed dashboard, multi-instance, and ledger fixes in [PR #35](https://github.com/InhamiRei/Codex-DragonGirl/pull/35) and optimized eye tracking in [PR #36](https://github.com/InhamiRei/Codex-DragonGirl/pull/36).

Thanks to [Hust-wzw](https://github.com/Hust-wzw) for the five new art styles, idle action cycle, and fixes for eye animations and stalls when switching windows in [PR #33](https://github.com/InhamiRei/Codex-DragonGirl/pull/33).

Thanks to [koufodakoufo](https://github.com/koufodakoufo) for the Windows taskbar and overlay close recovery fix in [PR #40](https://github.com/InhamiRei/Codex-DragonGirl/pull/40), and to [fallingCB](https://github.com/InhamiRei/Codex-DragonGirl/issues/39) for requesting relay turn spend tracking.

The original sounds come from [DeepSeek Balance Whale Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget) at commit `5247dd6813d6e4430728f39ccc63d43cda046022`. The app includes nine sounds for offline playback.

| Original file | Display name | Group |
| --- | --- | --- |
| Ya1.mp3 | Rubber duck · Press | Rubber duck |
| Ya2.mp3 | Rubber duck · Release | Rubber duck |
| D1.mp3 | Sound 1 · Press | Sound 1 |
| D2.mp3 | Sound 1 · Release | Sound 1 |
| minecraft-exp-orb.wav | Experience orb | Alert |
| task-end-a.wav | Task finish sound | Alert |
| cost-default.wav | Usage alert | Alert |
| ask-default.wav | Question alert | Alert |
| approve-default.wav | Approval alert | Alert |

The [sound catalog](src/shared/audio-library.js) and [audio source records](assets/audio/original-audio-sources.json) list the source URLs, sizes, and SHA-256 hashes. Packaging verifies each file. The upstream project's [provenance notice](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget/blob/5247dd6813d6e4430728f39ccc63d43cda046022/PROVENANCE.md) explains that its MIT code license does not cover the audio and that no sublicense is granted. DragonGirl retains the attribution, with audio rights and permitted uses governed by the upstream notice and each rights holder.

Playback keeps the original speed and full recording with the selected volume. **Repair built-in sounds** checks the local and bundled copies before downloading from the recorded sources. It also resets playback and preloads the original clips again.

## Interface languages

By default, DragonGirl follows the system language at startup. It matches Simplified or Traditional Chinese, Japanese, and Korean, and uses English for other system languages. To set a language manually, open **System Settings → Appearance**, select an **Interface language**, and save. Your choice applies to the interface, Changelog, companion menus, and bubbles. The available languages are Simplified Chinese, English, Traditional Chinese for Hong Kong and Taiwan, Japanese, and Korean.

Each JSON file in `locales/` provides one language. Use its standard language tag as the filename, such as `ja-JP.json`. Set the display `name` and translate `messages`, `releases`, and `dialogues`. Keep keys and placeholders such as `{name}`. The new language appears after restarting the app. Missing entries fall back to Simplified Chinese.
