import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root=path.dirname(new URL(import.meta.url).pathname);
const out=path.join(root,"evidence");
fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",headless:true,args:["--no-sandbox"]});
const errors=[];
const page=await browser.newPage({viewport:{width:1440,height:940},deviceScaleFactor:1});
page.on("pageerror",e=>errors.push(e.message));
page.on("console",m=>{if(m.type()==="error")errors.push(m.text())});
const target=process.argv[2]||pathToFileURL(path.join(root,"index.html")).href;
await page.goto(target,{waitUntil:"domcontentloaded"});
await page.screenshot({path:path.join(out,"start.png"),fullPage:true});
const read=()=>page.evaluate(()=>window.__CANDY_STATE__);
assert.equal((await read()).state,"READY");
assert.equal(await page.locator(".cell").count(),64);
await page.getByRole("button",{name:"LET'S PLAY"}).click();
assert.equal((await read()).state,"PLAYING");
await page.screenshot({path:path.join(out,"playing.png"),fullPage:true});
function runs(b){const found=[];for(let r=0;r<8;r++)for(let c=0;c<6;c++){const i=r*8+c;if(b[i].color===b[i+1].color&&b[i].color===b[i+2].color)found.push(i)}for(let c=0;c<8;c++)for(let r=0;r<6;r++){const i=r*8+c;if(b[i].color===b[i+8].color&&b[i].color===b[i+16].color)found.push(i)}return found}
function candidates(b){const val=[],inv=[];for(let i=0;i<64;i++)for(const j of [i+1,i+8]){if(j>=64||Math.abs(Math.floor(i/8)-Math.floor(j/8))+Math.abs(i%8-j%8)!==1)continue;const bb=b.map(x=>({...x}));[bb[i],bb[j]]=[bb[j],bb[i]];const hits=runs(bb).length;(hits||bb[i].special||bb[j].special?val:inv).push({pair:[i,j],hits})}return{val:val.sort((a,b)=>b.hits-a.hits).map(x=>x.pair),inv:inv.map(x=>x.pair)}}
async function swap(a,b){await page.locator(".cell").nth(a).click();await page.locator(".cell").nth(b).click()}
let s=await read(), bad=candidates(s.board).inv[0];assert.ok(bad,"invalid move available");
await swap(...bad);
await page.waitForTimeout(300);
let after=await read();
assert.equal(after.moves,s.moves,"invalid swap consumed no move");
assert.equal(after.score,s.score,"invalid swap scored no points");
assert.deepEqual(after.board,s.board,"invalid swap reverted board");
s=after;
let specialTest=false,cascadeTest=false,turns=0;
for(let trial=0;trial<5&&!specialTest;trial++){
 for(let n=0;n<18;n++){
  s=await read();
  if(s.state!=="PLAYING")break;
  let specialMove=null;
  for(let i=0;i<64&&!specialMove;i++)if(s.board[i]?.special)for(const j of [i-8,i-1,i+1,i+8]){
   if(j<0||j>=64||Math.abs(Math.floor(i/8)-Math.floor(j/8))+Math.abs(i%8-j%8)!==1)continue;
   const bb=s.board.map(x=>({...x}));[bb[i],bb[j]]=[bb[j],bb[i]];
   if(!runs(bb).length){specialMove=[i,j];break}
  }
  if(specialMove){
   await swap(...specialMove);
   await page.waitForFunction(prev=>{const x=window.__CANDY_STATE__;return x.turn===prev+1&&(x.state!=="PLAYING"||!x.busy)},s.turn,{timeout:15000});
   const a=await read();
   assert.equal(a.moves,s.moves-1,"special-only swap costs one move");
   assert.ok(a.score>s.score,"special-only swap scores");
   assert.ok(a.splatterCount>s.splatterCount,"special-only swap splatters");
   specialTest=true;
   await page.screenshot({path:path.join(out,"special.png"),fullPage:true});
   await page.screenshot({path:path.join(out,"midgame.png"),fullPage:true});
   break;
  }
  const mv=candidates(s.board).val[0];assert.ok(mv,"valid move available");
  await swap(...mv);
  await page.waitForFunction(prev=>{const x=window.__CANDY_STATE__;return x.turn===prev+1&&(x.state!=="PLAYING"||!x.busy)},s.turn,{timeout:15000});
  after=await read();
  assert.equal(after.moves,s.moves-1,"valid swap costs one move");
  assert.ok(after.score>s.score,"valid swap scores");
  assert.ok(after.splatterCount>s.splatterCount,"valid swap splatters");
  assert.ok(after.splatterCount>=s.splatterCount,"board splatter persists");
  assert.equal(runs(after.board).length,0,"cascades fully resolved");
  if(after.lastMove?.waves>1)cascadeTest=true;
  turns++;
  if(turns===2)await page.screenshot({path:path.join(out,"midgame.png"),fullPage:true});
 }
 if(!specialTest&&trial<4){await page.getByRole("button",{name:/START OVER/}).click()}
}
assert.ok(specialTest,"created and activated a special through normal play");
for(let n=0;n<40&&!cascadeTest;n++){
 s=await read();
 if(s.state!=="PLAYING"){await page.getByRole("button",{name:"PLAY AGAIN"}).click();s=await read()}
 const mv=candidates(s.board).val[0];assert.ok(mv);
 await swap(...mv);
 await page.waitForFunction(prev=>{const x=window.__CANDY_STATE__;return x.turn===prev+1&&(x.state!=="PLAYING"||!x.busy)},s.turn,{timeout:15000});
 after=await read();
 if(after.lastMove?.waves>1)cascadeTest=true;
}
assert.ok(cascadeTest,"observed at least one cascade");
await page.getByRole("button",{name:/START OVER/}).click();
after=await read();
assert.equal(after.score,0);assert.equal(after.moves,22);assert.equal(after.splatterCount,0);assert.equal(after.state,"PLAYING");
await page.screenshot({path:path.join(out,"restarted.png"),fullPage:true});
// Drag a valid move using actual pointer events.
let drag=candidates(after.board).val[0];assert.ok(drag);
let from=await page.locator(".cell").nth(drag[0]).boundingBox(),to=await page.locator(".cell").nth(drag[1]).boundingBox();
await page.mouse.move(from.x+from.width/2,from.y+from.height/2);await page.mouse.down();await page.mouse.move(to.x+to.width/2,to.y+to.height/2,{steps:6});await page.mouse.up();
await page.waitForFunction(()=>window.__CANDY_STATE__.turn===1&&!window.__CANDY_STATE__.busy,{timeout:15000});
after=await read();assert.equal(after.moves,21,"drag move works");
// Select and swap a valid pair from the keyboard.
if(after.state!=="PLAYING"){await page.getByRole("button",{name:"PLAY AGAIN"}).click();after=await read()}
const kb=candidates(after.board).val[0];assert.ok(kb);
let current=Number(await page.locator(".cell.cursor").getAttribute("data-index"));
await page.locator("#board").focus();
while(Math.floor(current/8)<Math.floor(kb[0]/8)){await page.keyboard.press("ArrowDown");current+=8}
while(Math.floor(current/8)>Math.floor(kb[0]/8)){await page.keyboard.press("ArrowUp");current-=8}
while(current%8<kb[0]%8){await page.keyboard.press("ArrowRight");current++}
while(current%8>kb[0]%8){await page.keyboard.press("ArrowLeft");current--}
await page.keyboard.press("Enter");
const direction=kb[1]-kb[0];await page.keyboard.press(direction===1?"ArrowRight":direction===-1?"ArrowLeft":direction===8?"ArrowDown":"ArrowUp");await page.keyboard.press("Enter");
const beforeKb=after.turn;
await page.waitForFunction(prev=>window.__CANDY_STATE__.turn===prev+1&&!window.__CANDY_STATE__.busy,beforeKb,{timeout:15000});
after=await read();assert.ok(after.score>0,"keyboard swap scores");
// Finish a run and verify the result overlay and its restart control.
for(let n=0;n<22&&after.state==="PLAYING";n++){
 const mv=candidates(after.board).val[0];assert.ok(mv);
 const prev=after.turn;await swap(...mv);
 await page.waitForFunction(turn=>{const x=window.__CANDY_STATE__;return x.turn===turn+1&&(x.state!=="PLAYING"||!x.busy)},prev,{timeout:15000});
 after=await read();
}
assert.ok(after.state==="WIN"||after.state==="LOSE","run reaches an end state");
assert.equal(await page.locator("#overlay").isVisible(),true,"end overlay shown");
await page.screenshot({path:path.join(out,"end.png"),fullPage:true});
await page.getByRole("button",{name:"PLAY AGAIN"}).click();
after=await read();assert.equal(after.state,"PLAYING");assert.equal(after.score,0);assert.equal(after.moves,22);
const mobile=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1,isMobile:true,hasTouch:true});
mobile.on("pageerror",e=>errors.push(e.message));
await mobile.goto(target,{waitUntil:"domcontentloaded"});
await mobile.getByRole("button",{name:"LET'S PLAY"}).tap();
await mobile.screenshot({path:path.join(out,"mobile.png"),fullPage:true});
const mobileState=await mobile.evaluate(()=>window.__CANDY_STATE__);const touch=candidates(mobileState.board).val[0];
await mobile.locator(".cell").nth(touch[0]).tap();await mobile.locator(".cell").nth(touch[1]).tap();
await mobile.waitForFunction(()=>window.__CANDY_STATE__.turn===1&&!window.__CANDY_STATE__.busy,{timeout:15000});
assert.equal((await mobile.evaluate(()=>window.__CANDY_STATE__)).moves,21,"touch tap swap works");
const overflow=await mobile.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth+2);
assert.equal(overflow,false,"no horizontal overflow on mobile");
assert.deepEqual(errors,[],"no browser errors");
const report={url:target,passes:["ready","64 cells","invalid rejection","valid scoring","splatter persistence","cascade","special-only activation","restart","pointer drag","keyboard swap","touch swap","win or loss overlay","overlay restart","mobile viewport","no errors"],turns,specialTest,cascadeTest,screenshots:out};
fs.writeFileSync(path.join(out,"playtest.json"),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
await browser.close();
