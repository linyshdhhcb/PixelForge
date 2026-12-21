extends Node2D
var scene = JSON.parse_string(FileAccess.get_file_as_string("res://scene.json"))
var pos = Vector2(224,264)
var facing = "S"
var action = "idle"
var elapsed = 0.0
var magic = 0.0
var portal = 0.0

func _process(dt):
 var v = Input.get_vector("ui_left","ui_right","ui_up","ui_down")
 pos = (pos + v * dt * 95).clamp(Vector2(25,100),Vector2(423,307))
 if v != Vector2.ZERO:
  facing = ("E" if v.x > 0 else "W") if abs(v.x)>abs(v.y) else ("S" if v.y>0 else "N")
 if Input.is_key_pressed(KEY_SPACE):
  magic = 0.45
 if Input.is_key_pressed(KEY_E) and pos.distance_to(Vector2(224,120))<62:
  portal = 1.2
 elapsed += dt
 magic -= dt
 portal -= dt
 action = "cast" if magic>0 else ("walk" if v != Vector2.ZERO else "idle")
 queue_redraw()

func picture(item):
 return load("res://"+item.sha256+".png")

func animate(item,at):
 var f = item.frames[int(elapsed*10)%item.frames.size()].rect
 var size = Vector2(f[2],f[3])
 draw_texture_rect_region(picture(item),Rect2(at-size/2,size),Rect2(Vector2(f[0],f[1]),size))

func _draw():
 for x in range(14):
  for y in range(10):
   draw_texture(picture(scene.board),Vector2(x*32,y*32))
 for o in scene.objects:
  draw_texture(picture(o),Vector2(o.offset[0],o.offset[1]))
 if portal>0:
  animate(scene.interaction,Vector2(224,72))
 animate(scene.moves[facing+"-"+action],pos-Vector2(0,26))
 if magic>0:
  animate(scene.spell,pos+Vector2(10,-44))
