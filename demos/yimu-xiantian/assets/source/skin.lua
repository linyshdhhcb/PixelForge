local function canvas(n,w,h,fn)
 local sp=Sprite(w,h,ColorMode.RGB)
 local im=sp.cels[1].image
 local function box(x,y,a,b,c)
  local col=Color{r=tonumber(c:sub(1,2),16),g=tonumber(c:sub(3,4),16),b=tonumber(c:sub(5,6),16)}

  for j=math.max(0,y),math.min(y+b-1,h-1) do
   for i=math.max(0,x),math.min(x+a-1,w-1) do im:drawPixel(i,j,col) end
  end
 end
 fn(box)
 sp:saveAs(app.fs.joinPath(app.params.dir,n..'.aseprite'))
 sp:saveCopyAs(app.fs.joinPath(app.params.dir,n..'.png'))
 sp:close()
end
math.randomseed(55)
local palettes={
 timber={'311c27','6a3427','f4b55b','c17539','834428','643228','f1bc70','8c5237','452934','53302c'},
 silk={'361e28','764029','fabf61','bd7232','874629','fecc7c','593834','b77841','edbf7e','fff0bf'},
 recess={'502e2d','ae6c39','ffe193','633b2c','98552e','ae743f','c88f50','dda963'},
 jade={'402130','edab4c','fff1a0','844427','175057','3a9882','1b685f','205753'},
 tea={'4c2830','a36638','ffdf8b','cb863e','f4b859','e49b49','c27333'},
 darkjade={'372431','824628','e7a64e','ffe087','8f522a','142f38','488677','244747','163639'}
}
for n,p in pairs(palettes) do
 canvas(n,48,48,function(b)
  for k,c in ipairs(p) do
   local i=k-1
   local r=math.max(0,4-math.floor(i/2))
   b(i+r,i,48-2*(i+r),48-2*i,c);b(i,i+r,48-2*i,48-2*(i+r),c)
  end
  local light=({silk='f8e4ae',timber='66372d',jade='2a625b',tea='d58a40',recess='dba15b',darkjade='1b4040'})[n]
  for i=1,75 do b(math.random(10,36),math.random(11,36),math.random(1,3),1,light) end
  if n=='timber' or n=='silk' then
   for j=1,8 do
    local a=math.random(10,33)
    b(a,3,3,1,'e29745');b(a,44,4,1,'d6893e')
   end
  end
  if n=='jade' then
   for _,x in ipairs({3,42}) do for _,y in ipairs({3,42}) do
    b(x,y,3,3,'ffc562');b(x+1,y+1,1,1,'fff8bd')
   end end
  end
 end)
end
canvas('mountains',480,270,function(b)
 local sky={'24415c','2d546b','3e6e7d','508584','699993','a5b494','e6c38c'}
 for i,c in ipairs(sky) do b(0,(i-1)*22,480,24,c) end
 for i=1,92 do b(math.random(0,480),math.random(0,78),1,1,'ffe9bf') end
 for j=-16,16 do local w=math.floor(math.sqrt(256-j*j));b(45-w,57+j,2*w+1,1,'ffdf9d') end
 for k,c in ipairs({'4e777b','32586a','254656','193746','102c36'}) do
  for x=0,479 do
   local y=math.floor(86+k*26+23*math.sin(x*.048+k*5)+13*math.sin(x*.12+k)+5*math.sin(x*.29)+math.random(-2,2))
   b(x,y,1,270-y,c)
   if k>=3 and x%6==0 then
    local a=math.random(8,33)
    for j=0,a do local w=math.floor(j*.18);b(x-w,y-a+j,2*w+1,1,c) end
   end
  end
 end
 for i=1,60 do b(math.random(0,460),math.random(232,269),math.random(4,20),1,'173b46') end
end)
