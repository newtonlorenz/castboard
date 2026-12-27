# A Spotify remote for a small touchscreen

Tap the Spotify tile to see the song, artist and speaker. Choose **Playlists**, use the arrows to browse, then check the playlist and room before pressing **Play**. **Cancel** returns to the same page. Playback stays on the Spotify Connect speaker.

## Try it without an account

From the repository root with Node.js 22 or newer, run `npm run demo:spotify`. Open the loopback address printed in the terminal. The demo uses a temporary copy of the [sample dashboard](../examples/embedded/spotify.config.json) and eight synthetic playlists. It makes no sound and needs no package install, speaker or Spotify credentials. Press Ctrl+C to stop.

Try pausing the song, turning the volume up once, then choosing **Dinner with Friends** on the second page. After confirmation, the tile should show **A Place at the Table**. The song and controls are simulated.

### Practice reconnecting

Run `npm run demo:spotify -- --recovery`. **Link account** is a simulation. Tap the tile, then **Check again** to simulate signing in. You should see **Speaker not found**. Close the remote to see **Room not found** on the home tile. Reopen it and tap **Check again** to bring back **A New Morning**. This exercise never signs in, sends playback commands or changes your saved layouts. Reload the page to start over.

On a connected installation, **Check again** reads the actual speaker status after you correct the problem. It cannot grant access, select a room or start playback. In native mode the next display refresh checks automatically.

## Connect a Sonos room

1. **Check the room in Spotify.** Use the Spotify app to select your [Sonos speaker](https://support.sonos.com/en-us/services/spotify) and start a song. Note the exact, unique name under Devices. The example uses `Living Room`. You need Spotify Premium and a [developer application with playback access](https://developer.spotify.com/personal/documentation/web-api/tutorials/control-playback). Spotify's [available devices API](https://developer.spotify.com/personal/documentation/web-api/reference/get-a-users-available-devices) may omit or restrict some speakers even when the Spotify app lists them.
2. **Authorize the Castboard server.** Register `http://127.0.0.1:49651/callback` as the app's redirect URI. Set both variables below in the environment of the login command and the Castboard server. Use an absolute private directory outside the checkout. Open the consent link on the same computer within five minutes.

   ```sh
   export CASTBOARD_ACCOUNT_DIR="$HOME/.config/castboard/accounts"
   export CASTBOARD_SPOTIFY_CLIENT_ID="your-client-id"
   npm run account -- spotify-control
   ```

   Castboard requests `user-read-playback-state`, `user-modify-playback-state` and `playlist-read-private` using PKCE. The Metrics connector's read-only `spotify` login stays separate. Keep the refresh token file private. It is stored unencrypted in `spotify-control.json` with owner-only permissions. The ESP32 uses its existing Castboard display key.
3. **Configure the tile.** In **Plugins**, add or edit **Spotify Player**. Select **Spotify Connect · one speaker**, enter the speaker name and choose **Touch remote** for **Player layout**. Enable **Show playback controls**, save and test the connection. Testing reads the player without changing playback. Add the plugin to the dashboard. Leave **On tap** empty, use the plugin's own source and keep the visual display mode. A tile about 180 × 76 pixels fits the sample screen.
4. **Grant access to the intended display.** In [Displays](embedded-displays.md#2-register-the-receiver), assign that dashboard to your ESP32. Turn on **Enable touch and navigation** and **Allow plugin actions**. The latter enables other action-capable sources assigned to this display too. Review the reachable dashboards first. Keep other displays view-only unless they need controls.
5. **Verify on the device.** Check the room name and track against Spotify. Open a playlist and cancel. When ready, try Pause and Play. Check that the intended speaker responds. On a shared network, protect the server and display credentials as described in the [embedded display guide](embedded-displays.md).

For a file-based setup, add this entry under `plugins` and reference `living-music` in the panel. Keep OAuth credentials out of dashboard JSON.

```json
{
  "living-music": {
    "type": "spotify",
    "provider": "spotify-connect",
    "deviceName": "Living Room",
    "view": "remote",
    "showControls": true,
    "refreshSeconds": 10
  }
}
```

## How the two display modes work

| Mode | On a 320 × 240 display |
| --- | --- |
| Image | Full-screen player with track progress, transport, shuffle, repeat and volume. Three playlists per page. Requires the [frame renderer](embedded-displays.md#3-optional-image-renderer). |
| Native | Text and buttons using the existing ESP32 receiver. Tap **Sound** for volume, shuffle and repeat. Two playlists per page. Native screens below 240 × 216 keep the tile read-only. |

Studio previews cannot control playback. Real Connect data requires a registered device or an assigned, paired browser session with `CASTBOARD_PRIVATE_DISPLAYS=1`. The latter setting affects all browser dashboards. Embedded receivers already authenticate with their own keys. Only displays with touch and action access can browse playlists. Browser grants can further restrict browser sessions.

## If playback stops responding

- **Select this speaker** or **Speaker not found**. Select the room and play something in Spotify. Check the spelling and capitalization of the speaker name. If the device remains unavailable or restricted, use the Spotify or Sonos app. Castboard never transfers playback to another room or defaults to the current player.
- **Volume controls missing**. Adjust volume in Sonos when Spotify does not report volume support. Available commands depend on the speaker and current playback.
- **Old playlist selection**. Reopen Playlists to refresh the list. Castboard fetches pages on demand, caches up to eight pages for five minutes and accepts only recently listed playlist IDs.
- **Command unconfirmed**. Check Spotify before trying again. A timeout can occur after Spotify has already applied a command. Castboard does not automatically replay the command.
- **Disconnect**. Stop the consuming server, run `npm run account -- spotify-control forget`, revoke the app grant in Spotify and restart Castboard.
