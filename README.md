# IINA Clip Maker

IINA Clip Maker is a player-scoped IINA plugin for creating short MP4 clips from local media. It supports two workflows:

- Mark an in/out range while watching.
- Draft a clip from the last N seconds.

The plugin includes a `Clips` sidebar for trimming, frame nudging, exporting, and opening recent exports.

## Requirements

- macOS with IINA.
- FFmpeg available to IINA.
- For burned-in subtitles, FFmpeg must include the `subtitles` filter/libass support.

Check the active FFmpeg binary:

```sh
/opt/homebrew/bin/ffmpeg -hide_banner -filters | rg subtitles
```

If this prints a `subtitles` filter, subtitle burn-in is supported. The Homebrew `ffmpeg-full` package provides this on this machine.

## Development Install

Link this folder as a development plugin:

```sh
/Applications/IINA.app/Contents/MacOS/iina-plugin link /Users/heeka/dev/clip
```

Then fully quit and reopen IINA.

To unlink it:

```sh
/Applications/IINA.app/Contents/MacOS/iina-plugin unlink /Users/heeka/dev/clip
```

## Usage

Open a local media file in IINA, then use the `Clips` sidebar or the plugin menu.

Default shortcuts:

- `Option+C`: set In on first press, set Out on second press, then open/focus the editor.
- `Option+X`: draft the last N seconds.
- `Option+R`: reset the current draft.

IINA preferences use `Alt` in shortcut text. On macOS, that means the Option key.

Menu commands are under:

```text
Plugins > Clip Maker
```

The sidebar provides:

- `Set In` and `Set Out` buttons.
- Draggable in/out handles.
- `-` and `+` frame nudges for each mark.
- Last-N-seconds draft control.
- `Save MP4`, `Reset`, and `Reveal`.
- Recent exports list.

Dragging or nudging a mark pauses playback and seeks IINA to the exact mark so the current frame is visible in the player.

## Export Output

Default output folder:

```text
~/Movies/IINA Clips
```

On this machine:

```text
/Users/heeka/Movies/IINA Clips
```

Default filename template:

```text
{title} {start}-{end}.mp4
```

If a file already exists, the plugin adds a numeric suffix.

## Preferences

The plugin preferences page includes:

- FFmpeg path, default `ffmpeg`.
- Output folder, default `~/Movies/IINA Clips`.
- Quick clip duration, default `30` seconds.
- Filename template.
- CRF, default `18`.
- x264 preset, default `veryfast`.
- Shortcut strings.

If IINA cannot find the right FFmpeg from its GUI environment, set the FFmpeg path explicitly:

```text
/opt/homebrew/bin/ffmpeg
```

## Subtitle Behavior

Clip Maker burns the active subtitle track into the exported MP4.

Supported subtitle cases:

- External subtitle file selected in IINA.
- Embedded active subtitle stream when FFmpeg can resolve it.
- No active subtitles: the plugin exports video/audio and warns that no subtitles were present.

If export fails with a message saying FFmpeg cannot burn subtitles, select an FFmpeg build with libass/subtitles support or disable subtitles before exporting.

## Limitations

- v1 exports local files only.
- Network media is rejected.
- Only one export runs at a time.
- Selectable subtitle tracks in the output are out of scope; subtitles are burned into the video.
- Clips shorter than `0.15` seconds are rejected.

## Project Structure

```text
Info.json              Plugin manifest
src/index.js           Main player-scoped controller
src/global.js          Global entry stub
pref.html              Plugin preferences page
ui/sidebar/            Clip editor sidebar
ui/overlay/            Transient HUD
ui/window/             Unused template window files
```

## Troubleshooting

If shortcuts work but the sidebar does not update, fully quit and reopen IINA. The sidebar has a small status line at the bottom that should say `Connected to IINA` or `State received: ...`.

If `Option+C` opens a menu instead of marking, restart IINA so stale menu accelerators are cleared.

If export fails with `No such filter: 'subtitles'`, the selected FFmpeg lacks libass/subtitles support:

```sh
/path/to/ffmpeg -hide_banner -filters | rg subtitles
```

If export works without subtitles but fails with subtitles, check the FFmpeg path in plugin preferences.
