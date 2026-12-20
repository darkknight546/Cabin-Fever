using System.Collections.Generic;
using CabinFever.Locomotion;
using UnityEngine;
using UnityEngine.XR;

namespace CabinFever.Player
{
    /// <summary>
    /// The player rig. Reads the Quest headset and controllers, feeds them to ArmLocomotion,
    /// and moves the rig, camera and hand models to match.
    ///
    /// Hierarchy (built by "Cabin Fever > Build Movement Test Scene"):
    ///   Player (this script; the tracking-space origin, never rotated)
    ///     Head (Camera)
    ///     Left Hand / Right Hand (plain spheres, no colliders)
    /// </summary>
    [DefaultExecutionOrder(-100)]
    public class GorillaPlayer : MonoBehaviour
    {
        [Header("Rig")]
        public Transform head;
        public Transform leftHand;
        public Transform rightHand;

        [Header("Movement")]
        public ArmLocomotionSettings settings = new ArmLocomotionSettings();

        [Tooltip("What the head and hands collide with.")]
        public LayerMask collisionLayers = ~0;

        [Tooltip("Where the hand sphere sits relative to the controller grip, in controller space (right hand; mirrored for the left).")]
        public Vector3 handOffset = new Vector3(0f, -0.01f, 0.03f);

        [Header("Feel")]
        [Range(0f, 1f)] public float touchHapticStrength = 0.25f;
        public float touchHapticDuration = 0.04f;

        [Header("Safety net")]
        [Tooltip("Falling below this height puts you back at the spawn point.")]
        public float respawnBelowY = -30f;

        [Header("No headset (editor testing)")]
        public float fallbackHeadHeight = 1.6f;

        public ArmLocomotion Locomotion { get; private set; }

        private Vector3 _spawnPosition;
        private Vector3 _headPos, _leftPos, _rightPos;
        private Quaternion _headRot = Quaternion.identity, _leftRot = Quaternion.identity, _rightRot = Quaternion.identity;
        private static readonly List<XRInputSubsystem> Subsystems = new List<XRInputSubsystem>();

        private void Awake()
        {
            _spawnPosition = transform.position;
            transform.rotation = Quaternion.identity; // the locomotion assumes an unrotated rig
            Locomotion = new ArmLocomotion(new PhysicsWorldCollision(collisionLayers), settings, _spawnPosition);
        }

        private void OnEnable() => Application.onBeforeRender += OnBeforeRender;
        private void OnDisable() => Application.onBeforeRender -= OnBeforeRender;

        private void Start() => UseFloorTrackingOrigin();

        private void Update()
        {
            UseFloorTrackingOrigin();
            ReadPoses();

            Vector3 rightOffset = handOffset;
            Vector3 leftOffset = new Vector3(-handOffset.x, handOffset.y, handOffset.z);
            Locomotion.Step(Time.deltaTime, _headPos,
                            _leftPos + _leftRot * leftOffset,
                            _rightPos + _rightRot * rightOffset);

            transform.position = Locomotion.RootPosition;
            ApplyHead();
            if (leftHand) leftHand.SetPositionAndRotation(Locomotion.LeftHand.Position, _leftRot);
            if (rightHand) rightHand.SetPositionAndRotation(Locomotion.RightHand.Position, _rightRot);

            if (Locomotion.LeftHand.TouchedThisFrame) Buzz(XRNode.LeftHand);
            if (Locomotion.RightHand.TouchedThisFrame) Buzz(XRNode.RightHand);

            if (transform.position.y < respawnBelowY) Respawn();
        }

        public void Respawn()
        {
            Locomotion.Teleport(_spawnPosition);
            transform.position = _spawnPosition;
        }

        // Re-read the head right before rendering so the view has the lowest possible latency.
        private void OnBeforeRender()
        {
            if (TryGetPose(XRNode.CenterEye, out Vector3 pos, out Quaternion rot))
            {
                _headPos = pos;
                _headRot = rot;
                ApplyHead();
            }
        }

        private void ApplyHead()
        {
            if (!head) return;
            head.localPosition = _headPos;
            head.localRotation = _headRot;
        }

        private void ReadPoses()
        {
            if (!TryGetPose(XRNode.CenterEye, out _headPos, out _headRot))
            {
                _headPos = new Vector3(0f, fallbackHeadHeight, 0f);
                _headRot = Quaternion.identity;
            }

            // Without tracked controllers, rest the hands at hip height beside the body.
            if (!TryGetPose(XRNode.LeftHand, out _leftPos, out _leftRot))
            {
                _leftPos = _headPos + new Vector3(-0.25f, -0.8f, 0.15f);
                _leftRot = _headRot;
            }
            if (!TryGetPose(XRNode.RightHand, out _rightPos, out _rightRot))
            {
                _rightPos = _headPos + new Vector3(0.25f, -0.8f, 0.15f);
                _rightRot = _headRot;
            }
        }

        private static bool TryGetPose(XRNode node, out Vector3 position, out Quaternion rotation)
        {
            position = Vector3.zero;
            rotation = Quaternion.identity;
            InputDevice device = InputDevices.GetDeviceAtXRNode(node);
            if (!device.isValid) return false;

            if (node == XRNode.CenterEye)
            {
                return device.TryGetFeatureValue(CommonUsages.centerEyePosition, out position)
                    && device.TryGetFeatureValue(CommonUsages.centerEyeRotation, out rotation);
            }
            return device.TryGetFeatureValue(CommonUsages.devicePosition, out position)
                && device.TryGetFeatureValue(CommonUsages.deviceRotation, out rotation);
        }

        private void Buzz(XRNode node)
        {
            if (touchHapticStrength <= 0f) return;
            InputDevice device = InputDevices.GetDeviceAtXRNode(node);
            if (device.isValid) device.SendHapticImpulse(0, touchHapticStrength, touchHapticDuration);
        }

        // Make tracking-space y = 0 the real floor, so heights mean the same thing on every Quest.
        private static void UseFloorTrackingOrigin()
        {
            SubsystemManager.GetSubsystems(Subsystems);
            foreach (XRInputSubsystem subsystem in Subsystems)
            {
                if (subsystem.GetTrackingOriginMode() != TrackingOriginModeFlags.Floor)
                    subsystem.TrySetTrackingOriginMode(TrackingOriginModeFlags.Floor);
            }
        }

        private void OnDrawGizmos()
        {
            if (Locomotion == null) return;
            Gizmos.color = Color.cyan;
            Gizmos.DrawWireSphere(Locomotion.HeadPosition, settings.headRadius);
            Gizmos.color = Locomotion.LeftHand.IsTouching ? Color.green : Color.yellow;
            Gizmos.DrawWireSphere(Locomotion.LeftHand.Position, settings.handRadius);
            Gizmos.color = Locomotion.RightHand.IsTouching ? Color.green : Color.yellow;
            Gizmos.DrawWireSphere(Locomotion.RightHand.Position, settings.handRadius);
        }
    }
}
