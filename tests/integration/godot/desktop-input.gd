extends Node

var stage
var prefix := "res://.proof/"

func _ready():
    call_deferred("exercise")

func capture(label: String):
    await RenderingServer.frame_post_draw
    var img := get_viewport().get_texture().get_image()
    var ok := img.save_png(prefix + label + ".png")
    print("PROOF ",label," ",stage.foot," ",stage.action," bell ",stage.rings," cast ",stage.casts," paused ",stage.paused," t ",stage.clock_ms," saved ",ok)

func press(code: Key):
    for down in [true,false]:
        var event := InputEventKey.new()
        event.keycode = code
        event.pressed = down
        Input.parse_input_event(event)
        await get_tree().process_frame

func exercise():
    var tree := get_tree()
    stage = tree.current_scene
    await tree.create_timer(0.6).timeout
    await capture("entry")
    Input.action_press("ui_up")
    var start := Time.get_ticks_msec()
    while stage.foot.y > 136 and Time.get_ticks_msec()-start < 10000:
        await tree.process_frame
    await capture("moving")
    while stage.foot.y > 89 and Time.get_ticks_msec()-start < 12000:
        await tree.process_frame
    Input.action_release("ui_up")
    await tree.create_timer(0.1).timeout
    await press(KEY_E)
    await tree.create_timer(0.36).timeout
    await capture("interaction")
    await press(KEY_P)
    await tree.create_timer(0.18).timeout
    var at = stage.clock_ms
    await capture("paused")
    await tree.create_timer(0.4).timeout
    var stable = stage.paused and stage.clock_ms == at
    await press(KEY_P)
    await press(KEY_SPACE)
    await tree.create_timer(0.23).timeout
    await capture("casting")
    await tree.create_timer(2.4).timeout
    await capture("complete")
    var passed = not stage.paused and stable and stage.casts == 1 and stage.rings == 1 and stage.foot.y < 95 and stage.action == "idle"
    var result = FileAccess.open(prefix + "desktop.json",FileAccess.WRITE)
    result.store_string(JSON.stringify({"passed":passed,"frozen":stable,"casts":stage.casts,"rings":stage.rings,"end":[stage.foot.x,stage.foot.y],"renderer":RenderingServer.get_video_adapter_name()}))
    result.close()
    tree.quit(0 if passed else 7)
