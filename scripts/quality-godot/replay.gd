extends SceneTree

func _initialize():
    call_deferred("run")

func run():
    var replay = JSON.parse_string(FileAccess.get_file_as_string("res://qa/trace.json"))
    var actor = load("res://Main.tscn").instantiate()
    root.add_child(actor)
    actor.set_process(false)
    if replay.digest != actor.settings.digest:
        quit(2)
        return
    var actual := []
    for i in replay.commands.size():
        var input = replay.commands[i]
        var accepted = actor.command(input.input)
        actor.advance(input.ms)
        var expected = replay.trace[i]
        var sample := {
            "foot":[actor.foot.x, actor.foot.y], "revision":actor.settings.moves[actor.motion()].revisionId,
            "action":actor.action, "frame":actor.get_node("Hero").frame,
            "hit":actor.hit, "direction":actor.direction, "rings":actor.rings, "casts":actor.casts,
            "time":actor.clock_ms, "accepted":accepted, "elapsed":actor.elapsed
        }
        actual.append(sample)
        for k in sample:
            if k == "foot":
                if actor.foot == actor.point(expected.foot):
                    continue
            elif sample[k] == expected[k]:
                continue
            print("MISMATCH ",i, " ", k, " ", sample[k], " vs ", expected[k])
            quit(3)
            return
    var file := FileAccess.open("res://qa/results.json", FileAccess.WRITE)
    file.store_string(JSON.stringify(actual))
    file.close()
    print("PASS ", actual.size(), " commands, casts ",actor.casts,", rings ",actor.rings,", digest ",replay.digest)
    quit(0)
