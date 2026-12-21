from pathlib import Path
import sqlite3,json,shutil
from PIL import Image
db=sqlite3.connect('file:../../data/studio.sqlite?mode=ro',uri=True)
for raw, in db.execute("select output_json from asset_plan_outputs where project_id='prj_c97ca7512df342a98d402f1f9e5f445f'"):
 o=json.loads(raw);h=o['sha256'];k=o['title'][:4]
 print(o['title'],o['width'],o['height'])
 if k in ['X00'+str(i) for i in range(1,9)]:
  size=128 if k in ('X006','X007') else 64
  file='../../data/blobs/sha256/'+h[:2]+'/'+h
  assert Image.open(file).size==(size,size)
  shutil.copyfile(file,'assets/'+k+'.png')
