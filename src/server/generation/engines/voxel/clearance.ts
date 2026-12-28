import type { SharedPart } from "@/contracts/voxel";

// Measurements on occupied cells, before paint. Scores never come from layer
// names or dark colors. Scale the minimum readable gap with the design grid.
export function checkClearance(subject:string, layers:SharedPart[], data:Uint8Array, n:32|48) {
  const scale=n/32, gap=Math.round(2*scale);
  const front=new Uint8Array(n*n), heights=new Uint8Array(n);
  for(let i=0;i<data.length;i++) if(data[i]) {
    front[i%(n*n)]=1;
    const x=i%n, y=Math.floor(i/n)%n;
    heights[x]=Math.max(heights[x]!,y+1);
  }
  const h=Math.max(...heights);
  if (/crenell?at|battlement|merlons|城垛|垛口/iu.test(subject)) {
    // The upper edge must descend between teeth, with sky above the valley.
    let notch=false;
    for(let x=1;x<=n-gap-1;x++) {
      const low=Math.max(...heights.subarray(x,x+gap));
      if (low<h*.55) continue;
      if (Math.max(...heights.subarray(0,x))>=low+gap &&
          Math.max(...heights.subarray(x+gap))>=low+gap) notch=true;
    }
    if (!notch) return "No sky gap in the battlement outline. Finish with two separate cut boxes through the full Z depth from three cells below the roofline to y=31. Leave raised stone teeth between them.";
  }
  if (/raised (?:carrying )?handle|(?:carry|arched|loop|overhead|bail|u-shaped) handle|提手|提梁/iu.test(subject) ||
      layers.some(p=>p.shape==="handle")) {
    const width=Math.round(4*scale), height=Math.round(3*scale);
    let open=false;
    for(let y=0;y+height<h && !open;y++) for(let x=1;x+width<n;x++) {
      let clear=true;
      for(let row=y;row<y+height && clear;row++) {
        const line=front.subarray(row*n,(row+1)*n);
        clear=!line.subarray(x,x+width).includes(1) && line.subarray(0,x).includes(1) && line.subarray(x+width).includes(1);
      }
      if(clear && heights.subarray(x,x+width).every(top=>top>y+height)) {open=true;break;}
    }
    if(!open) return "No clear space inside the handle in front view. Use a tall handle arch and a final cut through all Z across its center. Leave an empty window at least 5 wide by 4 high under the top bar.";
  }
  if (/open[ -]top|open (?:mouth|rim)|敞口|开口朝上/iu.test(subject)) {
    const shell=layers.filter(p=>p.shape==="bowl").sort((a,b)=>
      (b.bounds[4]!-b.bounds[1]!)-(a.bounds[4]!-a.bounds[1]!))[0];
    if (shell) {
      const [x,y,z,X,Y,Z]=shell.bounds as [number,number,number,number,number,number];
      const cx=Math.floor((x+X+1)*scale/2), cz=Math.floor((z+Z+1)*scale/2);
      const radius=Math.floor(Math.min(X-x,Z-z)*scale/6);
      for(let u=cx-radius;u<=cx+radius;u++) for(let v=cz-radius;v<=cz+radius;v++)
        for(let j=Math.ceil((y+Y+1)*scale/2);j<n;j++) if(data[u+n*(j+v*n)])
          return "The open bowl is filled. Remove the insert or cut the center out down to the base. Do not paint a solid dark disk.";
    }
  }
  return undefined;
}
