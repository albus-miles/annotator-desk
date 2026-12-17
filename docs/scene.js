// Original geometric illustration for the sample. All coordinates are in
// screenshot pixels. The demo and the examples use the same artwork.
export const dimensions = { width: 1100, height: 720 };
export const cta = { x: 48, y: 527, width: 216, height: 75 };
export const target = { x: 49, y: 395, width: 216, height: 75 };

export function drawPostcard(canvas, updated=false, variant=0) {
  const {width,height}=dimensions;
  Object.assign(canvas,dimensions);
  const c=canvas.getContext('2d');
  const rect=(x,y,w,h,color,r=0)=>{
    c.fillStyle=color;c.beginPath();c.roundRect(x,y,w,h,r);c.fill();
  };
  const disc=(x,y,r,color)=>{c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill();};
  const poly=(pts,color)=>{
    c.fillStyle=color;c.beginPath();c.moveTo(...pts[0]);
    for (const [x,y] of pts.slice(1)) c.lineTo(x,y);
    c.closePath();c.fill();
  };
  const line=(coords,color,w=2)=>{
    c.strokeStyle=color;c.lineWidth=w;c.beginPath();
    c.moveTo(...coords[0]); for(const p of coords.slice(1))c.lineTo(...p);
    c.stroke();
  };
  const label=(text,x,y,font,color='#192d32',align='left')=>{
    c.fillStyle=color;c.font=font;c.textAlign=align;c.fillText(text,x,y);
  };
  const ink='#1d3135', ivory='#fffaee';
  const palette=[
    ['#a9d4e7','#2263a0','#164979','#ffb960','#dc613d','#0a544e','#15373b'],
    ['#ffceb1','#628a95','#285372','#f36648','#ce5361','#1d6456','#223840'],
    ['#facf74','#648ab0','#285485','#ffefad','#f07e3b','#456741','#273e47']
  ][variant%3];
  const [sky,water,shadow,sun,coral,green,dark]=palette;
  rect(0,0,width,height,ivory);
  rect(0,0,width,83,ink);
  disc(70,41,19,sun);poly([[49,52],[64,37],[77,47],[89,31],[93,62],[49,62]],ink);
  label('Postcards',104,51,'bold 28px Georgia',ivory);
  const chapters=['Guides','Journal','About'];
  chapters.forEach((t,i)=>label(t,724+i*125,50,'21px Arial',ivory));
  rect(718,63,75,2,sun);
  const title=['Amalfi','Sicily','Capri'][variant%3];
  label('THE WEEKEND GUIDE',60,181,'bold 20px Arial','#4e6766');
  label(title,55,312,'italic 116px Georgia',ink);
  label('Italy    /    3 days    /    2 nights',62,370,'25px Arial','#506667');
  const y=updated?405:537;
  rect(59,y,194,55,ink,28);
  label('See trips',85,y+36,'bold 23px Arial',ivory);
  line([[193,y+28],[223,y+28]],ivory,2.5);line([[213,y+18],[223,y+28],[213,y+38]],ivory,2.5);
  rect(60,636,340,1,'#b4bfaf');
  label('01',60,680,'bold 20px Arial');label('/  03',94,680,'20px Arial','#6a7871');
  line([[343,673],[387,673]],ink);line([[375,662],[387,673],[375,684]],ink);
  c.save();
  c.beginPath();c.rect(452,83,648,637);c.clip();
  rect(452,83,648,637,sky);
  disc(896,231,93,sun);
  poly([[451,301],[586,213],[674,298],[752,258],[896,350],[1099,224],[1100,455],[452,455]],'#749fae');
  poly([[452,367],[662,289],[747,343],[818,316],[899,365],[1010,315],[1100,348],[1100,476],[452,455]],'#46768a');
  rect(452,398,648,322,water);
  poly([[1099,214],[1048,232],[1012,337],[910,376],[868,415],[1100,415]],shadow);
  poly([[452,349],[561,351],[647,416],[766,458],[709,482],[452,498]],shadow);
  // Small horizon strokes, a lateen sail and its reflection.
  let seed=122+variant;
  const random=()=>{seed=(seed*16807)%2147483647;return seed/2147483647;};
  for(let i=0;i<62;i++){
    const x=500+random()*590,y=418+random()*302;
    rect(x,y,8+random()*62,1+random()*3,i%3?'#eafeff60':'#122b5355');
  }
  line([[889,443],[889,540]],ivory,2);
  poly([[884,453],[884,526],[829,526]],'#ffe8a7');
  poly([[895,469],[935,526],[895,526]],ivory);
  poly([[818,535],[945,535],[927,548],[840,548]],'#132f43');
  rect(842,555,84,4,'#fffcbe88');
  const villa=(x,y,w,h,main,roof)=>{
    rect(x,y,w,h,main);
    poly([[x+w*.69,y],[x+w,y],[x+w,y+h],[x+w*.69,y+h]],'#8a39514f');
    poly([[x-6,y],[x+w*.32,y-18],[x+w-17,y-18],[x+w+7,y]],roof);
    for (let i=0;i<2;i++) for(let k=0;k<2;k++){
      rect(x+11+i*w*.32,y+13+k*h*.4,w*.14,h*.2,dark,1);
      rect(x+9+i*w*.32,y+14+k*h*.4,w*.04,h*.2,ivory);
    }
  };
  const tree=(x,y,w,h)=>{
    rect(x-2,y,4,h,dark);c.fillStyle=green;c.beginPath();c.ellipse(x,y+h*.38,w,h*.45,0,0,Math.PI*2);c.fill();
    poly([[x-1,y],[x+w*.6,y+h*.8],[x-2,y+h*.85]],dark);
  };
  poly([[452,242],[549,301],[637,381],[735,476],[659,539],[452,580]],dark);
  tree(513,230,14,133);tree(538,235,8,80);
  villa(460,308,88,96,'#ffebb7',coral);
  villa(526,355,97,95,'#ffb065','#994037');
  villa(455,397,92,113,'#ea7f61','#9b3f48');
  tree(650,346,10,111);
  villa(593,429,112,105,'#ffe8ad',coral);
  tree(746,434,13,102);
  poly([[451,468],[588,499],[720,493],[830,562],[810,601],[676,635],[452,630]],green);
  villa(487,523,169,157,'#ffd988',coral);
  villa(623,582,127,134,'#f88b65','#a23d32');
  tree(554,508,23,210);tree(769,538,15,178);
  poly([[448,582],[535,646],[656,661],[828,687],[966,720],[452,720]],dark);
  poly([[1100,522],[1025,590],[930,712],[909,720],[1100,720]],green);
  for(let i=0;i<34;i++)disc(891+random()*247,670+random()*87,9+random()*30,i%3?dark:green);
  for(let i=0;i<20;i++)disc(948+random()*145,659+random()*61,4+random()*7,i%2?'#ffa457':'#ff7256');
  for(const [x,y] of [[725,182],[761,166],[973,151]]){
    line([[x-13,y-6],[x,y],[x+12,y-7]],dark,3);
  }
  c.restore();
  return canvas;
}
