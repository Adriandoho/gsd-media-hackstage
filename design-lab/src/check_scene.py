"""Validate interchange animation in a fresh Blender session."""
from pathlib import Path
import bpy as b, sys
sys.path.insert(0,str(Path(__file__).parent))
from stage import *
b.ops.import_scene.gltf(filepath=str(out/'model/Clac.glb'))
print('Imported objects',len(s.objects))
print('Imported animated parts',sum(o.animation_data is not None for o in s.objects))
s.camera=camera((-3.4,-14,5.03),(0,0,2.61),6.06)
light('Key',(-4.3,-4.5,7.8),(0,0,2),618,4.2,(1,.89,.76))
light('Softbox',(5,-3.3,4),(0,0,2),221,2,(.79,.86,1),4.8)
light('Rim',(1.3,3,6.6),(0,0,2.7),1020,3,(1,.71,.45))
poses=[]
for f in [20,22,43]:
    s.frame_set(f)
    poses.append(round(s.objects['SLATE | clack'].matrix_world.to_euler().y,3))
    render(f'build/import{f}.png',384,384,6)
assert len(set(poses))==3
print('Sampled head slate poses',poses)
