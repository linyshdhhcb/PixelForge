"""Run only on a fresh QA installation with local Codex ACP selected in the dev workspace."""
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
from pathlib import Path
import json,urllib.request
with sync_playwright() as pw:
    browser=pw.chromium.connect_over_cdp("http://127.0.0.1:9479")
    ctx=browser.contexts[0]
    page=next(p for p in ctx.pages if p.url.startswith("http://127.0.0.1:"))
    url="http://"+urlsplit(page.url).netloc
    endpoint=url+"/api/v1/settings"
    original=ctx.request.get(endpoint).json()
    assert original["revision"] is None
    agent=json.load(urllib.request.urlopen("http://127.0.0.1:3001/api/v1/settings"))["agent"]
    cmd=agent["command"]
    assert agent["mode"]=="local" and Path(cmd["command"]).name=="node.exe"
    assert len(cmd["args"])==1 and "codex-acp" in cmd["args"][0] and cmd["args"][0].endswith("index.js")
    response=ctx.request.put(endpoint,data={"revision":None,"agent":agent})
    assert response.ok,response.status
    page.reload()
    page.locator(".pf-brief textarea").fill("只生成一个独立 32×32 像素游戏道具 PNG，透明背景。琥珀金色剑柄、蓝宝石护手的冰霜短剑，斜向右上，深色描边，轮廓清晰。使用 PixelBolt，不要其他素材。")
    with page.expect_response(lambda r:"/projects/launch" in r.url,timeout=90000) as event:
        page.locator(".pf-brief-submit").click()
    result=event.value
    print(result.status,result.json().get("project",{}).get("id"),result.json().get("creationId"))
    assert result.ok
