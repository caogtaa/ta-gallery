# Open Humanoid Character Assets Attribution

These rigged humanoid `.glb` models are sourced from the official Three.js examples repository (`mrdoob/three.js@r176`, `examples/models/gltf/`) and originate from Adobe Mixamo:

- `Soldier.glb` — Mixamo Soldier humanoid character (with embedded `Idle`, `Walk`, `Run` skeletal clips)
- `Xbot.glb` — Mixamo Xbot smooth-surface humanoid mannequin (with embedded `idle`, `walk`, `run` clips)
- `Michelle.glb` — Mixamo Michelle stylized female humanoid character (reusing shared Mixamo `Idle`/`Walk`/`Run` locomotion clips at runtime via bone-name matching)

All three models share the standard Mixamo humanoid skeleton hierarchy (`mixamorig*`), allowing TA Gallery to reuse canonical walk/run locomotion clips across distinct surface styles while calibrating stride speed per character to prevent foot sliding.

Notice: These assets are included strictly for non-commercial educational rendering demonstrations inside TA Gallery in accordance with Mixamo terms of use; do not redistribute them as standalone commercial asset packs.
