using CabinFever.Locomotion;
using UnityEngine;

namespace CabinFever.Player
{
    /// <summary>Answers the locomotion's sphere sweeps with Unity's physics engine.</summary>
    public class PhysicsWorldCollision : IWorldCollision
    {
        // Physics.SphereCast ignores colliders it starts inside, so each sweep starts a little
        // behind the real origin. That way a hand resting right on a surface still "hits" it.
        private const float Backoff = 0.02f;

        private readonly LayerMask _layers;

        public PhysicsWorldCollision(LayerMask layers)
        {
            _layers = layers;
        }

        public bool SphereCast(Vector3 origin, float radius, Vector3 direction, float maxDistance,
                               out float hitDistance, out Vector3 hitNormal)
        {
            Vector3 start = origin - direction * Backoff;
            if (Physics.SphereCast(start, radius, direction, out RaycastHit hit, maxDistance + Backoff,
                                   _layers, QueryTriggerInteraction.Ignore))
            {
                hitDistance = Mathf.Max(0f, hit.distance - Backoff);
                hitNormal = hit.normal;
                return true;
            }

            hitDistance = 0f;
            hitNormal = Vector3.zero;
            return false;
        }
    }
}
