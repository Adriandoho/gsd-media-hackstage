"""Shared studio primitives. Blender 5.1, factory startup."""
import bpy as b, math, sys, os
from mathutils import Vector
from math import sin, cos, pi, radians as rad
from pathlib import Path
out=Path(__file__).resolve().parents[1]
s=b.context.scene
b.ops.wm.read_factory_settings(use_empty=True)
s=b.context.scene
s.render.engine='CYCLES'
s.cycles.samples=12
s.cycles.max_bounces=5
s.cycles.use_denoising=True
s.render.use_persistent_data=True
s.render.film_transparent=True
s.render.image_settings.file_format='PNG'
s.render.image_settings.color_mode='RGBA'
s.render.resolution_percentage=100
s.render.fps=24
s.view_settings.view_transform='AgX'
s.view_settings.look='AgX - Medium High Contrast'
s.world=b.data.worlds.new('Studio fill')
s.world.use_nodes=True
s.world.node_tree.nodes.get('Background').inputs[0].default_value=(.43,.47,.54,1)
if os.getenv('GPU','1')=='1':
    try:
        p=b.context.preferences.addons['cycles'].preferences
        p.compute_device_type='METAL'
        p.refresh_devices()
        if any(d.type=='METAL' for d in p.devices):
            for d in p.devices: d.use=d.type=='METAL'
            s.cycles.device='GPU'
    except TypeError: pass

def rgb(code):
    return tuple(((int(code[i:i+2],16)/255+.055)/1.055)**2.4 for i in (0,2,4))+(1,)
def mat(name,c,r=.34,m=0,coat=.12,glow=0):
    a=b.data.materials.new(name)
    a.use_nodes=True
    node=a.node_tree.nodes.get('Principled BSDF')
    node.inputs['Base Color'].default_value=a.diffuse_color=rgb(c)
    node.inputs['Roughness'].default_value=r
    node.inputs['Metallic'].default_value=m
    node.inputs['Coat Weight'].default_value=coat
    if glow:
        node.inputs['Emission Color'].default_value=rgb(c)
        node.inputs['Emission Strength'].default_value=glow
    return a
def obj(name,data,parent,pos,rot=(0,0,0)):
    o=b.data.objects.new(name,data)
    s.collection.objects.link(o)
    o.parent=parent
    o.location=pos
    o.rotation_euler=tuple(map(rad,rot))
    if data is None: o.empty_display_size=.14
    return o
def joint(name,parent,pos,rot=(0,0,0)):
    return obj(name,None,parent,pos,rot)
def finish(o,name,a,p,pos,rot,bevel=0):
    o.name=name
    o.parent=p
    o.location=pos
    o.rotation_euler=tuple(map(rad,rot))
    o.data.materials.append(a)
    for f in o.data.polygons: f.use_smooth=True
    if bevel:
        bv=o.modifiers.new('Rolled edge','BEVEL')
        bv.width=bevel
        bv.segments=7
        wn=o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
        wn.keep_sharp=True
    return o
def box(name,p,a,pos,d,bevel=.04,rot=(0,0,0)):
    b.ops.mesh.primitive_cube_add(size=1)
    o=b.context.object
    for v in o.data.vertices:
        for i in range(3): v.co[i]*=d[i]
    return finish(o,name,a,p,pos,rot,bevel)
def egg(name,p,a,pos,d,rot=(0,0,0)):
    b.ops.mesh.primitive_uv_sphere_add(segments=40,ring_count=24)
    o=b.context.object
    for v in o.data.vertices:
        for i in range(3): v.co[i]*=d[i]
    return finish(o,name,a,p,pos,rot)
def disk(name,p,a,pos,r,h,rot=(90,0,0),bev=.018):
    b.ops.mesh.primitive_cylinder_add(vertices=64,radius=r,depth=h)
    return finish(b.context.object,name,a,p,pos,rot,bev)
def tor(name,p,a,pos,r,th,rot=(0,0,0)):
    b.ops.mesh.primitive_torus_add(major_radius=r,minor_radius=th,major_segments=64,minor_segments=16)
    return finish(b.context.object,name,a,p,pos,rot)
def text3(name,p,a,pos,txt,size,rot=(90,0,0),bold=True):
    c=b.data.curves.new(name,'FONT')
    c.body=txt
    c.align_x=c.align_y='CENTER'
    c.size=size
    c.extrude=.002
    o=obj(name,c,p,pos,rot)
    c.materials.append(a)
    path='/System/Library/Fonts/Supplemental/Arial '+('Black' if bold else 'Bold')+'.ttf'
    if Path(path).exists(): c.font=b.data.fonts.load(path,check_existing=True)
    b.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    b.context.view_layer.objects.active=o
    b.ops.object.convert(target='MESH')
    return o
def line(name,p,a,pts,r,ends=True):
    c=b.data.curves.new(name,'CURVE')
    c.dimensions='3D'
    c.resolution_u=16
    c.bevel_depth=r
    c.bevel_resolution=4
    sp=c.splines.new('BEZIER')
    sp.bezier_points.add(len(pts)-1)
    for pt,xyz in zip(sp.bezier_points,pts):
        pt.co=xyz
        pt.handle_left_type=pt.handle_right_type='AUTO'
    c.materials.append(a)
    o=obj(name,c,p,(0,0,0))
    if ends:
        for pt in (pts[0],pts[-1]): egg(name+' end',p,a,pt,(r,r,r))
    return o
def mount(camera,pos,target):
    camera.location=pos
    camera.rotation_euler=(Vector(target)-Vector(pos)).to_track_quat('-Z','Y').to_euler()
    return camera
def camera(pos,target,scale):
    cam=obj('Portrait',b.data.cameras.new('Portrait'),None,pos)
    s.camera=cam
    cam.data.type='ORTHO'
    cam.data.ortho_scale=scale
    return mount(cam,pos,target)
def light(name,pos,target,power,size,col,side=None):
    a=b.data.lights.new(name,'AREA')
    a.energy=power
    a.shape='DISK' if not side else 'RECTANGLE'
    a.size=size
    if side: a.size_y=side
    a.color=col
    return mount(obj(name,a,None,pos),pos,target)
def render(path,w,h,n):
    s.render.resolution_x=w
    s.render.resolution_y=h
    s.cycles.samples=n
    s.render.filepath=str(out/path)
    b.ops.render.render(write_still=True)
def pose(o,f,r=None,pos=None,sc=None):
    for k,v in [('rotation_euler',tuple(map(rad,r)) if r else None),('location',pos),('scale',sc)]:
        if v is not None:
            setattr(o,k,v)
            o.keyframe_insert(data_path=k,frame=f)
