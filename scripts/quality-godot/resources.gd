extends SceneTree

func _initialize():
    var info = JSON.parse_string(FileAccess.get_file_as_string("res://scene.json"))
    var native = JSON.parse_string(FileAccess.get_file_as_string("res://scene-manifest.json"))
    var output := "res://qa/hero-edited.tres"
    var frames := 0
    var motions := 0
    for row in native.mapping:
        if not row.has("resource"):
            continue
        var clip: Dictionary = info.moves.get(row.action, info.spell if row.action == "cast" else info.interaction)
        var asset: SpriteFrames = load("res://" + row.resource)
        var key: String = row.action
        if asset.get_frame_count(key) != clip.frames.size() or asset.get_animation_loop(key) != (clip.playback == "loop"):
            quit(2)
            return
        motions += 1
        for i in clip.frames.size():
            var atlas: AtlasTexture = asset.get_frame_texture(key,i)
            var rect: Array = clip.frames[i].rect
            var ms := asset.get_frame_duration(key,i)*1000.0/asset.get_animation_speed(key)
            if atlas.region != Rect2(rect[0],rect[1],rect[2],rect[3]) or ms != clip.frames[i].durationMs or atlas.atlas.resource_path != "res://" + row.texture:
                print("MISMATCH ",key," ",i)
                quit(3)
                return
            frames += 1
    var hero: SpriteFrames = load("res://animations/hero.tres")
    var duration = hero.get_frame_duration("N-idle",0)
    if not OS.get_cmdline_user_args().has("verify"):
        var copy := hero.duplicate() as SpriteFrames
        copy.set_frame("N-idle",0,hero.get_frame_texture("N-idle",0),duration+30)
        if ResourceSaver.save(copy,output) != OK:
            quit(4)
            return
    var saved := ResourceLoader.load(output, "SpriteFrames", ResourceLoader.CACHE_MODE_IGNORE) as SpriteFrames
    if not saved or saved.get_frame_duration("N-idle",0) != duration+30 or hero.get_frame_duration("N-idle",0) != duration:
        quit(5)
        return
    print("PASS ",motions," motions / ",frames," frames. Edited N-idle ",duration," -> ",duration+30," ms, source unchanged.")
    quit(0)
