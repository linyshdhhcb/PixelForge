"""Exercise native backup confirmation on a test installation only."""
import ctypes as c,sys,time,subprocess,os
from pathlib import Path
snapshots=Path(os.environ['LOCALAPPDATA'])/'com.linyshdhhcb.pixelforge'/'snapshots'
before=set(snapshots.glob('*/manifest.json'))
u=c.windll.user32
pid=int(sys.argv[1])
def respond(button):
    for _ in range(600):
        process=c.windll.kernel32.OpenProcess(4096,0,pid)
        if process:c.windll.kernel32.CloseHandle(process)
        if button==1 and not process:
            assert set(snapshots.glob('*/manifest.json'))-before
            return
        w=u.FindWindowW("#32770","PixelForge")
        owner=c.c_ulong()
        if w and u.IsWindowVisible(w):
            u.GetWindowThreadProcessId(w,c.byref(owner))
            if owner.value==pid and u.GetDlgItem(w,button):
                u.PostMessageW(w,273,button,0)
                return
        time.sleep(.2)
    raise RuntimeError("Dialog not found")
subprocess.run([sys.executable,"desktop/tests/control.py",str(pid),"备份并退出"],check=True)
respond(6)
time.sleep(1)
respond(1)
