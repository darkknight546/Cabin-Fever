using System;
using UnityEngine;

namespace CabinFever.Locomotion
{
    /// <summary>Tuning values for arm-based movement. All distances are in metres.</summary>
    [Serializable]
    public class ArmLocomotionSettings
    {
        [Tooltip("Radius of the head/body collision sphere.")]
        public float headRadius = 0.15f;

        [Tooltip("Radius of each hand's collision sphere.")]
        public float handRadius = 0.05f;

        [Tooltip("Hands can never be further than this from the head.")]
        public float maxArmLength = 1.5f;

        [Tooltip("Gravity applied while no hand is touching anything.")]
        public Vector3 gravity = new Vector3(0f, -9.81f, 0f);

        [Tooltip("Speed is multiplied by this when you let go after a push (only above minJumpSpeed).")]
        public float jumpMultiplier = 1.1f;

        [Tooltip("Pushes slower than this are not boosted by jumpMultiplier.")]
        public float minJumpSpeed = 1.5f;

        [Tooltip("Hard cap on launch speed.")]
        public float maxJumpSpeed = 6.5f;

        [Tooltip("How many frames of body velocity are averaged to work out the launch speed.")]
        public int velocityHistorySize = 6;

        [Tooltip("A gripping hand lets go once the controller is pulled this far away from the surface.")]
        public float releaseDistance = 0.02f;

        [Tooltip("A gripping hand lets go if the controller gets this far from where the hand is stuck.")]
        public float maxStretch = 0.3f;

        [Tooltip("Small gap kept between spheres and surfaces so they never end up inside geometry.")]
        public float skinWidth = 0.005f;

        [Tooltip("Largest timestep simulated in one go, so a frame hitch can't fling you.")]
        public float maxDeltaTime = 1f / 30f;
    }
}
