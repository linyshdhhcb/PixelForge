extends Node2D

# Only numeric geometry and fixed action names are read from the data file.
var settings: Dictionary
var foot: Vector2i
var direction := "N"
var action := "idle"
var elapsed := 0.0
var carry := 0.0
var clock_ms := 0.0
var ringing := -1.0
var casts := 0
var rings := 0
var hit := false
var paused := false
var walls := {}
const DIR := {"S":Vector2i.DOWN,"N":Vector2i.UP,"E":Vector2i.RIGHT,"W":Vector2i.LEFT}

func _ready():
    settings = JSON.parse_string(FileAccess.get_file_as_string("res://scene.json"))
    foot = point(settings.board.entry)
    for cell in settings.board.blocked:
        walls[point(cell)] = true
    draw_pose()

func point(coords: Array) -> Vector2i:
    return Vector2i(int(coords[0]), int(coords[1]))

func motion() -> String:
    return direction + "-" + action

func duration(node: AnimatedSprite2D, key: String) -> float:
    var frames := node.sprite_frames
    var total := 0.0
    for i in frames.get_frame_count(key):
        total += frames.get_frame_duration(key, i)
    return total * 1000.0 / frames.get_animation_speed(key)

func update_sprite(node: AnimatedSprite2D, key: String, time: float, pos: Vector2i):
    var frames := node.sprite_frames
    var count := frames.get_frame_count(key)
    if frames.get_animation_loop(key):
        time = fposmod(time, duration(node,key))
    node.animation = key
    node.position = pos
    for i in count:
        var span := frames.get_frame_duration(key,i)*1000.0 / frames.get_animation_speed(key)
        if time < span or i == count-1:
            node.frame = i
            return
        time -= span

func draw_pose():
    var clip: Dictionary = settings.moves[motion()]
    update_sprite($Hero,motion(),elapsed,foot-point(clip.pivot))
    $Hero.z_index = foot.y + 1
    var bell: Dictionary = settings.interaction
    update_sprite($Prop,"interact",max(ringing,0.0),point(bell.at)-Vector2i((Vector2(point(bell.pivot))/float(bell.divisor)).round()))
    $Spell.visible = action == "cast"
    if $Spell.visible:
        var offset: Vector2i = DIR[direction] * Vector2i(20,18) - Vector2i(0,18)
        var time := elapsed * duration($Spell,"cast") / duration($Hero,motion())
        update_sprite($Spell,"cast",time,foot+offset-point(settings.spell.pivot))

func command(key: String) -> bool:
    if key == "interact":
        if ringing >= 0.0 or foot.distance_to(point(settings.board.goal)) > settings.interaction.radius:
            return false
        rings += 1
        ringing = 0
        return true
    if action == "cast":
        return false
    var next_dir := key if DIR.has(key) else direction
    var next := "idle" if key == "stop" else "cast" if key == "cast" else "walk"
    if next_dir == direction and next == action:
        return false
    if next == "cast":
        casts += 1
    hit = false
    direction = next_dir
    action = next
    elapsed = 0
    carry = 0
    return true

func advance(ms: float):
    clock_ms += ms
    elapsed += ms
    if ringing >= 0:
        ringing += ms
        if ringing >= duration($Prop,"interact"):
            ringing = -1
    if action == "cast":
        var length := duration($Hero,motion())
        if elapsed >= length:
            elapsed -= length
            action = "idle"
    elif action == "walk":
        carry += ms
        while carry >= 16:
            carry -= 16
            var dst: Vector2i = foot + DIR[direction]
            var board: Dictionary = settings.board
            if dst.x < 0 or dst.y < 0 or dst.x >= board.columns*board.tile or dst.y >= board.rows*board.tile or walls.has(dst / int(board.tile)):
                hit = true
                carry = 0
                break
            foot = dst
            hit = false
    draw_pose()

func _unhandled_key_input(event: InputEvent):
    if not event.is_pressed() or event.is_echo():
        return
    if event.keycode == KEY_P:
        paused = not paused
        get_window().title = "PixelForge | Paused" if paused else "PixelForge"
    elif not paused:
        if event.keycode == KEY_SPACE:
            command("cast")
        if event.keycode == KEY_E:
            command("interact")

func _process(delta: float):
    if paused or not get_window().has_focus():
        return
    if Input.is_action_pressed("ui_up") or Input.is_key_pressed(KEY_W):
        command("N")
    elif Input.is_action_pressed("ui_down") or Input.is_key_pressed(KEY_S):
        command("S")
    elif Input.is_action_pressed("ui_left") or Input.is_key_pressed(KEY_A):
        command("W")
    elif Input.is_action_pressed("ui_right") or Input.is_key_pressed(KEY_D):
        command("E")
    else:
        command("stop")
    advance(minf(delta*1000.0,64.0))
