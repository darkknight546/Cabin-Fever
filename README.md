# Cabin Fever

A Meta Quest 3 VR horror game with Gorilla Tag–style arm movement.

**The playable version is the WebXR build in `web/`**: open it in the Quest browser and press
Enter VR. Run it locally with any static server from `web/` (for example
`npx serve web`), and run its tests with `cd web && npm install && npm test`.
It has a lobby, a full night in the cabin (dusk, nightfall, midnight, deep night, sunrise),
boards, hammer and nails, doors you hold shut, Hollows that sneak tree to tree to attack the
cabin, and the Stilt, which hunts anyone who strays into the woods.

The Unity project below was the first movement prototype and is kept for reference.

## How you move

There are no thumbsticks. Your hands can't pass through anything, so:

- **Hand on a surface sticks to it.** Move the controller further and your *body* moves instead.
- **Push down** on the floor to rise; **drag your hands backwards** to go forwards.
- **Let go mid-push** and you keep that speed, which is how you jump. Faster swings jump further.
- **Grab walls and pillars** to hang on and climb.
- With no hand touching anything you're in the air and gravity takes over.

Your real head can't walk through walls either; the world pushes you back instead.

## Getting it running

1. Install **Unity 6 LTS** (6000.0.x) from Unity Hub with **Android Build Support**
   (tick OpenJDK and Android SDK & NDK Tools too).
2. In Unity Hub choose **Add → Add project from disk** and pick this folder. If Hub asks
   which version, choose your Unity 6 install. The first open takes a few minutes while
   Unity creates its project files.
3. **Edit → Project Settings → XR Plug-in Management** and click **Install XR Plugin Management**. Then:
   - **Android tab:** tick **OpenXR**, then tick **Meta Quest feature group**.
   - **Windows tab:** tick **OpenXR** (lets you test over Quest Link without building).
   - Under **XR Plug-in Management → OpenXR**, on both tabs, add **Oculus Touch Controller Profile**
     to *Enabled Interaction Profiles*. Fix anything the yellow/red *Project Validation* list shows.
4. Menu **Cabin Fever → Apply Quest 3 Player Settings**.
5. Menu **Cabin Fever → Build Movement Test Scene**. This creates
   `Assets/CabinFever/Scenes/MovementTest.unity` and opens it.

### Fastest way to try it: Quest Link

Connect the Quest 3 to your PC with Link (cable or Air Link), then press **Play** in Unity.

### Building to the headset

Turn on developer mode for the headset in the Meta Horizon phone app, plug it in by USB,
then **File → Build Profiles → Android → Switch Platform**, and **Build And Run**.

## Tuning the feel

Select **Player** in the scene. Everything under *Settings* on the **Gorilla Player**
component can be changed while playing:

| Setting | What it does |
| --- | --- |
| Max Arm Length | How far hands can reach from the head |
| Jump Multiplier / Max Jump Speed | How much a push launches you, and the cap |
| Velocity History Size | Frames averaged for launch speed (higher = smoother, less snappy) |
| Release Distance | How far you pull off a surface before the hand lets go |
| Max Stretch | How far the controller can drift from a stuck hand before it lets go |
| Head Radius / Hand Radius | Size of the collision spheres |

Changes made in Play mode reset when you stop, so note down values you like.

## Layout

- `Assets/CabinFever/Scripts/Locomotion/` holds the movement maths. It is plain C# with no
  Unity components, so it can be unit-tested.
- `Assets/CabinFever/Scripts/Player/GorillaPlayer.cs` reads the headset and controllers and
  moves the rig, camera and hand spheres.
- `Assets/CabinFever/Editor/` holds the menu items that build the test scene and apply Quest settings.
- `Tests/ArmLocomotion.Tests/` holds unit tests for the movement. Run them with `dotnet test Tests/ArmLocomotion.Tests`.
