// tools/make-golden.mjs
//
// One-shot generator for test/fixtures/golden.json.
//
// The engine functions below are a verbatim copy of the first released engine.
// Do NOT "fix", reformat or optimize them: the fixture must reproduce that
// engine's output exactly.
//
// Run once: `node tools/make-golden.mjs`.
// The resulting fixture is frozen: never regenerate it.

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// --- BEGIN verbatim engine (index.html @ bb4decb) ---
function hashString(x){let h=2166136261;for(const ch of String(x)){h^=ch.charCodeAt(0);h=Math.imul(h,16777619)}return h>>>0}
function rng(seed){let a=seed>>>0;return()=>{a+=0x6D2B79F5;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296}}
const randIndex=(random,n)=>Math.floor(random()*n);
const shuffle=(items,r)=>{for(let i=items.length-1;i>0;i--){let j=randIndex(r,i+1);[items[i],items[j]]=[items[j],items[i]]}return items};
function findPermutation(n,random){for(let attempt=0;attempt<1000;attempt++){const p=shuffle(Array.from({length:n},(_,i)=>i),random);if(p.every((v,i)=>!i || Math.abs(v-p[i-1])>1))return p}return n===4?[1,3,0,2]:[...Array(n)].map((_,i)=>(i*2+1)%n)}
function partition(n,p,random,dominance){
 const regions=Array(n*n).fill(-1),sizes=Array(n).fill(1),front=Array.from({length:n},()=>new Set());
 for(let r=0;r<n;r++)regions[r*n+p[r]]=r;
 const neighbors=(at)=>{let row=Math.floor(at/n),col=at%n,out=[];if(row>0)out.push(at-n);if(row+1<n)out.push(at+n);if(col>0)out.push(at-1);if(col+1<n)out.push(at+1);return out};
 for(let r=0;r<n;r++)for(const nb of neighbors(r*n+p[r]))if(regions[nb]<0)front[r].add(nb);
 const weights=Array.from({length:n},()=>.5+random()*1.5);weights[randIndex(random,n)]=dominance;
 for(let k=n;k<n*n;k++){
  let total=0;for(let r=0;r<n;r++)if(front[r].size)total+=weights[r];
  if(total===0)break;
  let pick=random()*total, selected=n-1;
  for(let r=0;r<n;r++)if(front[r].size){pick-=weights[r];if(pick<=0){selected=r;break}}
  const cand=[...front[selected]],ix=cand[randIndex(random,cand.length)];
  regions[ix]=selected;sizes[selected]++;
  for(let r=0;r<n;r++)front[r].delete(ix);
  for(const nb of neighbors(ix))if(regions[nb]<0)front[selected].add(nb);
 }
 return regions;
}
function countSolutions(n,regions,limit=2){
  let count=0,first=null,path=[];
  function dfs(row,colMask,regMask,prev){
    if(count>=limit)return;
    if(row===n){count++;if(!first)first=path.slice();return}
    for(let col=0;col<n;col++){
      if(colMask&(1<<col))continue;
      if(row>0&&Math.abs(col-prev)<=1)continue;
      const reg=regions[row*n+col];if(reg<0 || (regMask&(1<<reg)))continue;
      path[row]=col;dfs(row+1,colMask|(1<<col),regMask|(1<<reg),col);
      if(count>=limit)return;
    }
  }
  dfs(0,0,0,-10);return {count,first};
}
function levelSize(level){if(level<=6)return 4;if(level<=20)return 5;if(level<=45)return 6;if(level<=85)return 7;if(level<=150)return 8;return 9}
function balanceRegions(n,regions,solution,random){
  const counts=Array(n).fill(0);for(const a of regions)counts[a]++;
  const adjacent=(k)=>{const row=Math.floor(k/n),col=k%n,out=[];if(row>0)out.push(k-n);if(row<n-1)out.push(k+n);if(col>0)out.push(k-1);if(col<n-1)out.push(k+1);return out};
  const connectedAfter=(old,removed)=>{
    if(counts[old]<=1)return false;
    let start=regions.findIndex((a,i)=>a===old&&i!==removed);
    if(start<0)return false;
    const seen=new Set([start]),queue=[start];
    for(let k=0;k<queue.length;k++)for(const j of adjacent(queue[k]))if(j!==removed&&regions[j]===old&&!seen.has(j)){seen.add(j);queue.push(j)}
    return seen.size===counts[old]-1;
  };
  let moves=0, checks=0;
  while(moves<n*n && checks<1800){
    const candidates=[];
    for(let i=0;i<n*n;i++){
      const old=regions[i];if(solution[Math.floor(i/n)]===i%n)continue;
      for(const j of adjacent(i)){
        const next=regions[j];if(next===old||counts[old]<=counts[next]+2)continue;
        candidates.push({i,old,next,gap:counts[old]-counts[next],tie:random()});
      }
    }
    candidates.sort((a,b)=>b.gap-a.gap||a.tie-b.tie);
    let changed=false;
    for(const candidate of candidates){
      if(++checks>1800)break;
      const {i,old,next}=candidate;
      if(!connectedAfter(old,i))continue;
      regions[i]=next;
      if(countSolutions(n,regions).count===1){counts[old]--;counts[next]++;changed=true;moves++;break}
      regions[i]=old;
    }
    if(!changed)break;
  }
  return regions;
}
function generate(n,seed){
  const random=rng(seed),base=n<=5?1.7:n===6?9:n===7?11:n===8?13:16;
  const maxAttempts=n>=8?400:600;
  for(let i=0;i<maxAttempts;i++){
    const p=findPermutation(n,random);
    const bias=i<maxAttempts*0.6?base:i<maxAttempts*0.85?base*1.6:Math.max(30,n*n*0.8);
    const regions=partition(n,p,random,bias),solved=countSolutions(n,regions);
    if(solved.count===1)return {n,regions:balanceRegions(n,regions,solved.first,random),solution:solved.first};
  }
  const p=findPermutation(n,random),regions=Array(n*n).fill(0);
  for(let r=1;r<n;r++)regions[r*n+p[r]]=r;
  return {n,regions:balanceRegions(n,regions,p,random),solution:p};
}
// --- END verbatim engine ---

const LEVELS = 60;
const DAILY_DATES = [
  '2026-01-01', '2026-02-28', '2026-06-15', '2026-11-01', '2026-11-02',
  '2026-11-03', '2026-12-31', '2027-01-01', '2027-03-14', '2027-07-04',
];

const levels = {};
for (let l = 1; l <= LEVELS; l++) levels[l] = generate(levelSize(l), hashString('level-' + l));

const daily = {};
for (const date of DAILY_DATES) daily[date] = generate(6, hashString(date));

const fixture = { levels, daily };
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'test', 'fixtures', 'golden.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(fixture, null, 2) + '\n');
console.log('wrote ' + out + ' (levels: ' + Object.keys(levels).length + ', daily: ' + Object.keys(daily).length + ')');
