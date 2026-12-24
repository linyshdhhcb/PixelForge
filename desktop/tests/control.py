import ctypes as c,sys,time,subprocess
u=c.windll.user32
u.GetMenu.restype=c.c_void_p
u.GetSubMenu.restype=c.c_void_p

pid=int(sys.argv[1])
windows=[]
@c.WINFUNCTYPE(c.c_int,c.c_void_p,c.c_void_p)
def collect(h,_):
    owner=c.c_ulong()
    u.GetWindowThreadProcessId(h,c.byref(owner))
    if owner.value==pid and u.IsWindowVisible(h): print(h,u.GetMenu(h),u.GetMenuItemCount(u.GetMenu(h)))
    if owner.value==pid and u.GetSubMenu(u.GetMenu(h),0):windows.append(h)
    return 1
u.EnumWindows(collect,0)
h=windows[0]
def menu(label):
    sub=u.GetSubMenu(u.GetMenu(h),0)
    for i in range(u.GetMenuItemCount(sub)):
        buf=c.create_unicode_buffer(150)
        u.GetMenuStringW(sub,i,buf,150,1024)
        print(h,sub,buf.value)
        if label in buf.value:
            assert u.PostMessageW(h,273,u.GetMenuItemID(sub,i),0)
            return
    raise ValueError(label)
if sys.argv[2]=="test":
    u.PostMessageW(h,16,0,0)
    time.sleep(1)
    assert not u.IsWindowVisible(h)
    subprocess.run([sys.argv[3]],timeout=10,check=True)
    time.sleep(1)
    assert u.IsWindowVisible(h)
    menu("任务")
    time.sleep(2)
    import urllib.request,json
    assert any("/studio/logs" in x["url"] for x in json.load(urllib.request.urlopen("http://127.0.0.1:9474/json/list")))
    print("hide, single instance restore, tasks OK")
    menu("退出")
else:menu(sys.argv[2])
