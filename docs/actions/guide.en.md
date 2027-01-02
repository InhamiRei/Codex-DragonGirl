# Work and idle actions

[简体中文](guide.md)

![Live command preview in the Actions tab](preview-en-US.png)

## Configure actions

Open **System Settings → Actions**. Change a preset or an individual action on the left to preview the current outfit on the right. Hovering over a row or focusing it with the keyboard works too. You can preview disabled actions. Save to apply your choices to the desktop companion.

New installations use [classic actions by astray02](https://github.com/InhamiRei/Codex-DragonGirl/pull/45) for task starts, thinking, web searches, commands, computer use, file reads and writes, and image generation. Tap, completion and failure feedback also start enabled. Upgrades respect existing choices.

- Choose **Gestures** to enable the reactions contributed by [wymdxiao in #50](https://github.com/InhamiRei/Codex-DragonGirl/pull/50). DragonGirl rests her chin on her hand when starting a task, types when using tools, holds up a letter while waiting for input and raises both hands when the last main task finishes successfully. The star envelope stays clickable. The original loose-hair portrait in white uses separate left and right arm artwork.
- **Custom** lets you mix actions. For example, choose typing for commands and a magnifier for web searches. Changing any action selects Custom automatically. Thinking, commands and completion also offer **Random**. Extending the same action keeps the original pick. Turning off expressions leaves bubbles, sounds and notifications intact.

### Femme Soule

Open **Companion Setup → Cosplay → Femme Soule** to use her dedicated actions. The action type stays locked while she wears this look. **Restore look** brings back your everyday preset and custom choices. The two looks share the master switch, size, gaze tracking and natural blinks. Each remembers its own scene switches and idle cycles, starting with the preferences you already had.

She shakes a cocktail shaker for commands, lifts a little gold magnifier for searches, reads a drink menu for files and raises a glass while waiting. Her ears droop when she gets busy. If her hands are full, a single bead of sweat appears. Tap her and she pauses with her props in hand, tilts her head, then goes back to work. When the task ends, she puts them down and gives a little cheer, tears up or raises a palm to stop. The envelope stays clickable even with the glass turned off.

Click an action name in **System Settings → Actions** to preview it. Try **Ear bounce**, **One-fist bop** and **Tipsy swing** under **Actions → Tavern dances** in the context or tray menu. You can preview dances and sweat even with their automatic triggers off. Enable animation feedback, natural blinking and **Cycle actions** to include dances in the idle cycle. They never start automatically during work or while a request is waiting for you.

This unofficial DragonGirl cosplay draws inspiration from [Drunken Goddess Reflux](https://store.steampowered.com/app/4150720/PUKEY_GODDESS_SHOT_TRICK/) (titled *PUKEY GODDESS SHOT TRICK* in Japan).

### Tasks and tools

| Event | Classic action |
| --- | --- |
| Starting or thinking | A wink or a spinning halo. A new reply may bring up a light bulb. |
| Search, command, computer use | A magnifier, falling code or a laptop. |
| File read or write | A scroll or a quill and writing board. |
| Image generation, context compaction, skills | A brush, crystal or skill menu. Enable the last two separately. |
| Approval or question | A clickable envelope, including when the raised envelope gesture is active. |
| Completion, failure, cancellation | Stars, tears or optional crossed eyes. |

DragonGirl classifies local events without running code from logs. Some events may arrive late or go undetected. A repeated command keeps its current gaze. Work actions have a five-second cooldown by default. Disable it to follow the latest action with a short transition. When her eyes are free, thinking, command and compaction actions have a 25% chance of starting with closed eyes. If a face reaction is playing, she keeps her eyes open or waits for it to finish.

- **Manual compaction** uses the context compaction switch. When the start event matches a single main task, DragonGirl reacts at the start and skips the duplicate completion event.
- **Prioritize actions across chats** is off by default. The newest tool call normally wins. Turn this on to compare calls detected in the same batch. A search takes priority over a file write, for example. The most recent call wins a tie.

- **Summoning.** When a main task successfully creates a subagent, three helpers circle her head for 12 seconds. Further spawns during the animation do not restart it. Subagents’ own actions do not trigger reactions. Manual actions and task results take priority, followed by summoning, tools and thinking. The laptop and magic circle use the OpenAI mark from [Simple Icons](https://github.com/simple-icons/simple-icons/blob/13.0.0/icons/openai.svg). The trademark belongs to OpenAI.

### Optional reactions and idle cycles

Sweat appears after five seconds of sustained work and lasts five seconds. Two parallel main tasks or 8,000 uncached tokens in the last minute count as busy. Four tasks or 20,000 tokens count as heavy work, with each increase capped at 12,000 tokens for the heavy threshold.

- **Dark circles** have an independent switch under Actions and are off by default. Below 50% weekly quota, they darken as the remaining balance drops and follow her gaze and eyelids. They disappear with stale or missing data and during crossed, blank, spiral or omurice eyes.

The two idle cycles are independent and off by default. With motion feedback and natural blinking on, choose an interval of three to six blinks and optionally shuffle the order. Face reactions include tears, hearts, a blank stare, spirals and glowing eyes. The action cycle includes omurice, a spellbook, dozing, prayer and a playful bump. Task starts, approvals and results take priority. Hiding or dragging pauses the cycles.

Enable the idle action cycle to see **Action switching**. By default, tool calls can interrupt idle actions. The reverse direction has its own switch and starts off. Turn both off to let the current action finish, or turn both on to let a new action take over. Thinking never interrupts an idle action. DragonGirl blinks naturally while reading, and task results can interrupt a book preview.

Open **Expressions** or **Actions** in the context or tray menu to try a face or a gesture. **Prayer Coding** also shows a prayer in a bubble and a ripple across the Codex window. Click the companion or bubble to stop.

The reading animation includes these fonts and their licenses. [Ma Shan Zheng](../../assets/characters/reading/mashanzheng-OFL.txt) · [Caveat](../../assets/characters/reading/caveat-OFL.txt)
