using System.Collections.Generic;
using CabinFever.Locomotion;
using UnityEngine;
using Xunit;

namespace CabinFever.Tests
{
    /// <summary>A world made of solid half-spaces (a floor, walls), swept analytically.</summary>
    public class PlaneWorld : IWorldCollision
    {
        // Each plane: points with Dot(normal, p) < offset are solid.
        private readonly List<(Vector3 normal, float offset)> _planes = new List<(Vector3, float)>();

        public PlaneWorld AddFloor(float height = 0f) { _planes.Add((Vector3.up, height)); return this; }

        /// <summary>A wall whose face points along -Z, at z = position; everything beyond is solid.</summary>
        public PlaneWorld AddWallAhead(float z) { _planes.Add((new Vector3(0, 0, -1), -z)); return this; }

        public bool SphereCast(Vector3 origin, float radius, Vector3 direction, float maxDistance,
                               out float hitDistance, out Vector3 hitNormal)
        {
            hitDistance = float.MaxValue;
            hitNormal = Vector3.zero;
            foreach (var (n, d) in _planes)
            {
                float approach = -Vector3.Dot(direction, n);
                if (approach <= 1e-6f) continue; // moving parallel or away
                float gap = Vector3.Dot(n, origin) - d - radius;
                float t = gap < 0f ? 0f : gap / approach;
                if (t <= maxDistance && t < hitDistance) { hitDistance = t; hitNormal = n; }
            }
            return hitDistance <= maxDistance;
        }
    }

    public class ArmLocomotionTests
    {
        private const float Dt = 1f / 72f; // Quest 3 default refresh rate
        private static readonly Vector3 Head = new Vector3(0, 1.6f, 0);
        private static readonly Vector3 HandsUp = new Vector3(0, 2.0f, 0.2f);

        private static void Near(float expected, float actual, float tolerance = 0.005f) =>
            Assert.InRange(actual, expected - tolerance, expected + tolerance);

        private static Vector3 L(float x, float y, float z) => new Vector3(-0.3f + x, y, z);
        private static Vector3 R(float x, float y, float z) => new Vector3(0.3f + x, y, z);

        private static ArmLocomotion Make(PlaneWorld world, float startHeight) =>
            new ArmLocomotion(world, new ArmLocomotionSettings(), new Vector3(0, startHeight, 0));

        private const float RestY = 0.7f; // real hand height while resting on the floor

        /// <summary>Puts the player standing on their hands: real hands at 0.7 m, floor below them.</summary>
        private static ArmLocomotion StandingOnHands(PlaneWorld world)
        {
            var loco = Make(world, 0.5f);
            for (int i = 0; i < 200; i++) loco.Step(Dt, Head, L(0, RestY, 0.3f), R(0, RestY, 0.3f));
            Assert.True(loco.LeftHand.IsTouching && loco.RightHand.IsTouching);
            return loco;
        }

        [Fact]
        public void FallsUnderGravityWhenNothingIsTouched()
        {
            var loco = Make(new PlaneWorld(), 10f);
            for (int i = 0; i < 72; i++) loco.Step(Dt, Head, HandsUp, HandsUp);
            Assert.InRange(loco.RootPosition.y, 10f - 5.5f, 10f - 4.0f); // ~4.9 m after one second
            Assert.True(loco.Velocity.y < -9f);
        }

        [Fact]
        public void HandsUpLandsOnHeadWithoutFallingThroughFloor()
        {
            var settings = new ArmLocomotionSettings();
            var loco = Make(new PlaneWorld().AddFloor(), 3f);
            for (int i = 0; i < 300; i++) loco.Step(Dt, Head, Head + new Vector3(0, 0.5f, 0), Head + new Vector3(0, 0.5f, 0));
            float headY = loco.RootPosition.y + Head.y;
            Assert.InRange(headY, settings.headRadius, settings.headRadius + 0.02f);
            Assert.InRange(loco.Velocity.y, -0.5f, 0.01f);
        }

        [Fact]
        public void HandsCatchTheFloorAndHoldTheBodyUp()
        {
            var loco = StandingOnHands(new PlaneWorld().AddFloor());
            // Hand centres rest on the floor, so the rig sits a hand radius above where the
            // real hands would otherwise be: floor(0) + 0.05 - 0.7 = -0.65.
            Assert.InRange(loco.RootPosition.y, -0.66f, -0.64f);
            Assert.Equal(0f, loco.Velocity.magnitude, 3);
        }

        [Fact]
        public void PushingDownOnTheFloorRaisesTheBody()
        {
            var loco = StandingOnHands(new PlaneWorld().AddFloor());
            float before = loco.RootPosition.y;
            // Slowly press both hands 0.3 m further down (real arms moving down).
            for (int i = 1; i <= 60; i++)
            {
                float y = RestY - 0.3f * i / 60f;
                loco.Step(Dt, Head, L(0, y, 0.3f), R(0, y, 0.3f));
            }
            Near(before + 0.3f, loco.RootPosition.y);
            Assert.True(loco.IsGripping);
        }

        [Fact]
        public void DraggingHandsBackwardsMovesTheBodyForwards()
        {
            var loco = StandingOnHands(new PlaneWorld().AddFloor());
            float startZ = loco.RootPosition.z;
            for (int i = 1; i <= 30; i++)
            {
                // Pressing slightly into the floor while sweeping back keeps the grip.
                float z = 0.3f - 0.5f * i / 30f;
                loco.Step(Dt, Head, L(0, RestY - 0.01f, z), R(0, RestY - 0.01f, z));
            }
            Near(startZ + 0.5f, loco.RootPosition.z);
        }

        [Fact]
        public void LiftingTheHandsLetsGoOfTheFloor()
        {
            var loco = StandingOnHands(new PlaneWorld().AddFloor());
            loco.Step(Dt, Head, L(0, RestY + 0.1f, 0.3f), R(0, RestY + 0.1f, 0.3f));
            Assert.False(loco.LeftHand.IsTouching);
            Assert.False(loco.RightHand.IsTouching);
        }

        [Fact]
        public void FastPushThenReleaseLaunchesYouUpwards()
        {
            var settings = new ArmLocomotionSettings();
            var loco = StandingOnHands(new PlaneWorld().AddFloor());
            float groundRoot = loco.RootPosition.y;

            // Shove both hands down 0.4 m in 0.1 s (4 m/s), then snap them up and away.
            int pushFrames = 7;
            for (int i = 1; i <= pushFrames; i++)
            {
                float y = RestY - 0.4f * i / pushFrames;
                loco.Step(Dt, Head, L(0, y, 0.3f), R(0, y, 0.3f));
            }
            loco.Step(Dt, Head, HandsUp, HandsUp);

            Assert.False(loco.IsGripping);
            Assert.True(loco.Velocity.y > 3f, $"launch speed was {loco.Velocity.y}");
            Assert.True(loco.Velocity.magnitude <= settings.maxJumpSpeed + 1e-3f);

            // Fly up, then come back down onto the floor.
            float peak = loco.RootPosition.y;
            for (int i = 0; i < 300; i++)
            {
                loco.Step(Dt, Head, HandsUp, HandsUp);
                peak = Mathf.Max(peak, loco.RootPosition.y);
            }
            Assert.True(peak > groundRoot + 0.8f, $"peak {peak} vs ground {groundRoot}");
            Assert.True(loco.RootPosition.y + Head.y < 0.2f, "should land again");
        }

        [Fact]
        public void HoldingStillThenLettingGoJustDrops()
        {
            var loco = StandingOnHands(new PlaneWorld().AddFloor());
            loco.Step(Dt, Head, HandsUp, HandsUp);
            Assert.True(loco.Velocity.magnitude < 0.1f);
        }

        [Fact]
        public void WalkingYourRealHeadIntoAWallIsBlocked()
        {
            var settings = new ArmLocomotionSettings();
            var loco = Make(new PlaneWorld().AddWallAhead(1f), 0f);
            loco.Settings.gravity = Vector3.zero;
            for (int i = 0; i <= 100; i++)
            {
                var head = new Vector3(0, 1.6f, 2f * i / 100f); // walk 2 m forward in real life
                loco.Step(Dt, head, HandsUp, HandsUp);
            }
            Assert.True(loco.HeadPosition.z <= 1f - settings.headRadius + 0.01f,
                        $"head reached z={loco.HeadPosition.z}");
        }

        [Fact]
        public void HandsCannotReachFurtherThanArmLength()
        {
            var loco = Make(new PlaneWorld(), 0f);
            loco.Settings.gravity = Vector3.zero;
            loco.Step(Dt, Head, new Vector3(0, 1.6f, 5f), HandsUp);
            loco.Step(Dt, Head, new Vector3(0, 1.6f, 5f), HandsUp);
            float reach = (loco.LeftHand.Position - loco.HeadPosition).magnitude;
            Assert.Equal(loco.Settings.maxArmLength, reach, 3);
        }

        [Fact]
        public void YouCanHangOnAWallWithOneHand()
        {
            var loco = Make(new PlaneWorld().AddWallAhead(0.6f), 5f);
            var wallHand = new Vector3(-0.3f, 1.6f, 0.7f); // left hand reaching into the wall
            loco.Step(Dt, Head, new Vector3(-0.3f, 1.6f, 0.3f), HandsUp); // hand starts in front of the wall
            for (int i = 0; i < 144; i++) loco.Step(Dt, Head, wallHand, HandsUp);
            Assert.True(loco.LeftHand.IsTouching);
            float y = loco.RootPosition.y;
            for (int i = 0; i < 72; i++) loco.Step(Dt, Head, wallHand, HandsUp);
            Assert.Equal(y, loco.RootPosition.y, 3);
        }
    }
}
