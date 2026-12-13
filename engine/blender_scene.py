"""Bundled CPU motion study, run only by Blender in an empty temporary directory."""

import json
from pathlib import Path

import bpy
from mathutils import Vector


def material(colour):
    mat = bpy.data.materials.new("Matte")
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*colour, 1)
    shader.inputs["Roughness"].default_value = 0.39
    return mat


def render_study(plan):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 2
    scene.cycles.max_bounces = 2
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = {
        "9:16": (288, 512), "16:9": (512, 288), "1:1": (384, 384),
    }[plan["aspect"]]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.fps = 24
    scene.frame_end = plan["duration_s"] * scene.render.fps
    scene.render.filepath = str(Path.cwd() / "####")
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes.get("Background").inputs["Color"].default_value = (0.12, 0.16, 0.22, 1)
    bpy.ops.mesh.primitive_plane_add(size=200)
    bpy.context.object.data.materials.append(material((0.16, 0.20, 0.24)))
    for light_pos, energy, size in [((-3, -4, 7), 850, 5), ((2, 4, 6), 1150, 3)]:
        bpy.ops.object.light_add(type="AREA", location=light_pos)
        lamp = bpy.context.object
        lamp.data.energy = energy
        lamp.data.size = size
        lamp.rotation_euler = (-lamp.location).to_track_quat("-Z", "Y").to_euler()
    for block in plan["blocks"]:
        shape = block["shape"]
        if shape == "cylinder":
            bpy.ops.mesh.primitive_cylinder_add(vertices=64)
        elif shape == "sphere":
            bpy.ops.mesh.primitive_uv_sphere_add()
        else:
            bpy.ops.mesh.primitive_cube_add()
        obj = bpy.context.object
        obj.location = block["center"]
        obj.dimensions = block["size"]
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        obj.data.materials.append(material(block["colour"]))
        if shape != "sphere":
            bevel = obj.modifiers.new("Edge", "BEVEL")
            bevel.width = min(block["size"]) * 0.06
            bevel.segments = 4
    bpy.ops.object.camera_add()
    camera = scene.camera = bpy.context.object
    camera.data.lens = plan["lens_mm"]
    for frame, (position, target) in enumerate(plan["camera"], 1):
        direction = Vector(target) - Vector(position)
        camera.location = position
        camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
        camera.keyframe_insert(data_path="location", frame=frame)
        camera.keyframe_insert(data_path="rotation_euler", frame=frame)
    bpy.ops.render.render(animation=True)


if __name__ == "__main__":
    render_study(json.loads(Path("scene.json").read_text()))
