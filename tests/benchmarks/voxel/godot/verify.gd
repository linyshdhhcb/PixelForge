extends SceneTree
## Offline interoperability test for PixelForge's own static GLB/VOX pairs.
## Run with Godot 4.5.1 --headless --script verify.gd -- <absolute .glb> [--a1] [--packed]

const DIRECTIONS := [Vector3i.LEFT, Vector3i.RIGHT, Vector3i.DOWN, Vector3i.UP, Vector3i.FORWARD, Vector3i.BACK]
const CELLS_PER_METRE := 16
const GRID_EPSILON := 0.002 # Default Godot mesh compression quantizes positions.
const COLOR_EPSILON := 1.001 / 255.0 # RGBA8 in ArrayMesh.
var grid := 0
var occupied := 0
var faces := {} # Vector4i(x, y, z, outward_direction) -> expected linear color
var stats := {}
var area_twice := 0
var volume_six := 0


func _initialize() -> void:
	var error := verify()
	if not error.is_empty():
		printerr("FAIL: ", error)
		quit(1)
	else:
		print("PASS ", JSON.stringify(stats))
		quit(0)


func read_input(path: String, limit: int) -> PackedByteArray:
	if not path.is_absolute_path() or path.begins_with("//") or path.contains("://"):
		return PackedByteArray()
	var folder := DirAccess.open(path.get_base_dir())
	if not folder or folder.is_link(path.get_file()):
		return PackedByteArray()
	var file := FileAccess.open(path, FileAccess.READ)
	if not file or file.get_length() < 28 or file.get_length() > limit:
		return PackedByteArray()
	return file.get_buffer(file.get_length())


func chunk(data: PackedByteArray, at: int, name: String, size: int, children := 0) -> bool:
	return data.slice(at, at + 4).get_string_from_ascii() == name and data.decode_u32(at + 4) == size and data.decode_u32(at + 8) == children


# Independent decoding of the single-model VOX v150 subset.
func reference(data: PackedByteArray, a1: bool) -> String:
	if data.size() < 1100 or data.slice(0, 4).get_string_from_ascii() != "VOX " or data.decode_u32(4) != 150:
		return "invalid VOX header"
	if not chunk(data, 8, "MAIN", 0, data.size() - 20) or not chunk(data, 20, "SIZE", 12):
		return "invalid VOX hierarchy"
	grid = data.decode_u32(32)
	if grid not in [32, 48] or grid != data.decode_u32(36) or grid != data.decode_u32(40):
		return "invalid grid"
	occupied = data.decode_u32(56)
	var palette_at := 60 + 4 * occupied
	if occupied < 1 or occupied > grid ** 3 or data.size() != palette_at + 1036:
		return "invalid VOX size"
	if not chunk(data, 44, "XYZI", 4 + occupied * 4) or not chunk(data, palette_at, "RGBA", 1024):
		return "invalid VOX chunks"
	var cells := {}
	for i in range(60, palette_at, 4):
		var cell := Vector3i(data[i], data[i + 2], grid - 1 - data[i + 1])
		var slot := data[i + 3]
		if slot == 0 or cells.has(cell) or cell.z < 0 or cell.x >= grid or cell.y >= grid:
			return "invalid VOX cell"
		var start := palette_at + 12 + 4 * (slot - 1)
		cells[cell] = Color8(data[start], data[start + 1], data[start + 2], data[start + 3]).srgb_to_linear()
	for cell: Vector3i in cells:
		for i in DIRECTIONS.size():
			if not cells.has(cell + DIRECTIONS[i]):
				faces[Vector4i(cell.x, cell.y, cell.z, i)] = cells[cell]
	if a1:
		# The first pilot chest is deliberately asymmetric. Test the lock and a rear hinge.
		if grid != 32 or occupied != 9674 or faces.get(Vector4i(14, 12, 27, 5)) != Color("ffdb69").srgb_to_linear():
			return "A1 gold front lock missing (+Z)"
		if faces.get(Vector4i(8, 13, 4, 4)) != Color("50516a").srgb_to_linear():
			return "A1 rear hinge missing (-Z)"
		stats["a1"] = "front lock +Z, rear hinge -Z"
	stats["occupied"] = occupied
	stats["exposed_cells"] = faces.size()
	return ""


# Do not pass external buffers, textures or animations to the importer.
func embedded(data: PackedByteArray) -> bool:
	if data.size() < 28 or data.slice(0, 4).get_string_from_ascii() != "glTF" or data.decode_u32(4) != 2:
		return false
	var size := data.decode_u32(12)
	if data.decode_u32(8) != data.size() or size > 65536 or size + 28 > data.size() or data.decode_u32(16) != 0x4e4f534a:
		return false
	var source = JSON.parse_string(data.slice(20, 20 + size).get_string_from_utf8())
	if not source is Dictionary:
		return false
	for key in ["images", "textures", "extensionsUsed", "extensionsRequired", "animations", "skins"]:
		if source.has(key):
			return false
	var buffers = source.get("buffers")
	return buffers is Array and buffers.size() == 1 and buffers[0] is Dictionary and not buffers[0].has("uri")


func verify() -> String:
	var args := OS.get_cmdline_user_args()
	if args.is_empty() or args[0].get_extension() != "glb":
		return "expected an absolute .glb path"
	var path := args[0].replace("\\", "/")
	var bytes := read_input(path, 2560 * 1024)
	if not embedded(bytes):
		return "expected a bounded, embedded GLB 2.0"
	var issue := reference(read_input(path.get_basename() + ".vox", 448 * 1024), args.has("--a1"))
	if not issue.is_empty():
		return issue
	var scene: Node
	if args.has("--packed"):
		if ProjectSettings.globalize_path("res://model.glb").simplify_path() != path.simplify_path():
			return "packed test requires the isolated project model.glb"
		var packed := load("res://model.glb") as PackedScene
		if not packed:
			return "imported scene missing"
		scene = packed.instantiate()
		stats["input"] = "PackedScene"
	else:
		var doc := GLTFDocument.new()
		var state := GLTFState.new()
		GLTFDocument.register_gltf_document_extension(GLTFDocumentExtensionConvertImporterMesh.new())
		if doc.append_from_buffer(bytes, "", state) != OK:
			return "GLTFDocument import failed"
		scene = doc.generate_scene(state)
		stats["input"] = "GLTFDocument"
	if not scene:
		return "no scene"
	issue = inspect_scene(scene)
	scene.free()
	return issue


func inspect_scene(scene: Node) -> String:
	var instances := scene.find_children("*", "MeshInstance3D", true, false)
	if scene is MeshInstance3D:
		instances.append(scene)
	if instances.size() != 1:
		return "expected one mesh"
	var instance := instances[0] as MeshInstance3D
	var current: Node = instance
	while current:
		if current is Node3D and not current.transform.is_equal_approx(Transform3D.IDENTITY):
			return "unexpected node transform"
		current = current.get_parent()
	var mesh := instance.mesh
	if not mesh or mesh.get_surface_count() != 1 or mesh.surface_get_primitive_type(0) != Mesh.PRIMITIVE_TRIANGLES:
		return "expected one triangle surface"
	var mat := instance.get_active_material(0) as StandardMaterial3D
	if not mat or not mat.vertex_color_use_as_albedo or mat.vertex_color_is_srgb or mat.albedo_color != Color.WHITE or mat.metallic != 0:
		return "incorrect vertex color material"
	var arrays := mesh.surface_get_arrays(0)
	var points: PackedVector3Array = arrays[Mesh.ARRAY_VERTEX]
	var normals: PackedVector3Array = arrays[Mesh.ARRAY_NORMAL]
	var colors: PackedColorArray = arrays[Mesh.ARRAY_COLOR]
	var indices: PackedInt32Array = arrays[Mesh.ARRAY_INDEX]
	if points.is_empty() or points.size() > 60000 or colors.size() != points.size() or normals.size() != points.size():
		return "invalid vertex attributes"
	if indices.is_empty() or indices.size() > 90000 or indices.size() % 3 != 0:
		return "invalid triangle count"
	var bounds := mesh.get_aabb()
	if absf(bounds.position.y) > GRID_EPSILON / CELLS_PER_METRE:
		return "not grounded"
	for i in points.size():
		var p := points[i] * CELLS_PER_METRE + Vector3(grid / 2.0, 0, grid / 2.0)
		if not p.is_finite() or p.distance_to(p.round()) > GRID_EPSILON:
			return "incorrect metre scale"
		points[i] = p.round()
	for i in range(0, indices.size(), 3):
		var ids := [indices[i], indices[i + 1], indices[i + 2]]
		if ids.min() < 0 or ids.max() >= points.size():
			return "index out of range"
		var a := points[ids[0]]
		var b := points[ids[1]]
		var c := points[ids[2]]
		# Godot front faces use clockwise winding.
		var cross := (c - a).cross(b - a)
		var direction := DIRECTIONS.find(Vector3i(cross.sign()))
		if direction < 0:
			return "degenerate or non-axis-aligned face"
		for j in ids:
			if normals[j].distance_to(Vector3(DIRECTIONS[direction])) > 0.0002 or colors[j] != colors[ids[0]]:
				return "invalid hard edge normal, winding or gradient"
		area_twice += roundi(cross.length())
		volume_six += roundi(a.dot(cross))
		if area_twice > stats["exposed_cells"] * 2 or not consume(a, b, c, direction, colors[ids[0]]):
			return "VOX mismatch in surface, orientation or color"
	if not faces.is_empty() or area_twice != 2 * stats["exposed_cells"] or volume_six != 6 * occupied:
		return "incomplete VOX surface or volume mismatch"
	stats["triangles"] = indices.size() / 3
	stats["vertices"] = points.size()
	stats["size_m"] = [bounds.size.x, bounds.size.y, bounds.size.z]
	stats["min_y_m"] = bounds.position.y
	stats["cells_per_metre"] = CELLS_PER_METRE
	return ""


# Sample each unit square off the shared diagonal, independent of triangle/index order.
func consume(a: Vector3, b: Vector3, c: Vector3, direction: int, color: Color) -> bool:
	var axis := direction >> 1
	var u := (axis + 1) % 3
	var v := (axis + 2) % 3
	var lo := a.min(b).min(c)
	var hi := a.max(b).max(c)
	var cell := Vector3i(lo)
	cell[axis] -= direction % 2
	var p := Vector2(a[u], a[v])
	var q := Vector2(b[u], b[v])
	var r := Vector2(c[u], c[v])
	for i in range(int(lo[u]), int(hi[u])):
		for j in range(int(lo[v]), int(hi[v])):
			if not Geometry2D.point_is_inside_triangle(Vector2(i + 19.0 / 59.0, j + 29.0 / 61.0), p, q, r):
				continue
			cell[u] = i
			cell[v] = j
			var key := Vector4i(cell.x, cell.y, cell.z, direction)
			if not faces.has(key):
				return false
			var expected: Color = faces[key]
			for channel in 4:
				if absf(color[channel] - expected[channel]) > COLOR_EPSILON:
					return false
			faces.erase(key)
	return true
