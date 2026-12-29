"""Opt-in live test. Creates a local project and consumes configured Agent calls."""
from playwright.sync_api import sync_playwright,expect
from pathlib import Path
import time,json,hashlib,sys,re

origin="http://127.0.0.1:3001"
folder=Path("artifacts/pipeline")/(sys.argv[1] if len(sys.argv)>1 else "farm-"+str(time.time_ns()//1000000))
ids=folder/"ids.json"
if len(sys.argv)>1 and (not re.fullmatch(r"farm-\d+",sys.argv[1]) or not ids.is_file()):
    raise ValueError("Resume requires an existing farm run")
folder.mkdir(exist_ok=True,parents=True)
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    p=browser.new_page(locale="zh-CN",accept_downloads=True)
    if not ids.exists():
        p.goto(origin)
        p.locator(".pf-launch-mode select").select_option("idle-four")
        p.locator(".pf-brief textarea").fill("一亩仙田，青白衣小药师，黑色发髻、金簪、蓝色腰带、红药囊，深色布靴。四向待机，轻微呼吸。")
        p.screenshot(path=folder/"home.png")
        with p.expect_response(lambda r:"/projects/launch" in r.url) as response:
            p.locator(".pf-brief-submit").click()
        assert response.value.ok
        launch=response.value.json()
        ids.write_text(json.dumps(dict(project=launch["project"]["id"],creation=launch["creationId"])))
    record=json.loads(ids.read_text())
    project=record["project"]
    base=origin+"/api/v1/projects/"+project
    print(folder,project,flush=True)
    def get(url):
        res=p.request.get(url)
        assert res.ok,(url,res.status)
        return res
    last=None
    for _ in range(240):
        ws=get(base+"/generation/workspace").json()
        if ws["runs"]:
            job=next(j for j in ws["runs"] if j["id"]==record["job"]) if "job" in record else ws["runs"][0]
            if "job" not in record:
                record["job"]=job["id"]
                ids.write_text(json.dumps(record))
            if job["state"]!=last:
                print(job["id"],job["state"],flush=True)
                last=job["state"]
            if last not in ("queued","running"):break
        time.sleep(3)
    else:raise TimeoutError("Generation did not finish")
    run=get(origin+job["statusUrl"]).json()
    (folder/"result.json").write_text(json.dumps(run),encoding="utf8")
    assert last=="succeeded" and len(run["slots"])==4
    assert run["job"]["projectId"]==project and run["job"]["state"]=="succeeded"
    starts=[event["details"] for event in run["events"] if event["kind"]=="slot.started"]
    assert len(starts)==4 and all(not event["fallback"] and event["modelRuns"]>0 for event in starts)
    assert len(run["job"]["parts"])==4 and all(part["submitCount"]>0 and part["remoteState"]=="completed" for part in run["job"]["parts"])
    qa=get(origin+job["statusUrl"]+"/qa").json()
    (folder/"qa.json").write_text(json.dumps(qa),encoding="utf8")
    assert len(qa["slots"])==4 and not qa["findings"],qa["findings"]
    library=get(base+"/generation/motion-sets").json()
    assert len(library["characters"])==1 and len(library["clips"])==4
    (folder/"characters.json").write_text(json.dumps(library),encoding="utf8")
    p.goto(origin+"/studio/projects/"+project+"/review")
    lab=p.locator("details").filter(has=p.locator("summary",has_text="角色测试场"))
    lab.locator("summary").first.click()
    lab.locator("summary").filter(has_text="来源修订").click()
    assert p.request.get(base+"/generation/motion-sets/rev_missing/layers").status==404
    for slot in run["slots"]:
        a=slot["artifact"]
        assert slot["executionState"]=="published"
        assert any(c["revisionId"]==a["revisionId"] for c in library["clips"])
        stem=slot["id"].split(":")[-1]
        for ext,field,key in [("png","fileId","sha256"),("json","metadataFileId","metadataSha256")]:
            blob=get(base+"/media/"+a[field]+"/download?format="+ext).body()
            assert hashlib.sha256(blob).hexdigest()==a[key]
            (folder/(stem+"."+ext)).write_bytes(blob)
        with p.expect_download() as download:
            lab.locator('a[href*="'+a["revisionId"]+'/layers"]').click()
        download.value.save_as(folder/(stem+".zip"))
        lab.get_by_role("button",name=stem[0].upper(),exact=True).click()
        expect(lab.locator("output")).to_contain_text("帧")
    lab.screenshot(path=folder/"lab.png")
    p.goto(origin+"/library?project="+project)
    expect(p.locator(".pf-library-poster").first).to_be_visible(timeout=20000)
    p.screenshot(path=folder/"library.png")
    print("verified",flush=True)
    browser.close()
