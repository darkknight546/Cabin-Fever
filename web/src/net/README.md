# Multiplayer (src/net)

Up to 8 players share the camp and the night. There is no game server: headsets connect
straight to each other over WebRTC (Trystero, `vendor/trystero.js`, MIT). To find each other they
post encrypted connection offers on free public Nostr relays. That needs no accounts and costs
nothing. It only works on the game's own website, because the Claude artifact preview blocks
the microphone and connections to other players.

## How a session works

- **Rooms.** Each copy of the game opens its own room with a 4-digit code at start-up. The code
  is kept in `localStorage`. Friends join by typing that code on the room board at the camp or
  in the menu, or by opening `?room=1234`. If strangers are already using your saved code, you
  move to a fresh one before your voice is sent (`multiplayer.js`).
- **Host.** Whoever has been in the room longest runs the real game. Everyone else mirrors it.
  If the host leaves or their headset freezes, the next player takes over mid-night
  (`session.js`, `sync.js`).
- **Each player** sends their head, hands, held items, held doors and voice level 20 times a
  second (`codec.js`). They ask the host to change the world: grab, release, nail, hit a
  monster, start the generator, swing a door, work a bolt, call for their own hammer, set off the big
  flashlight, open a crate, start a night, skip a phase. Your own hands act at once on your own
  headset, and the host confirms (a bolted or boarded door on the host's game won't swing open).
- **The host** sends a world snapshot 10 times a second: items, the clock, power, boards, nails,
  doors, whose hammer is whose, open crates, who is dead, creatures and the fake teammate (`sync.js`,
  `cabin-sync.js`). It also sends its sounds, banners, fades and haptic hits. Footsteps and murmurs
  are worked out on each headset, from where that player is.
- **Dead until morning.** Whoever a monster catches is in the host's `director.out` until sunrise. The
  monsters ignore them, the host refuses what they ask for, and nobody sees their figure, but their
  voice still carries. Each headset sees to its own player (`CabinLevel._yourself`): out of everyone's
  way, able to look on, touching nothing. The night is lost when nobody is left.
- **Voice.** Voice is proximity chat. Each voice plays from that player's head through HRTF 3D
  audio, is muffled through walls and fades out past 15 to 27 m (`voice.js`, `occlusion.js`).
  Each headset keeps up to 6 short clips per speaker, in memory only. At midnight and deep night
  the creature replays them from outside, and the fake teammate calls out in a real player's
  voice. Players can mute each other on the room board; your own mic is on the board and in the Y menu.

## Hooks into the game

- `main.js` calls `ctx.net.beforeUpdate()` and `ctx.net.afterUpdate()` around the player and
  level updates. `ctx.startMatch`, `ctx.goLobby`, `ctx.carryOn` and `ctx.skipPhase` are routed through the host
  (carrying on starts from the host's saved night; level options carry the night number `n` and `s`, the
  seed for where the supply crates are).
- `ctx.net.allHeads()` returns every player's head in the level, as `[{id, pos, dir, me}]`. The
  director hands the living ones (`director.living()`) to the creatures: anyone looking freezes a
  Hollow, each creature reacts to the nearest player, and the Stilt follows whoever strayed farthest.
- `ctx.net.privately(fn)`: sounds, banners and fades inside `fn` are for this headset alone.
- `ctx.net.doorHeld(id)`: another player's hand is holding that door.
- The cabin calls `level.onDoorMoved(entrance)` when your own hand or head swings a door, and
  `level.onLockToggled(entrance, on)` when you work a bolt; on a guest's headset these are sent
  to the host (`dm`, `lk`). `level.fireFlash`, `openCrate` and `summonHammer` are wrapped the same way
  (`fl`, `ct`, `sh`).
- On clients, `level.mirror` (a `CabinMirror`) replaces the cabin's own update.
- A level can set `roomBoardSpot` (a `Vector3`) to place the room board. Otherwise it stands
  beside the spawn point, facing it.
- Other players are drawn with `PlayerAvatar` from `src/avatar.js`, the same cloaked figure you see
  of yourself in the mirror. There is no other player model.
- `ctx.voice.localLevel()` returns 0 to 1 for your own mic, for the avatar's eyes.

## Testing

- `npm test` runs the unit tests in `test/net.test.js`, with an in-memory network.
- `npm run e2e` runs three real Chromium players against a relay on this machine, with fake
  microphones. It needs Playwright.
- `npm run vendor` rebuilds `vendor/trystero.js` after a Trystero upgrade. When the network code
  changes in a way older copies can't understand, bump `PROTOCOL` in `session.js` and `APP_ID` in
  `transport-p2p.js`.
