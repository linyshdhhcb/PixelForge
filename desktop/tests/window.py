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
    print("WebView2",phase,page.title(),page.viewport_size)
    page.screenshot(path=target/f"phase-{phase}.png")
