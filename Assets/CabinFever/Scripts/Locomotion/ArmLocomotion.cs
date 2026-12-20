using UnityEngine;

namespace CabinFever.Locomotion
{
    /// <summary>
    /// Arm-based ("gorilla") locomotion with no legs and no thumbstick.
    ///
    /// The idea: your hands can't go through the world. When a hand touches a surface it
    /// sticks there, and moving the controller further moves your BODY the opposite way
    /// instead. Push down on the floor and you rise; drag your hand backwards along the
    /// ground and you slide forwards; let go mid-push and you keep that speed (a jump).
    /// While no hand is touching anything you are airborne and gravity pulls you down.
    ///
    /// This class is plain C#: it knows nothing about MonoBehaviours or XR. Each frame you
    /// hand it the head and controller positions from the headset (in tracking space) and
    /// it works out where the player rig should be and where each hand should be drawn.
    /// The rig is assumed not to rotate (turning is done by physically turning around).
    /// </summary>
    public class ArmLocomotion
    {
        public class Hand
        {
            /// <summary>World position where the hand should be drawn.</summary>
            public Vector3 Position;
            /// <summary>True while the hand is stuck to a surface.</summary>
            public bool IsTouching;
            /// <summary>Normal of the surface being touched (valid while IsTouching).</summary>
            public Vector3 SurfaceNormal;
            /// <summary>True only on the frame the hand first touches something.</summary>
            public bool TouchedThisFrame;
            internal bool Initialised;
        }

        public ArmLocomotionSettings Settings { get; }
        public IWorldCollision World { get; }

        /// <summary>World position of the tracking-space origin (the player rig).</summary>
        public Vector3 RootPosition { get; private set; }
        /// <summary>Current body velocity. Zero while gripping a surface.</summary>
        public Vector3 Velocity { get; private set; }

        public Hand LeftHand { get; } = new Hand();
        public Hand RightHand { get; } = new Hand();

        public bool IsGripping => LeftHand.IsTouching || RightHand.IsTouching;
        public Vector3 HeadPosition => _lastHeadWorld;

        private readonly Vector3[] _velocityHistory;
        private int _historyCount;
        private int _historyIndex;
        private Vector3 _lastHeadWorld;
        private bool _headInitialised;

        public ArmLocomotion(IWorldCollision world, ArmLocomotionSettings settings, Vector3 startRootPosition)
        {
            World = world;
            Settings = settings ?? new ArmLocomotionSettings();
            RootPosition = startRootPosition;
            _velocityHistory = new Vector3[Mathf.Max(1, Settings.velocityHistorySize)];
        }

        /// <summary>Instantly move the player somewhere, dropping all momentum and grips.</summary>
        public void Teleport(Vector3 rootPosition)
        {
            RootPosition = rootPosition;
            Velocity = Vector3.zero;
            _historyCount = 0;
            _headInitialised = false;
            LeftHand.Initialised = RightHand.Initialised = false;
            LeftHand.IsTouching = RightHand.IsTouching = false;
        }

        /// <summary>Advance one frame. Positions are in tracking space (relative to the rig).</summary>
        public void Step(float deltaTime, Vector3 headLocal, Vector3 leftHandLocal, Vector3 rightHandLocal)
        {
            float dt = Mathf.Min(deltaTime, Settings.maxDeltaTime);
            if (dt <= 0f) return;

            Vector3 rootAtStart = RootPosition;
            bool wasGripping = IsGripping;
            LeftHand.TouchedThisFrame = RightHand.TouchedThisFrame = false;

            // 1. Your real head moving can't push your virtual head into a wall.
            ResolveHeadMovement(headLocal);

            // 2. Airborne: fall and fly with whatever speed you had.
            if (!wasGripping)
            {
                Velocity += Settings.gravity * dt;
                MoveRoot(Velocity * dt, headLocal, true);
            }

            // 3. Hands: work out how far each touching hand wants to drag the body.
            Vector3 headWorld = RootPosition + headLocal;
            Vector3 totalOffset = Vector3.zero;
            int touching = 0;
            UpdateHand(LeftHand, headWorld, RootPosition + leftHandLocal, ref totalOffset, ref touching);
            UpdateHand(RightHand, headWorld, RootPosition + rightHandLocal, ref totalOffset, ref touching);

            // 4. Move the body so the controllers line up with the stuck hands.
            if (touching > 0)
            {
                MoveRoot(totalOffset / touching, headLocal, false);
                Velocity = Vector3.zero;
                PushHistory((RootPosition - rootAtStart) / dt);
            }
            else if (wasGripping)
            {
                // 5. Just let go of everything: launch with the speed of the last few frames.
                Velocity = LaunchVelocity();
                _historyCount = 0;
            }

            _lastHeadWorld = RootPosition + headLocal;
        }

        private void UpdateHand(Hand hand, Vector3 headWorld, Vector3 controllerWorld,
                                ref Vector3 totalOffset, ref int touching)
        {
            Vector3 target = ClampToArmLength(headWorld, controllerWorld);

            if (!hand.Initialised)
            {
                hand.Position = target;
                hand.Initialised = true;
                hand.IsTouching = false;
                return;
            }

            if (hand.IsTouching)
            {
                Vector3 pull = target - hand.Position;
                bool pulledAway = Vector3.Dot(pull, hand.SurfaceNormal) > Settings.releaseDistance;
                bool overStretched = pull.magnitude > Settings.maxStretch;
                if (!pulledAway && !overStretched)
                {
                    // Still holding on: the hand stays put, the body makes up the difference.
                    totalOffset += hand.Position - target;
                    touching++;
                    return;
                }
                hand.IsTouching = false;
            }

            // Free hand: sweep from where it was to where the controller is now.
            if (SweepHand(hand.Position, target, out Vector3 stopAt, out Vector3 normal))
            {
                hand.Position = stopAt;
                hand.IsTouching = true;
                hand.TouchedThisFrame = true;
                hand.SurfaceNormal = normal;
                totalOffset += stopAt - target;
                touching++;
            }
            else
            {
                hand.Position = target;
            }
        }

        private bool SweepHand(Vector3 from, Vector3 to, out Vector3 stopAt, out Vector3 normal)
        {
            Vector3 delta = to - from;
            float distance = delta.magnitude;
            stopAt = to;
            normal = Vector3.up;
            if (distance < 1e-6f) return false;

            Vector3 dir = delta / distance;
            if (World.SphereCast(from, Settings.handRadius, dir, distance + Settings.skinWidth,
                                 out float hitDistance, out normal))
            {
                stopAt = from + dir * Mathf.Max(0f, hitDistance - Settings.skinWidth);
                return true;
            }
            return false;
        }

        private Vector3 ClampToArmLength(Vector3 head, Vector3 hand)
        {
            Vector3 fromHead = hand - head;
            float length = fromHead.magnitude;
            if (length <= Settings.maxArmLength) return hand;
            return head + fromHead * (Settings.maxArmLength / length);
        }

        private void ResolveHeadMovement(Vector3 headLocal)
        {
            Vector3 headTarget = RootPosition + headLocal;
            if (!_headInitialised)
            {
                _lastHeadWorld = headTarget;
                _headInitialised = true;
                return;
            }

            Vector3 delta = headTarget - _lastHeadWorld;
            Vector3 allowed = SweepWithSlide(_lastHeadWorld, delta, Settings.headRadius, out _);
            // If the real head moved further than the virtual head may, shift the rig back.
            RootPosition += allowed - delta;
        }

        /// <summary>Move the rig by delta, stopping the head at walls and sliding along them.</summary>
        private void MoveRoot(Vector3 delta, Vector3 headLocal, bool clipVelocity)
        {
            Vector3 headWorld = RootPosition + headLocal;
            Vector3 moved = SweepWithSlide(headWorld, delta, Settings.headRadius, out Vector3 lastNormal);
            RootPosition += moved;

            if (clipVelocity && lastNormal != Vector3.zero)
            {
                float into = Vector3.Dot(Velocity, lastNormal);
                if (into < 0f) Velocity -= lastNormal * into;
            }
        }

        /// <summary>Collide-and-slide: returns how far a sphere can actually travel along delta.</summary>
        private Vector3 SweepWithSlide(Vector3 origin, Vector3 delta, float radius, out Vector3 lastNormal)
        {
            lastNormal = Vector3.zero;
            Vector3 position = origin;
            Vector3 remaining = delta;

            for (int i = 0; i < 3; i++)
            {
                float distance = remaining.magnitude;
                if (distance < 1e-6f) break;
                Vector3 dir = remaining / distance;

                if (!World.SphereCast(position, radius, dir, distance + Settings.skinWidth,
                                      out float hitDistance, out Vector3 normal))
                {
                    position += remaining;
                    break;
                }

                float travel = Mathf.Max(0f, hitDistance - Settings.skinWidth);
                position += dir * travel;
                lastNormal = normal;

                // Keep only the part of the leftover movement that runs along the surface.
                Vector3 leftover = remaining - dir * travel;
                remaining = leftover - normal * Vector3.Dot(leftover, normal);
            }

            return position - origin;
        }

        private void PushHistory(Vector3 velocity)
        {
            _velocityHistory[_historyIndex] = velocity;
            _historyIndex = (_historyIndex + 1) % _velocityHistory.Length;
            if (_historyCount < _velocityHistory.Length) _historyCount++;
        }

        private Vector3 LaunchVelocity()
        {
            if (_historyCount == 0) return Vector3.zero;

            Vector3 sum = Vector3.zero;
            for (int i = 0; i < _historyCount; i++)
            {
                int index = (_historyIndex - 1 - i + _velocityHistory.Length) % _velocityHistory.Length;
                sum += _velocityHistory[index];
            }
            Vector3 average = sum / _historyCount;

            float speed = average.magnitude;
            if (speed > Settings.minJumpSpeed) average *= Settings.jumpMultiplier;
            if (average.magnitude > Settings.maxJumpSpeed)
                average = average.normalized * Settings.maxJumpSpeed;
            return average;
        }
    }
}
