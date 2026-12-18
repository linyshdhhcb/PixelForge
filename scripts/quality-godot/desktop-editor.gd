@tool
extends EditorPlugin

func _enter_tree():
    call_deferred("verify")

func verify():
    await get_tree().create_timer(3).timeout
    var src := "res://animations/hero.tres"
    var dest := "res://animations/hero-edit.tres"
    var original := load(src) as SpriteFrames
    var before := original.get_frame_duration("N-idle",0)
    var reopening := FileAccess.file_exists(dest)
    if not reopening:
        print("Waiting for the operator to run the unmodified main scene with F5")
        for i in 600:
            if FileAccess.file_exists("res://.proof/desktop.json") and not EditorInterface.is_playing_scene():
                break
            await get_tree().create_timer(0.5).timeout
        if not FileAccess.file_exists("res://.proof/desktop.json"):
            print("NO DESKTOP RECORD")
            return
        var edit := original.duplicate() as SpriteFrames
        edit.set_frame("N-idle", 0, original.get_frame_texture("N-idle",0), before+40)
        if ResourceSaver.save(edit,dest) != OK:
            print("SAVE FAILED")
            return
        EditorInterface.get_resource_filesystem().scan()
        await get_tree().create_timer(1.4).timeout
    var saved := ResourceLoader.load(dest,"SpriteFrames",ResourceLoader.CACHE_MODE_IGNORE) as SpriteFrames
    EditorInterface.set_main_screen_editor("2D")
    EditorInterface.edit_resource(saved)
    await get_tree().create_timer(1.2).timeout
    var part := "reopen" if reopening else "saved"
    get_viewport().get_texture().get_image().save_png("res://.proof/"+part+".png")
    var after := saved.get_frame_duration("N-idle",0)
    print("EDITOR ",part," before ",before," after ",after," ",saved.resource_path)
    if after == before+40 and original.get_frame_duration("N-idle",0) == before:
        var report := FileAccess.open("res://.proof/"+part+".json",FileAccess.WRITE)
        report.store_string(JSON.stringify({"before":before,"after":after,"path":saved.resource_path,"version":Engine.get_version_info().string}))
        report.close()
        await get_tree().create_timer(0.5).timeout
        get_tree().quit(0)
