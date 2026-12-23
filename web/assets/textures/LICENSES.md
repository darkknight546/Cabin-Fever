# Texture credits

Every texture here was made for Cabin Fever from CC0 (public domain) photographs found on
OpenGameArt.org: cropped, made seamless, recoloured, combined and reduced to 256-colour PNGs.
CC0 needs no attribution, but the authors are credited here anyway.

| Source pack (OpenGameArt, CC0) | Author | Used for |
|---|---|---|
| [Photo Texture Pack](https://opengameart.org/content/photo-texture-pack) | Drummyfish | Bark, Firewood (tree_bark), Curtain, LogEnd (stump), HearthBrick (wall_bricks), RoofTin (metal_rusty), Dirt (ground_dirt), Flame (fire, fire2), DoorWood iron fittings (metal_rusty); ForestAtlas leaves and fern pinnae (weed_leaf), grass blades (hay); avatar hands (skin); Hollow flesh (moss_red, sausages) and dead grass (hay); Stilt skin pores (skin); Hollow v5 skin pores (skin); breaker box steel, labels' paper and breaker plastic (steel_door, metal_rusty, paper_old, plastic_scratched); supply crate boards, straw, iron, rag and marker stick (door_old_wooden, wooden_planks, wood_raw, hay, metal_rusty, cloth_yellow); generator: control box, unistrut, bright steel, brass and the armoured cable (steel_door), radiator louvres (fence_steel), battery case and oil bottle (plastic_scratched), rag (cloth_gray), shelf and handles (wood_raw), service log and filter box (paper_old) |
| [Yet Another Photo Texture Pack](https://opengameart.org/content/yet-another-photo-texture-pack) | Drummyfish | Chinking (wall_dirty), Needles and spruce branches (conifers2), Hollow mask and bone (wall_light_cracks, also the v5 mask crackle), Ash soot (ground_volcanic_ash) |
| [Revised Texture Photo Pack](https://opengameart.org/content/revised-texture-photo-pack) | Drummyfish | Avatar Cloak (old burlap bag), avatar boots (dark leather bag), Hollow mask mould (dirty mold wall), Hollow roots (palm root bark), Stilt skin wrinkles (elephant); Hollow v5 skin (human skin x2 for pores and blotches, elephant for creases, dirty mold wall for stains), torn flesh (sausage, frog skin), soil (compost), moss (green moss) |
| [Seamless Realistic Texture Pack Vol. 1](https://opengameart.org/content/seamless-realistic-texture-pack-vol-1) | ZaninDevelopers | Stone (Cobblestone), ForestFloor (Mulch), Ash (Cement2), grass card fibres (Grass) |
| [Free texture resource pack: metal, nature, wood and structures](https://opengameart.org/content/free-texture-resource-pack-metal-nature-wood-and-structures) | rubberduck | LogWall, CharredWood and the Ash coals (old sleepers), FloorBoards, Planks, RoofShingles, WindowFrame, DoorWood (weathered boards), ForestAtlas dead wood |
| [Free texture resource pack: moss, rock, patterns and misc](https://opengameart.org/content/free-texture-resource-pack-moss-rock-patterns-and-misc) | rubberduck | RoofShingles moss, FireStone (rock), ForestAtlas moss and rock, Hollow moss |
| [Free texture resource pack: wood, structure, walls and textile](https://opengameart.org/content/free-texture-resource-pack-wood-structure-walls-and-textile) | rubberduck | Rug (woven rag rug) |
| [Tileable Dirt Textures](https://opengameart.org/content/tileable-dirt-textures) | Cethiel | ForestFloor leaves and needles |
| [Night Sky Stars and Galaxies](https://opengameart.org/content/night-sky-stars-and-galaxies) | Fupi | NightSky |
| [Photorealistic Texture Pack 1](https://opengameart.org/content/photorealistic-texture-pack-1) | Screaming Brain Studios | Supply crate: where its orange paint has flaked off, and the cracks in it (Photoreal_Metal_02); generator: where its paint has flaked off (Photoreal_Metal_02), rust (Metal_01, Metal_06), rust spots (Metal_03), heat-blued rust on the exhaust (Metal_08), the skid's checker plate (Metal_07) |

The scripts that build them are in `ps1-horror/source/textures/` (and `source/models/avatar.py`,
`source/hollow.py`, `source/creatures/` for the Hollow v5 and later creatures, `source/props/forest_props_textured.py` for the models that use them). The breaker box, the
supply crate and the generator (assets/props/) are built by `cabin-fever-web/source/props2/`
(generator.py, gen_tex.py), which also paints their labels, warning signs, circuit list, stencils,
gauge faces and the maker's plate (CALLOWAY-PIKE is a made-up maker).
