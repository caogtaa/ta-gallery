"""Run in Blender background with --factory-startup --python bake.py."""
import bpy
from math import cos, sin
from pathlib import Path
import json

# One local, faceted blade mesh per organ. Export pivot + full-length probe
# alongside the actual vertex stream so every vertex samples the same field.
parts, vertices = [], []
for species in range(5):  # rosette, daisy, shrub, sapling, broad leaves
    for i in range(16):
        a = i * 2.4
        h, reach, rise, width, arch = 0, .59-i*.029, .17+i*.018, .155-i*.005, .07
        color, stiff = (0.15+i*.025, .68+i*.014, .49-i*.012), .45
        stem = species in (1, 2, 3) and i == 0
        if stem:
            h, reach, rise, width, arch = 0, 0, [0,.87,.67,1.52][species], .024, 0
            color, stiff = (.26,.43,.16), .8
        elif species == 1:
            if i < 6:
                h, reach, rise, width = i*.079,.26,.16,.074
            elif i == 15:
                h, reach, rise, width, arch = .86,0,.105,.094,0
                color = (1,.57,.06)
            else:
                a = i*6.283185/9
                h, reach, rise, width, arch = .87,.237,.055,.083,-.032
                color, stiff = (1,.97,.82), .16
        elif species in (2,3):
            tree = species == 3
            h = (.31 + i*.078) if tree else i*.043
            reach, rise, width = .67-i*.028,.38,.188
            color, stiff = ((.11,.44+i*.018,.32) if tree else (.43,.66+i*.016,.12)), .55
        elif species == 4:
            reach, rise, width, arch = .47-i*.023,.24+i*.034,.115,.19
            color, stiff = (.15,.57+i*.019,.19), .29
        # Blender Z up, root at the local origin.
        points = []
        for t,w,d in [(0,0,0),(.54,1,0),(.54,0,1),(.54,-1,0),(.54,0,-1),(1,0,0)]:
            r = reach*t
            z = rise*t + (arch if w or d else 0)
            if reach == 0:
                r += d*width
            else:
                z += d*width*.33
            points.append((r*cos(a)-w*width*sin(a),r*sin(a)+w*width*cos(a),z))
        faces = [(end,j,1+j%4) for end in (0,5) for j in range(1,5)]
        mesh = bpy.data.meshes.new('Organ')
        mesh.from_pydata(points, [], faces)
        parts.append([0,h,0,stiff,reach*cos(a),rise,-reach*sin(a),i,*color,species])
        for tri in mesh.polygons:
            for k in tri.vertices:
                x,y,z = mesh.vertices[k].co
                vertices.append([x,z,-y,0 if k == 0 else 1 if k == 5 else .54])
        bpy.data.meshes.remove(mesh)

def pack(rows):
    return [round(n,5) for row in rows for n in row]

Path(__file__).with_name('plants.json').write_text(json.dumps(
    dict(parts=pack(parts), vertices=pack(vertices)), separators=(',',':')))
