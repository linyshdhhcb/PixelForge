"""Run against a test instance launched with a loopback-only WebView2 debug port."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import sys,time,urllib.request

port=int(sys.argv[1])
phase=int(sys.argv[2])
target=Path(__file__).resolve().parents[2]/"artifacts"/"windows"
target.mkdir(exist_ok=True,parents=True)
origin=f"http://127.0.0.1:{port}"
with sync_playwright() as pw:
    for attempt in range(120):
        try:
            urllib.request.urlopen(origin+"/json/version",timeout=1).close()
            break
        except OSError:
            time.sleep(.5)
    browser=pw.chromium.connect_over_cdp(origin)
    ctx=browser.contexts[0]
    page=ctx.pages[0] if ctx.pages else ctx.wait_for_event("page")
    if phase>=3:
        for _ in range(300):
            candidates=[p for p in ctx.pages if p.url.startswith("http://127.0.0.1:")]
            if candidates:
                page=candidates[0]
                break
            browser.is_connected()
            try:ctx.pages[0].wait_for_timeout(200)
            except Exception:time.sleep(.2)
    page.set_default_timeout(60000)
    if phase==1:
        page.get_by_role("heading",name="PixelForge").wait_for()
        assert page.title()=="PixelForge"
    else:
        page.locator(".pf-brief textarea").wait_for()
    if phase>=2:
        from urllib.parse import urlsplit
        root=urlsplit(page.url)
        assert root.hostname=="127.0.0.1"
        for route in ["studio","settings","library",""]:
            r=page.goto(f"{root.scheme}://{root.netloc}/"+route,wait_until="domcontentloaded")
            assert r and r.ok
            page.wait_for_function("document.body.innerText.length>40")
            assert "Application error" not in page.locator("body").inner_text()
            print(route or "home",r.status)
        page.locator(".pf-brief textarea").wait_for()
    if phase==6:
        import subprocess,tempfile
        pid=(Path(tempfile.gettempdir())/"pfdesk6.pid").read_text().strip()
        with page.expect_event("dialog") as event:
            subprocess.run([sys.executable,"desktop/tests/control.py",pid,"诊断"],check=True)
        print(event.value.message)
        assert "codex.exe" in event.value.message and "未发现" in event.value.message
        event.value.accept()
    if phase==5:
        url=f"http://{root.netloc}"
        r=ctx.request.post(url+"/api/v1/projects",data={"name":"Desktop import"})
        assert r.status==201,r.status
        page.goto(url+"/library?project="+r.json()["project"]["id"])
        page.get_by_role("link",name="导入骨骼模型").click()
        page.get_by_label("模型文件").set_input_files("tests/fixtures/rig-import/Fox.glb")
        page.get_by_label("素材许可").select_option("CC-BY-4.0")
        page.get_by_role("button",name="导入模型").click()
        page.get_by_label("原始动画").wait_for()
        assert page.get_by_label("原始动画").locator("option").count()==3
        ctx.new_cdp_session(page).send("Browser.setDownloadBehavior",{"behavior":"default"})
        name="pf"+str(time.time_ns())
        for suffix in [""," (1)"]:
            page.evaluate("""name=>{let a=document.createElement('a');a.download=name+'.json';a.href=URL.createObjectURL(new Blob(['{"ok":1}'],{type:'application/json'}));a.click()}""",name)
            dest=target/"test-desktop"/"downloads"/(name+suffix+".json")
            for _ in range(40):
                if dest.exists() and dest.stat().st_size:break
                page.wait_for_timeout(100)
            assert dest.read_bytes()==b'{"ok":1}'
        print("Fox and duplicate downloads OK")
    print("WebView2",phase,page.title(),page.viewport_size)
    page.screenshot(path=target/f"phase-{phase}.png")
