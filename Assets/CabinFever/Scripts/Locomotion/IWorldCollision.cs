using UnityEngine;

namespace CabinFever.Locomotion
{
    /// <summary>
    /// The one question the locomotion needs to ask the world: "if I sweep a sphere
    /// from here in this direction, what do I hit?". Keeping it behind an interface
    /// lets the movement logic run (and be tested) without Unity's physics engine.
    /// </summary>
    public interface IWorldCollision
    {
        /// <param name="origin">Centre of the sphere at the start of the sweep.</param>
        /// <param name="radius">Sphere radius in metres.</param>
        /// <param name="direction">Normalised sweep direction.</param>
        /// <param name="maxDistance">How far to sweep.</param>
        /// <param name="hitDistance">Distance travelled before touching something.</param>
        /// <param name="hitNormal">Surface normal at the touch point.</param>
        /// <returns>True if something was hit within maxDistance.</returns>
        bool SphereCast(Vector3 origin, float radius, Vector3 direction, float maxDistance,
                        out float hitDistance, out Vector3 hitNormal);
    }
}
