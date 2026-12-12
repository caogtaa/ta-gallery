// Small launch in local coordinates. The bow points along +X.
export function buildLaunch() {
  type Point = [number,number,number];
  const vertices:number[]=[];
  function face(a:Point,b:Point,c:Point,d:Point,hex:number,shade=1){
    for(const p of [a,b,c,a,c,d])vertices.push(...p,shade*(hex>>16)/255,shade*((hex>>8)&255)/255,shade*(hex&255)/255);
  }
  function section(x:number,y:number,z:number,w:number,h:number,d:number,color:number){
    const a:Point=[x-w/2,y,z-d/2],b:Point=[x+w/2,y,z-d/2],c:Point=[x+w/2,y,z+d/2],e:Point=[x-w/2,y,z+d/2];
    const up=([i,j,k]:Point):Point=>[i,j+h,k];
    face(a,b,c,e,color,.5);
    face(up(a),up(b),up(c),up(e),color);
    for(const [l,r,t] of [[a,b,.74],[b,c,.81],[c,e,.97],[e,a,.62]] as const)face(l,r,up(r),up(l),color,t);
  }
  const rim=[[-2,-.64],[.73,-.77],[1.65,-.49],[2.34,0],[1.65,.49],[.73,.77],[-2,.64]];
  const ring=(height:number,s:number):Point[]=>rim.map(([x,z])=>[x*s,height+Math.max(x-.6,0)*.12,z*s]);
  let lower=ring(-.64,.79);
  for(const [height,scale,color] of [[.04,.94,0x16263a],[.46,1,0xff4511],[.55,1.01,0xffefca],[.61,1.02,0x192637]]) {
    const upper=ring(height,scale);
    upper.forEach((p,i)=>{
      const j=(i+1)%rim.length;
      face(lower[i],lower[j],upper[j],p,color,.75+.24*Math.sin(i*1.9));
    });
    lower=upper;
  }
  lower.forEach((p,i)=>face(p,lower[(i+1)%rim.length],[0,.61,0],[0,.61,0],0xe2d6b9));
  section(-.15,.6,0,1.65,.6,1.2,0xfff3d8);
  section(-.15,1.2,0,1.54,.52,1.12,0x12364c);
  for(const x of [-.92,-.17,.61])for(const z of [-.56,.56])section(x,1.2,z,.068,.54,.06,0xfff6e0);
  section(-.15,1.72,0,1.92,.12,1.37,0xfff8ea);
  section(-.42,1.84,0,.055,1.07,.055,0x263342);
  section(-.42,2.62,0,.055,.045,.67,0xfaf3de);
  section(-.62,2.67,0,.38,.2,.022,0xff4e16);
  section(.21,1.84,0,.29,.18,.29,0xf0831d);
  for(const z of [-.71,.71])for(const x of [-1.34,.53])section(x,.17,z,.21,.57,.19,0x202731);
  return new Float32Array(vertices);
}
