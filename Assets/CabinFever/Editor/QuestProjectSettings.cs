using UnityEditor;
using UnityEditor.Build;
using UnityEngine;

namespace CabinFever.EditorTools
{
    /// <summary>
    /// One click for the Android player settings a Meta Quest 3 build needs.
    /// XR itself (OpenXR + the Meta Quest feature) is switched on in Project Settings; see README.
    /// </summary>
    public static class QuestProjectSettings
    {
        [MenuItem("Cabin Fever/Apply Quest 3 Player Settings")]
        public static void Apply()
        {
            PlayerSettings.companyName = "Cabin Fever";
            PlayerSettings.productName = "Cabin Fever";
            PlayerSettings.colorSpace = ColorSpace.Linear;

            PlayerSettings.SetApplicationIdentifier(NamedBuildTarget.Android, "com.cabinfever.game");
            PlayerSettings.SetScriptingBackend(NamedBuildTarget.Android, ScriptingImplementation.IL2CPP);
            PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
            PlayerSettings.Android.minSdkVersion = AndroidSdkVersions.AndroidApiLevel32;

            Debug.Log("Cabin Fever: Quest 3 player settings applied (IL2CPP, ARM64, Android 12L+, linear colour).");
        }
    }
}
