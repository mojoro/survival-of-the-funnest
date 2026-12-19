import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const root=path.dirname(new URL(import.meta.url).pathname);
const target=process.argv[2]||pathToFileURL(path.join(root,"index.html")).href;
const out=path.join(root,"evidence");
fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({executablePath:"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",headless:true,args:["--no-sandbox"]});
const page=await browser.newPage({viewport:{width:1280,height:900}});
const errors=[];
page.on("pageerror",e=>errors.push(e.message));
page.on("console",m=>{if(m.type()==="error")errors.push(m.text())});
try{
 await page.goto(target,{waitUntil:"domcontentloaded"});
 await page.getByRole("button",{name:"LET'S PLAY"}).click();
 const snapshot=()=>page.evaluate(()=>{
  const s=window.__CANDY_STATE__;
  return {state:s.state,runGeneration:s.runGeneration,score:s.score,moves:s.moves,turn:s.turn,busy:s.busy,board:s.board,splatterCount:s.splatterCount,lastMove:s.lastMove,status:document.querySelector("#status").textContent};
 });
 function hasMatch(b){for(let r=0;r<8;r++)for(let c=0;c<6;c++){const i=r*8+c;if(b[i].color===b[i+1].color&&b[i].color===b[i+2].color)return true}for(let c=0;c<8;c++)for(let r=0;r<6;r++){const i=r*8+c;if(b[i].color===b[i+8].color&&b[i].color===b[i+16].color)return true}return false}
 function validPair(b){for(let i=0;i<64;i++)for(const j of [i+1,i+8]){if(j>=64||Math.abs(Math.floor(i/8)-Math.floor(j/8))+Math.abs(i%8-j%8)!==1)continue;const copy=b.map(x=>({...x}));[copy[i],copy[j]]=[copy[j],copy[i]];if(hasMatch(copy))return[i,j]}throw Error("No valid pair")}
 async function assertRestartStable(label, expected, delay=750){
  await page.waitForTimeout(delay);
  const actual=await snapshot();
  assert.deepEqual(actual,expected,label+" changed the fresh run after restart");
 }
 // The clicks and restart occur in the same browser task, inside the 170 ms swap wait.
 for(let n=0;n<25;n++){
  const pair=validPair((await snapshot()).board);
  await page.evaluate(([a,b])=>{
   document.querySelectorAll(".cell")[a].click();
   document.querySelectorAll(".cell")[b].click();
   document.querySelector("#restart").click();
  },pair);
  const fresh=await snapshot();
  assert.equal(fresh.turn,0);
  assert.equal(fresh.busy,false);
  await assertRestartStable("swap restart "+n,fresh,230);
 }
 // Wait for the first match to clear, then restart inside the cascade's 260 ms pause.
 for(let n=0;n<10;n++){
  const pair=validPair((await snapshot()).board);
  await page.evaluate(([a,b])=>{
   document.querySelectorAll(".cell")[a].click();
   document.querySelectorAll(".cell")[b].click();
  },pair);
  await page.waitForFunction(()=>window.__CANDY_STATE__.score>0&&window.__CANDY_STATE__.busy,{timeout:4000});
  await page.locator("#restart").click();
  const fresh=await snapshot();
  assert.equal(fresh.turn,0);
  assert.equal(fresh.busy,false);
  await assertRestartStable("cascade restart "+n,fresh,650);
 }
 assert.deepEqual(errors,[]);
 await page.screenshot({path:path.join(out,"race-restart.png"),fullPage:true});
 const report={url:target,earlyRestarts:25,cascadeRestarts:10,passed:true,errors};
 fs.writeFileSync(path.join(out,"race-playtest.json"),JSON.stringify(report,null,2));
 console.log(JSON.stringify(report,null,2));
}finally{await browser.close()}
