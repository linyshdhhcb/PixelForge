let backdrop
function interior(){
 let seed=86
 const rand=n=>{seed=seed*16807%2147483647;return Math.floor(seed/2147483647*n)}
 const dark='#301f29',wood='#6d392c',gold='#dfa755'
 function box(a,b,w,h,...colors){colors.forEach((color,i)=>rect(a+i,b+i,w-2*i,h-2*i,color))}
 rect(0,0,640,368,'#0e2329')
 for(let i=0;i<520;i++)rect(rand(640),rand(368),rand(8)+1,1,'#24505266')
 for(let a of [55,585]){
 for(let j=0;j<5;j++){
 let u=a+rand(50)-25
 for(let b=330;b>0;b-=34){
 let col=['#163838','#1e4842','#28584a'][j%3]
 rect(u,b-32,5,31,col);rect(u-1,b-34,7,2,col)
 for(let d of [-1,1])for(let i=0;i<15;i++)rect(u+2+d*i,b-29-i,3,Math.ceil(Math.sin(i*.21)*4),col)
 }
 }}
 box(74,12,492,326,'#09191e',dark,wood,'#af6436',dark)
 rect(86,27,468,291,dark)
 for(let j=0;j<15;j++){
 let b=138+j*12
 for(let a=88-(j%3)*26;a<552;a+=78){
 let l=Math.max(88,a),w=Math.min(552,a+77)-l
 if(w<1)continue
 rect(l,b,w,11,['#a45b39','#a8603c','#995034','#ad6440'][rand(4)])
 rect(l,b,w,1,'#d28954')
 for(let n=0;n<6;n++)rect(l+rand(w),b+2+rand(8),rand(10)+2,1,n%2?'#73362252':'#fda66342')
 }}
 for(let a=88;a<540;a+=24)box(a,26,24,112,dark,'#87432d','#723627')
 for(let a of [99,181,263,299,381,463])box(a,40,78,83,dark,gold,wood,'#47332f','#e6ae66','#eaaf65')
 for(let a of [99,181,263,299,381,463]){
 for(let b=48;b<117;b+=13)rect(a,b,77,2,'#af6437')
 for(let i=4;i<77;i+=13)rect(a+i,40,2,82,'#af6437')
 }
 for(let b of [25,120,132])box(86,b,468,10,dark,wood,'#b96637',wood)
 // Lacquer pillars and brass collars
 for(let a of [80,216,404,540]){
 box(a,29,20,120,dark,wood,'#b05c35','#94412d');rect(a+4,34,3,96,'#d58045')
 for(let b of [36,126,135])box(a-2,b,24,7,dark,gold,wood)
 }
 for(let a of [80,540])box(a,145,20,177,dark,wood,'#ac5930','#65352e')
 // Moon window
 for(let [r,col] of [[56,dark],[54,gold],[53,wood],[49,dark],[47,'#8ddad5']])oval(320,81,r,r,col)
 for(let j=-46;j<=46;j++){
 let w=Math.floor(Math.sqrt(47**2-j*j))
 for(let i=-w;i<=w;i++){
 let col=j<-14?'#83c6cb':j<1?'#aadeda':'#ffe1a0'
 if((i+14)**2+(j+13)**2<125)col='#fff3b1'
 if(j>6+Math.sin(i*.12)*12-Math.abs(i)*.25)col='#65a5a2'
 if(j>17+Math.sin(i*.15)*8-Math.abs(i)*.4)col='#377876'
 if(j>28+Math.cos(i*.19)*6-Math.abs(i)*.34)col='#20535a'
 rect(320+i,81+j,1,1,col)
 }}
 for(let i of [-35,35])rect(319+i,50,3,62,wood)
 for(let b of [62,100])rect(277,b,86,2,wood)
 for(let j=0;j<24;j++)rect(269-j,142+j*3,102+j*2,3,'#ffdf7f22')
 for(let a of [80,540]){rect(a,146,30,170,'#211b3040')}
 // Woven runner and jade carpet
 box(277,226,86,107,dark,gold,wood,'#a44838')
 for(let a of [282,355])rect(a,229,3,100,gold)
 box(216,168,208,98,dark,gold,'#3c2925','#244743','#37786a','#163b40',gold,'#1f4748','#28635b')
 for(let j=0;j<21;j++)for(let b of [173,258])rect(223+j*9,b,4,3,gold)
 for(let a of [228,412])for(let b of [180,252]){
 box(a-5,b-5,11,11,gold,'#254840','#31756a')
 rect(a-1,b-1,3,3,gold)
 }
 for(let j=0;j<4;j++)oval(320,215,62-j*3,39-j*2,['#203c3e',gold,'#204040','#327266'][j])
 for(let a of [76,365])box(a,312,199,17,dark,wood,'#bd7646','#793d2e')
 for(let b of [315,325,335])box(276,b,88,11,dark,'#e6a756','#974e32')
 for(let [id,a,b,w] of [['B023',176,151,86],['B024',464,168,76],['B022',320,246,76]]){
 oval(a,b-6,w/2,7,'#34182b72');ctx.drawImage(pics[id],a-w/2,b-w,w,w)
 }
 for(let a of [121,519]){
 oval(a,282,18,6,'#3e1e26aa')
 box(a-12,259,24,22,dark,gold,'#235454','#398279')
 box(a-15,257,30,6,dark,'#efc275','#2c6761')
 for(let j=-3;j<=3;j++)for(let i=0;i<27;i++){
 let m=Math.sin(i/27*Math.PI)*4
 rect(a+j*i*.26-m,256-i+Math.abs(j)*3,2*m+1,2,j%2?'#2b7754':'#489352')
 rect(a+j*i*.26,256-i+Math.abs(j)*3,1,2,'#9bbb50')
 }}
 for(let a of [120,252,388,520]){
 rect(a-1,24,2,30,dark);rect(a-1,80,2,15,gold)
 for(let [w,h,col] of [[12,17,dark],[11,16,'#d64b27'],[8,15,'#ff812c'],[5,15,'#ffcf5e']])oval(a,68,w,h,col)
 for(let b of [51,81])box(a-8,b,16,5,dark,gold,wood)
 }
 backdrop=ctx.getImageData(0,0,640,368)
}
function room(t){
 if(!backdrop)interior()
 else ctx.putImageData(backdrop,0,0)
 for(let a of [120,252,388,520]){
 let glow=ctx.createRadialGradient(a,68,1,a,68,45+Math.sin(t*3+a)*3)
 glow.addColorStop(0,'#ffdb6e88');glow.addColorStop(1,'#ff7d0000');rect(a-50,18,100,100,glow)
 }
 for(let i=0;i<36;i++)rect(160+(i*97)%320+5*Math.sin(t+i),265-(i*17+t*8)%177,1,2,'#fff2a586')
 if(path.length){let [a,b]=path[0];oval(a,b,6,2,'#ffe99195')}
}



