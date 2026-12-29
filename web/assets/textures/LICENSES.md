# Texture credits

Every texture here was made for Cabin Fever from CC0 (public domain) photographs found on
OpenGameArt.org: cropped, made seamless, recoloured, combined and reduced to 256-colour PNGs.
CC0 needs no attribution, but the authors are credited here anyway.

| Source pack (OpenGameArt, CC0) | Author | Used for |
|---|---|---|
| [Photo Texture Pack](https://opengameart.org/content/photo-texture-pack) | Drummyfish | Bark, Firewood (tree_bark), Curtain, LogEnd (stump), HearthBrick (wall_bricks), RoofTin (metal_rusty), Dirt (ground_dirt), Flame (fire, fire2), DoorWood iron fittings (metal_rusty); ForestAtlas leaves and fern pinnae (weed_leaf), grass blades (hay); avatar hands (skin); Hollow flesh (moss_red, sausages) and dead grass (hay); Stilt skin pores (skin); Hollow v5 skin pores (skin); breaker box steel, labels' paper and breaker plastic (steel_door, metal_rusty, paper_old, plastic_scratched); supply crate boards, straw, iron, rag and marker stick (door_old_wooden, wooden_planks, wood_raw, hay, metal_rusty, cloth_yellow); generator: control box, unistrut, bright steel, brass and the armoured cable (steel_door), radiator louvres (fence_steel), battery case and oil bottle (plastic_scratched), rag (cloth_gray), shelf and handles (wood_raw), service log and filter box (paper_old); wood stove: cast iron and stovepipe (metal_rusty), firebrick (wall_bricks), ash (ashes), the kettle's enamel (plate) and wooden grip (wood), the ash bucket (bottle_steel, tinfoil), the spin draft (can_lid), nickel trim and brass knobs (steel_door), logs (tree_bark, stump), flames (fire, fire2); freezer: enamel and liner (steel_door), frost (tinfoil, cloth_gray), grille (fence_steel), rim (plastic_scratched); pulley: post, cleats and wheel (wood_raw); the lake: Ripples (water), Silt (ground_dirt2, ground_leaves, sand2), Rope (hay); fishing rod: cloth wrapped round its grip (cloth_towel_brown), reel, rings and hook (metal_rusty), thread (hay), bone of the crank (skin); lake/fish: the Wick's hide (sausages) |
| [Yet Another Photo Texture Pack](https://opengameart.org/content/yet-another-photo-texture-pack) | Drummyfish | Chinking (wall_dirty), Needles and spruce branches (conifers2), Hollow mask and bone (wall_light_cracks, also the v5 mask crackle), Ash soot (ground_volcanic_ash) |
| [Revised Texture Photo Pack](https://opengameart.org/content/revised-texture-photo-pack) | Drummyfish | Avatar Cloak (old burlap bag), avatar boots (dark leather bag), Hollow mask mould (dirty mold wall), Hollow roots (palm root bark), Stilt skin wrinkles (elephant); Hollow v5 skin (human skin x2 for pores and blotches, elephant for creases, dirty mold wall for stains), torn flesh (sausage, frog skin), soil (compost), moss (green moss); DeadAtlas: long fur of the wolf and bear (grey fur carpet), ticked fur (cat); lake/Drowned: skin (elephant), sailcloth and sacking (folded cloth, old burlap bag), the gown (white satin), wool (grey cloth); fishing rod: bamboo (yellow wood); lake/fish: wet hide (frog skin), wrinkles (elephant), pores (human skin, from close by) |
| [Seamless Realistic Texture Pack Vol. 1](https://opengameart.org/content/seamless-realistic-texture-pack-vol-1) | ZaninDevelopers | Stone (Cobblestone), ForestFloor (Mulch), Ash (Cement2), grass card fibres (Grass) |
| [Free texture resource pack: metal, nature, wood and structures](https://opengameart.org/content/free-texture-resource-pack-metal-nature-wood-and-structures) | rubberduck | LogWall, CharredWood and the Ash coals (old sleepers), FloorBoards, Planks, RoofShingles, WindowFrame, DoorWood (weathered boards), ForestAtlas dead wood |
| [Free texture resource pack: moss, rock, patterns and misc](https://opengameart.org/content/free-texture-resource-pack-moss-rock-patterns-and-misc) | rubberduck | RoofShingles moss, FireStone (rock) and the pulley's stone, ForestAtlas moss and rock, Hollow moss |
| [Free texture resource pack: wood, structure, walls and textile](https://opengameart.org/content/free-texture-resource-pack-wood-structure-walls-and-textile) | rubberduck | Rug (woven rag rug) |
| [Tileable Dirt Textures](https://opengameart.org/content/tileable-dirt-textures) | Cethiel | ForestFloor leaves and needles |
| [Night Sky Stars and Galaxies](https://opengameart.org/content/night-sky-stars-and-galaxies) | Fupi | NightSky |
| [Photorealistic Texture Pack 1](https://opengameart.org/content/photorealistic-texture-pack-1) | Screaming Brain Studios | Supply crate: where its orange paint has flaked off, and the cracks in it (Photoreal_Metal_02); generator: where its paint has flaked off (Photoreal_Metal_02), rust (Metal_01, Metal_06), rust spots (Metal_03), heat-blued rust on the exhaust (Metal_08), the skid's checker plate (Metal_07); wood stove: rust (Photoreal_Metal_01, Metal_06); freezer: rust (Metal_01, Metal_06), rust spots (Metal_03), where its enamel has flaked off (Metal_02); pulley: rust (Metal_01, Metal_06) |

One picture is in the public domain, but not CC0, and its owner asks for this line:

| Source | Credit | Used for |
|---|---|---|
| [White-tailed deer, photo K5437-3](https://commons.wikimedia.org/wiki/File:White-tailed_deer.jpg) (public domain) | Photo by Scott Bauer, courtesy of USDA Agricultural Research Service | DeadAtlas: the deer's coat |

The scripts that build them are in `ps1-horror/source/textures/` (and `source/models/avatar.py`,
`source/hollow.py`, `source/creatures/` for the Hollow v5 and later creatures, `source/props/forest_props_textured.py` for the models that use them). The breaker box, the
supply crate, the generator, the wood stove, the freezer and the pulley (assets/props/) are built by
`cabin-fever-web/source/props2/`, which also paints their labels, warning signs, circuit list,
stencils, gauge faces, the generator's plate (CALLOWAY-PIKE is a made-up maker), the stove's cast
relief and the freezer's badge (WINTERMERE is made up too). The fishing rod (assets/props/fishing_rod) is ours too, built by
`cabin-fever-web/source/lake/`. The dead animals, skulls and ropes (assets/props/dead_*, skull_*, rope*) are our own models,
sculpted and painted by `cabin-fever-web/source/dead-animals/`. So are the drowned in the lake (assets/props/drowned_*,
lake/Drowned.png), by `cabin-fever-web/source/lake/`: nobody real, all four of them dreamt up. And so are the fifteen
kinds of fish (assets/props/fish_*, lake/fish/), by `cabin-fever-web/source/lake/fish/`: every face in them is made up too.
The spiders in the attic, their doll's heads (assets/models/spider.*) and their webs (cabin/Web.png) are drawn and modelled
from nothing by `cabin-fever-web/source/spiders/`: no photographs, and nobody's doll.

The crawler (assets/models/crawler.*) is our own model, built by `ps1-horror/source/creatures/crawler3/`. Her bones and moves
are ours, and her skin, hair, eyes and dress are painted from nothing: no photographs. Under all the sculpting is the
[MakeHuman](https://static.makehumancommunity.org/about/license.html) base mesh with some of its morph targets, whose authors have
put them in the public domain (CC0); nothing of that program's code is in here. She is nobody real, and nothing in her was taken from another game.
