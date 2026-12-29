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
- **Each player** sends 20 times a second (`codec.js`): their head and hands, what they hold, the
  doors they push shut and how hard, how loud they are and how they sound, what is left in their
  flashlight, how far they have the generator's lever or one of the cabin's workings (the stove's door, the
  freezer's lid, the trapdoor, the pulley's rope), and where the line of their fishing rod ends. They ask the host to
  change the world: grab, release, nail, draw a nail, hit a monster, start the generator, swing a
  door, work a bolt, send the current through a lock, call for their own hammer or flashlight, set
  off the big flashlight, open a crate, land a fish, start a night, skip a phase. Your own hands act at once on
  your own headset, and the host confirms (a bolted or boarded door on the host's game won't swing open).
- **The host** sends a world snapshot 10 times a second: items, the clock, power, boards, nails,
  doors, the switches beside them, the workings, the fish on the pulley's tray, whose hammer and flashlight is whose, open
  crates, who is dead, and the creatures (`sync.js`, `cabin-sync.js`). With the power goes how often it is still to fail
  that night and how soon (`ou`), so that whoever has to take the night over doesn't start counting afresh. It also sends its
  sounds (one that comes from a creature follows that creature on every headset), banners, fades and
  haptic hits. Footsteps and murmurs are worked out on each headset, from where that player is. So is what
  a monster on its way up to the roof holds on to with its hands and feet, from where on the wall it is
  (`game/climb.js`).
- **What lives in the attic** (`game/spiders.js`) is in every headset. The host says whether they have been fed, what
  they are all at (asleep, stirring, coming down, holding the house, going home) and for how long, where each of the
  eight big ones is, and how much the small ones are all over whom (`sp` in the snapshot). The 180 small ones aren't
  sent: each headset lets its own run about, after the same people, so they aren't in the same places for everyone.
  Every sound they make is worked out on each headset too. A guest's hammer on a big one is a monster hit like any other (`hm`, counted on
  after the creatures), and a swing through the small ones is `level.swat` (`sw`).
- **The lake** is every headset's own: your breath, what you hear and what gets you by the ankle, and the things out in the
  mist, which only you see. Fishing runs on the headset of whoever holds the rod. The others move that rod's float, line
  and catch after what its game says, and make their own sounds of it (all of `LAKE_SOUNDS`). But the fish are the
  host's, a fixed stock of them among `level.items`: a guest who hooks one is told which it is a moment later.
  Anyone can take what hangs from somebody's hook.
- **Eyes.** `tone.js` listens to your own microphone, on your own headset, and makes a mood of how
  loud, high and lively you are. Only the mood goes out, for your avatar's eyes. A hammer that hits
  another player does nothing but give them hurt eyes, on every headset.
- **Dead until morning.** Whoever a monster catches is in the host's `director.out` until sunrise. The
  monsters ignore them, the host refuses what they ask for, and nobody alive sees or hears them. The
  dead see each other, and hear each other close by wherever they are (`remote-players.js`). Each
  headset sees to its own player (`CabinLevel._yourself`): out of everyone's way, able to look on,
  touching nothing. The night is lost when nobody is left.
- **Voice.** Voice is proximity chat. Each voice plays from that player's head through HRTF 3D
  audio, is muffled through walls and fades out past 15 to 27 m (`voice.js`, `occlusion.js`).
  Each headset keeps up to 6 short clips per speaker, in memory only, and none of what the dead say. At
  midnight and deep night something round the cabin replays them: the director says when and from where
  (`Director.voiceSpot`), and `ctx.net.mimic(at)` whose, for everyone. Players can mute each other on
  the room board; your own mic is on the board and in the Y menu.

## Hooks into the game

- `main.js` calls `ctx.net.beforeUpdate()` and `ctx.net.afterUpdate()` around the player and
  level updates. `ctx.startMatch`, `ctx.goLobby`, `ctx.carryOn` and `ctx.skipPhase` are routed through the host
  (carrying on starts from the host's saved night; level options carry the night number `n` and `s`, the
  seed for where the supply crates are).
- `ctx.net.allHeads()` returns every player's head in the level, as `[{id, pos, dir, me}]`. The
  director hands the living ones (`director.living()`) to the creatures: anyone looking freezes a
  Hollow, each creature reacts to the nearest player, and the Stilt follows whoever strayed farthest.
- `ctx.net.privately(fn)`: sounds, banners and fades inside `fn` are for this headset alone.
- `ctx.net.teach(id, lesson)`: one player should be told how to do this now. Their own headset has the words, and
  knows whether they've done it before (`CabinLevel.teach`, `game/lessons.js`).
- `ctx.net.doorShove(id)`: how hard the other players push that door shut, together.
  `ctx.net.leverPull()`: how far one of them has the generator's lever down. `ctx.net.torchOf(id)`: what is
  left in their flashlight. `ctx.net.rodsOut()`: the lines that other players have out (`Fishing.mine` in `game/rod.js`).
- `level.workings` lists what else there is to move by hand (the stove's door, the freezer's lid, the trapdoor, the pulley). Each has
  `open`, how far it is; `mine`, the same while you are moving it yourself and null when you aren't; and
  `settle(open)`, for what the host's game says, which it heeds only once nobody has touched it for a while.
  `ctx.net.working(i)` is how far another player has the i-th of them just now (null: nobody has it).
- The cabin calls `level.onDoorMoved(entrance)` when your own hand or head swings a door, and
  `level.onLockToggled(entrance, on)` when you work a bolt; on a guest's headset these are sent
  to the host (`dm`, `lk`). What else your hands do goes the same way: `level.fireFlash` (`fl`),
  `fireSwitch` (`zp`), `openCrate` (`ct`), `summon` for your hammer or flashlight (`sm`), a nail in (`n`)
  or out (`pr`), a monster hit (`hm`), a swing through the small spiders (`sw`), a player hit (`hp`), the generator started (`b`), the knock of
  something that landed or was struck (`kn`), a fish on your hook (`hookFish`, `fh`) and drowning at night (`drown`, `dr`).
- On clients, `level.mirror` (a `CabinMirror`) replaces the cabin's own update.
- A level can set `roomBoardSpot` (a `Vector3`) to place the room board. Otherwise it stands
  beside the spawn point, facing it.
- Other players are drawn with `PlayerAvatar` from `src/avatar.js`, the same cloaked figure you see
  of yourself in the mirror. There is no other player model.
- `ctx.voice.localVoice()` returns how loud your own mic is (0 to 1) and how you sound, for the eyes of
  your figure in the mirror.

## Testing

- `npm test` runs the unit tests. Those of the network (`test/net.test.js`) use one in memory. Those that
  need the real cabin and a pair of hands (`test/cabin.test.js`) build it with `test/whole.js`, which takes
  half a second and needs no browser. `test/together.test.js` puts two of those in one room.
- `npm run e2e` runs three real Chromium players against a relay on this machine, with fake
  microphones. It needs Playwright.
- `npm run vendor` rebuilds `vendor/trystero.js` after a Trystero upgrade. When the network code
  changes in a way older copies can't understand, bump `PROTOCOL` in `session.js` and `APP_ID` in
  `transport-p2p.js`.
