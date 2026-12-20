using System.IO;
using CabinFever.Player;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;

namespace CabinFever.EditorTools
{
    /// <summary>
    /// Builds the movement test scene from code: a flat white grid floor, a few plain blocks
    /// to climb, and the player rig. Run it from the menu: Cabin Fever > Build Movement Test Scene.
    /// Re-running it rebuilds the scene from scratch, so tweak the layout here, not by hand.
    /// </summary>
    public static class MovementTestSceneBuilder
    {
        private const string Root = "Assets/CabinFever";
        private const string GeneratedFolder = Root + "/Generated";
        private const string ScenePath = Root + "/Scenes/MovementTest.unity";
        private const float FloorSize = 100f;

        [MenuItem("Cabin Fever/Build Movement Test Scene")]
        public static void Build()
        {
            if (!EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo()) return;

            Directory.CreateDirectory(GeneratedFolder);
            Directory.CreateDirectory(Path.GetDirectoryName(ScenePath));
            AssetDatabase.Refresh();

            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);

            Material gridMat = MakeMaterial("Grid", Color.white, MakeGridTexture(), FloorSize);
            Material blockMat = MakeMaterial("Block", new Color(0.85f, 0.85f, 0.85f), null, 1f);
            Material handMat = MakeMaterial("Hand", new Color(0.35f, 0.35f, 0.35f), null, 1f);

            BuildLighting();
            BuildWorld(gridMat, blockMat);
            BuildPlayer(handMat);

            EditorSceneManager.SaveScene(scene, ScenePath);
            AddSceneToBuild(ScenePath);
            Debug.Log($"Cabin Fever: built {ScenePath}. Put your headset on and press Play.");
        }

        private static void BuildLighting()
        {
            var sun = new GameObject("Sun").AddComponent<Light>();
            sun.type = LightType.Directional;
            sun.intensity = 1.1f;
            sun.shadows = LightShadows.Soft;
            sun.transform.rotation = Quaternion.Euler(50f, -30f, 0f);

            RenderSettings.ambientMode = AmbientMode.Flat;
            RenderSettings.ambientLight = new Color(0.55f, 0.55f, 0.58f);
            RenderSettings.skybox = null;
        }

        private static void BuildWorld(Material grid, Material block)
        {
            var world = new GameObject("World").transform;

            // Unity's plane is 10 x 10 m, so scale it up to FloorSize.
            var floor = GameObject.CreatePrimitive(PrimitiveType.Plane);
            floor.name = "Grid Floor";
            floor.transform.SetParent(world);
            floor.transform.localScale = Vector3.one * (FloorSize / 10f);
            floor.GetComponent<Renderer>().sharedMaterial = grid;
            floor.isStatic = true;

            // Steps of increasing height straight ahead.
            Box(world, block, "Step 0.5m", new Vector3(0f, 0.25f, 4f), new Vector3(2f, 0.5f, 1.5f));
            Box(world, block, "Step 1m", new Vector3(0f, 0.5f, 6f), new Vector3(2f, 1f, 1.5f));
            Box(world, block, "Step 2m", new Vector3(0f, 1f, 8f), new Vector3(2f, 2f, 1.5f));

            // A wall to practise climbing, with a platform on top.
            Box(world, block, "Climbing Wall", new Vector3(0f, 2f, 12f), new Vector3(6f, 4f, 1f));
            Box(world, block, "High Platform", new Vector3(0f, 3.9f, 14f), new Vector3(6f, 0.2f, 3f));

            // Pillars to grab and swing around.
            for (int i = 0; i < 4; i++)
            {
                float x = i % 2 == 0 ? -5f : 5f;
                float z = 3f + 5f * (i / 2);
                Box(world, block, $"Pillar {i + 1}", new Vector3(x, 3f, z), new Vector3(0.6f, 6f, 0.6f));
            }

            // A ramp off to the side.
            var ramp = Box(world, block, "Ramp", new Vector3(-9f, 1f, 8f), new Vector3(3f, 0.3f, 8f));
            ramp.transform.rotation = Quaternion.Euler(-15f, 0f, 0f);

            // A low tunnel to crawl through.
            Box(world, block, "Tunnel Roof", new Vector3(9f, 1.2f, 8f), new Vector3(3f, 0.2f, 6f));
            Box(world, block, "Tunnel Left", new Vector3(7.6f, 0.55f, 8f), new Vector3(0.2f, 1.1f, 6f));
            Box(world, block, "Tunnel Right", new Vector3(10.4f, 0.55f, 8f), new Vector3(0.2f, 1.1f, 6f));
        }

        private static GameObject Box(Transform parent, Material mat, string name, Vector3 position, Vector3 size)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Cube);
            go.name = name;
            go.transform.SetParent(parent);
            go.transform.position = position;
            go.transform.localScale = size;
            go.GetComponent<Renderer>().sharedMaterial = mat;
            go.isStatic = true;
            return go;
        }

        private static void BuildPlayer(Material handMat)
        {
            var player = new GameObject("Player");
            player.transform.position = Vector3.zero;

            var headGo = new GameObject("Head");
            headGo.tag = "MainCamera";
            headGo.transform.SetParent(player.transform, false);
            headGo.transform.localPosition = new Vector3(0f, 1.6f, 0f);
            var cam = headGo.AddComponent<Camera>();
            cam.nearClipPlane = 0.01f;
            cam.farClipPlane = 300f;
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = new Color(0.78f, 0.82f, 0.88f);
            headGo.AddComponent<AudioListener>();

            Transform left = MakeHand(player.transform, "Left Hand", handMat);
            Transform right = MakeHand(player.transform, "Right Hand", handMat);

            var gorilla = player.AddComponent<GorillaPlayer>();
            gorilla.head = headGo.transform;
            gorilla.leftHand = left;
            gorilla.rightHand = right;
        }

        private static Transform MakeHand(Transform parent, string name, Material mat)
        {
            var hand = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            hand.name = name;
            Object.DestroyImmediate(hand.GetComponent<Collider>()); // hands are moved by code, not physics
            hand.transform.SetParent(parent, false);
            hand.transform.localScale = Vector3.one * 0.1f; // matches the default 0.05 m hand radius
            hand.GetComponent<Renderer>().sharedMaterial = mat;
            return hand.transform;
        }

        private static Material MakeMaterial(string name, Color color, Texture2D texture, float tiling)
        {
            bool urp = GraphicsSettings.currentRenderPipeline != null;
            Shader shader = Shader.Find(urp ? "Universal Render Pipeline/Lit" : "Standard") ?? Shader.Find("Standard");

            string path = $"{GeneratedFolder}/{name}.mat";
            var mat = AssetDatabase.LoadAssetAtPath<Material>(path);
            if (mat == null)
            {
                mat = new Material(shader);
                AssetDatabase.CreateAsset(mat, path);
            }
            mat.shader = shader;
            mat.color = color;
            if (mat.HasProperty("_Glossiness")) mat.SetFloat("_Glossiness", 0.1f);
            if (mat.HasProperty("_Smoothness")) mat.SetFloat("_Smoothness", 0.1f);
            if (texture != null)
            {
                mat.mainTexture = texture;
                mat.mainTextureScale = Vector2.one * tiling; // one grid square per metre
            }
            EditorUtility.SetDirty(mat);
            return mat;
        }

        private static Texture2D MakeGridTexture()
        {
            const int size = 256;
            const int line = 3;
            string path = $"{GeneratedFolder}/GridTexture.png";

            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false);
            var white = new Color32(255, 255, 255, 255);
            var lineColor = new Color32(185, 185, 190, 255);
            for (int y = 0; y < size; y++)
            for (int x = 0; x < size; x++)
            {
                bool onLine = x < line || y < line || x >= size - line || y >= size - line;
                tex.SetPixel(x, y, onLine ? lineColor : white);
            }
            File.WriteAllBytes(path, tex.EncodeToPNG());
            Object.DestroyImmediate(tex);

            AssetDatabase.ImportAsset(path);
            var importer = (TextureImporter)AssetImporter.GetAtPath(path);
            importer.wrapMode = TextureWrapMode.Repeat;
            importer.mipmapEnabled = true;
            importer.anisoLevel = 8;
            importer.filterMode = FilterMode.Trilinear;
            importer.SaveAndReimport();
            return AssetDatabase.LoadAssetAtPath<Texture2D>(path);
        }

        private static void AddSceneToBuild(string path)
        {
            var scenes = new System.Collections.Generic.List<EditorBuildSettingsScene>(EditorBuildSettings.scenes);
            scenes.RemoveAll(s => s.path == path);
            scenes.Insert(0, new EditorBuildSettingsScene(path, true));
            EditorBuildSettings.scenes = scenes.ToArray();
        }
    }
}
