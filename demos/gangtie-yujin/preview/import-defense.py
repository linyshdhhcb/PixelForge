from pathlib import Path
import sqlite3,json,shutil
from PIL import Image
db=sqlite3.connect('file:../../data/studio.sqlite?mode=ro',uri=True)
for raw, in db.execute("select output_json from asset_plan_outputs where project_id='prj_89c57e094bf44325a3140dd986ede483'"):
 o=json.loads(raw);h=o['sha256'];k=o['title'][:4]
 print(o['title'],o['width'],o['height'])
 if k in ['D00'+str(i) for i in range(1,7)]:shutil.copyfile('../../data/blobs/sha256/'+h[:2]+'/'+h,'assets/'+k+'.png')
for raw, in db.execute("select output_json from asset_plan_outputs where project_id='prj_f56a2bc83ea94cd6b74a0c6756d6ceaf'"):
 o=json.loads(raw);h=o['sha256']
 print(o['title'],o['width'],o['height'])
 if o['width']==o['height']==32:shutil.copyfile('../../data/blobs/sha256/'+h[:2]+'/'+h,'assets/D005.png')
