# Garden courtyard

Derived from the user-supplied Unity URP Sample GardenScene, Assets/Scenes/Garden.
Includes a subset of the meshes and texture channels with lighting sampled from the three scene lightmaps.
Geometry, material channels and lighting originate from Unity Technologies' sample. The repository code license does not grant rights to these assets. Check the original sample terms before redistribution.

The decoder in shared/scenes/garden.ts reads a gzip stream containing a little-endian vertex count, a 16-layer RGBA8 texture array, 14 vertex byte planes and delta-coded triangle indices. The courtyard uses metres with Z reflected about the source garden's center.
