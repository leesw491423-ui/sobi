// 시간 고정: 2027-01-20 14:40 (KST)
const _D=Date;const off=+new _D(2027,0,20,14,40)-_D.now();global.Date=class extends _D{constructor(...a){a.length?super(...a):super(_D.now()+off)}static now(){return _D.now()+off}};
const A=require('assert'),C=new Function(require('fs').readFileSync(__dirname+'/../src/core.js','utf8')+';return CORE()')();
const now=Date.now(),at=(m,d,h=12)=>+new Date(2027,m-1,d,h);let n=0;
const S=t=>C.say(t,now,{}).map(x=>[x.memo,x.amount,x.cat,x.method,x.kind==='income'?'+':'',C.ymd(x.at).slice(5)].join('|')).join(' & ');
const T='01-20',cases={
'점심 9500원 카드':'점심|9500|식비|카드||'+T,'커피 4500원':'커피|4500|카페/간식|||'+T,'커피 4500':'커피|4500|카페/간식|||'+T,'커피4500':'커피|4500|카페/간식|||'+T,
'9,500원 점심 현금':'점심|9500|식비|현금||'+T,'어제 택시 1만2천원':'택시|12000|교통|||01-19','신발 3만 2000원 네이버페이로':'신발|32000|쇼핑|페이||'+T,'월세 1.5만원':'월세|15000|주거/공과금|||'+T,
'1만5천500원 치킨':'치킨|15500|식비|||'+T,'용돈 10만원':'용돈|100000|수입||+|'+T,'엄마 용돈 드림 5만원':'엄마 용돈 드림|50000||||'+T,'점심 9500원 카드, 커피 4,500원':'점심|9500|식비|카드||'+T+' & 커피|4500|카페/간식|||'+T,
'콜라 2개 3000원':'콜라 2개|3000||||'+T,'12월 31일 배민 23000원':'배민|23000|배달|||12-31','1/3 감기약 5천원':'감기약|5000|의료|||01-03','3일 전 영화 15000':'영화|15000||||01-17','11번가 23000':'11번가|23000|쇼핑|||'+T,
'GS25 3천원':'GS25|3000|식비|||'+T,'아이스크림 만원':'아이스크림|10000|카페/간식|||'+T,'교통카드 충전 2만원':'교통카드 충전|20000|교통|||'+T,'넷플릭스 13500원':'넷플릭스|13500|구독|||'+T,'3000':'|3000||||'+T,'그냥 메모':'그냥 메모|0||||'+T,'버스 2명 3000':'버스 2명|3000|교통|||'+T};
for(const k in cases){A.equal(S(k),cases[k],k);n++}
// 민감 번호
for(const t of ['1234-5678-9012-3456','1234567890123456','110-123-456789','1234-****-****-5678','010-1234-5678'])A(!/\d{3}/.test(C.scrub('이체 '+t)),t+' '+C.scrub(t));
A.equal(C.scrub('2027-01-20 9,500원 12,345,678원'),'2027-01-20 9,500원 12,345,678원');
// 1.0 데이터 이전
const old={v:1,entries:{aaaaaaaa1:{id:'aaaaaaaa1',at:at(1,1),updatedAt:1,kind:'pay',amount:1000,merchant:'',card:'',memo:'',cat:'기타',status:'ok',auto:false},aaaaaaaa2:{id:'aaaaaaaa2',at:at(1,2),updatedAt:1,kind:'pay',amount:2000,merchant:'',card:'',memo:'커피',cat:'카페·간식',status:'ok',auto:false}},rules:{x:{cat:'카페·간식',updatedAt:1}},settings:{budget:100000,startDay:1,updatedAt:0},log:[]};
let s=C.merge([old,null]);A.equal(C.summary(s,now).spent,3000);A.equal(s.entries.aaaaaaaa2.cat,'카페/간식');A.equal(s.rules.x.cat,'카페/간식');A.deepEqual(s.settings.catBudgets,{});
// 예산 경고 80/100
const put=(id,m,d,amount,cat,x={})=>{s.entries[id]={id,at:at(m,d),updatedAt:5,kind:'pay',amount,merchant:'',card:'',memo:x.memo||'',cat,status:'ok',auto:false,...x}};
s=C.blank();s.settings={budget:100000,startDay:1,catBudgets:{배달:20000},updatedAt:1};put('bbbbbb1',1,5,15999,'배달');A.equal(C.summary(s,now).alerts.filter(a=>a.name!=='이번 주').length,0);
put('bbbbbb1',1,5,16000,'배달');A.deepEqual(C.summary(s,now).alerts.filter(a=>a.name!=='이번 주').map(a=>[a.name,a.pct,a.over]),[['배달',80,false]]);put('bbbbbb2',1,6,4000,'배달');A(C.summary(s,now).alerts.filter(a=>a.name!=='이번 주')[0].over);put('bbbbbb3',1,7,60000,'쇼핑');A.equal(C.summary(s,now).alerts.filter(a=>a.name!=='이번 주')[0].name,'이번 달 전체');
s.entries.inc={id:'inc',at:at(1,8),updatedAt:1,kind:'income',amount:500000,cat:'수입',status:'ok'};A.equal(C.summary(s,now).spent,80000);
// 고정비: 미리 빼기 → 결제되면 한 번만 계산
s.fixed.fixedf1={id:'fixedf1',name:'넷플릭스',amount:12000,day:25,cat:'구독',updatedAt:1};let m=C.summary(s,now);A.equal(m.reserved,12000);A.equal(m.daily,Math.floor(8000/12));
put('bbbbbb4',1,20,12000,'구독',{merchant:'넷플릭스서비시스'});m=C.summary(s,now);A.equal(m.reserved,0);A.equal(m.free,8000);delete s.entries.bbbbbb4;
s.fixed.fixedf1.skip=m.p.start;A.equal(C.summary(s,now).reserved,0);delete s.fixed.fixedf1.skip;
s.fixed.fixedf2={id:'fixedf2',name:'왓챠',amount:12000,day:31,cat:'구독',updatedAt:1};put('bbbbbb5',1,20,12000,'구독');A.equal(C.summary(s,now).reserved,12000);
A.equal(C.ymd(C.fixedState(s,C.period(+new Date(2027,1,10),1)).find(x=>x.f.id==='fixedf2').due),'2027-02-28');A.equal(C.ymd(C.fixedState(s,C.period(at(1,20),25)).find(x=>x.f.id==='fixedf1').due),'2026-12-25');
// 주 예산: 1월은 금요일 시작이라 첫 주 3일, 이후 7일
{const z=C.blank();z.settings={budget:100000,startDay:1,catBudgets:{},updatedAt:1};const W=(m,d)=>C.summary(z,at(m,d)).week,P=(id,d,a,c='배달')=>z.entries[id]={id,at:at(1,d),updatedAt:1,kind:'pay',amount:a,merchant:'',memo:'',cat:c,status:'ok'};
let w=W(1,1);A.deepEqual([w.len,w.left,w.budget,w.remain],[3,3,9677,9677]);P('wa',1,2000);w=W(1,1);A.deepEqual([w.remain,w.today,w.perDay],[7677,2000,3225]);
w=W(1,4);A.deepEqual([w.len,w.budget],[7,24500]);P('wb',5,20000);w=W(1,5);A.equal(w.remain,4500);w=W(1,10);A.deepEqual([w.left,w.remain,w.perDay],[1,4500,4500]);P('wc',10,10000);w=W(1,10);A.deepEqual([w.remain,w.next],[-5500,22666]);A.equal(W(1,11).budget,22666);
A.deepEqual([W(1,31).len,W(1,31).next],[7,null]);A.deepEqual([W(2,1).len,W(2,1).budget],[7,25000]);
z.fixed.fixedw={id:'fixedw',name:'넷플릭스',amount:13000,day:15,cat:'구독',updatedAt:1};const b0=W(1,15);P('wd',15,13000,'구독');const b1=W(1,15);A.equal(b0.budget,b1.budget);A.equal(b0.remain,b1.remain);A.equal(b1.used,0)}
// 알림 버튼
{const z=C.blank();const E=(id,x)=>z.entries[id]={id,at:now-1e3,updatedAt:now-1e3,kind:'pay',amount:1000,merchant:'네이버 파이낸셜',card:'토스',memo:'',cat:null,status:'pending',auto:true,...x};const go=(q)=>{const r=C.act(z,q,now);r.ops.forEach(o=>C.apply(z,o));return r};
E('ba',{});A.deepEqual(C.buttons(z,z.entries.ba).slice(0,3).map(b=>b[0]),['쇼핑','배달','구독']);A.equal(C.buttons(z,z.entries.ba).length,9);
A.equal(go({act:'cat',cat:'구독',id:'ba'}).ops.length,1);A.deepEqual([z.entries.ba.cat,z.entries.ba.status],['구독','ok']);A.deepEqual(z.rules,{});A.deepEqual(C.buttons(z,z.entries.ba),[]);
E('bb',{});A.equal(C.buttons(z,z.entries.bb)[0][0],'구독');A.equal(go({act:'cat',cat:'기타',id:'bb'}).etc,'bb');A.equal(z.entries.bb.status,'pending');
E('bc',{merchant:'동네가게'});A.equal(go({act:'cat',cat:'식비',id:'bc'}).ops.length,2);A.equal(C.guess('동네가게',z.rules),'식비');go({act:'cat',cat:'쇼핑',id:'bc'});A.equal(z.entries.bc.cat,'쇼핑');
E('bd',{status:'dup',cat:'쇼핑'});A.equal(C.buttons(z,z.entries.bd).length,2);go({act:'diff',id:'bd'});A.equal(z.entries.bd.status,'ok');A.equal(go({act:'same',id:'bd'}).ops.length,0);E('be',{status:'dup'});go({act:'same',id:'be'});A(z.entries.be.deleted);A.equal(go({act:'cat',cat:'쇼핑',id:'be'}).ops.length,0);
E('bf',{merchant:'다이소',amount:5000,cat:'쇼핑',status:'ok',at:now-9e6});E('bg',{kind:'cancel',merchant:'다이소',amount:5000});A.equal(C.buttons(z,z.entries.bg)[0][1].act,'refund');go({act:'refund',id:'bg'});A.deepEqual([z.entries.bg.amount,z.entries.bg.cat,z.entries.bf.refunded],[-5000,'쇼핑',true]);A.equal(go({act:'refund',id:'bg'}).ops.length,0);
A.equal(C.act(z,{},now),null);A.equal(C.act(z,{act:'x'},now),null);A.equal(C.act(z,{act:'cat',cat:'없음',id:'bf'},now).ops.length,0);A.equal(C.act(z,{act:'cat',cat:'쇼핑',id:'nope'},now).ops.length,0)}
// 살까 말까
{const z=C.blank();const w=C.newWish('운동화 1234-5678-9012-3456',59000,now);A.equal(w.name,'운동화 [번호 삭제]');C.apply(z,{type:'wish',rec:w});let r=C.wishes(z,now);A.deepEqual([r.wait.length,r.due.length,r.saved],[1,0,0]);r=C.wishes(z,now+864e5);A.deepEqual([r.wait.length,r.due.length],[0,1]);
const go=(a,t)=>{const x=C.act(z,{act:a,id:w.id},t);x.ops.forEach(o=>C.apply(z,o));return x};go('wlater',now+864e5);A.equal(C.wishes(z,now+864e5).due.length,0);A.equal(C.wishes(z,now+2*864e5).due.length,1);go('wskip',now+2*864e5);r=C.wishes(z,now+2*864e5);A.deepEqual([r.saved,r.month,r.n],[59000,59000,1]);A.equal(C.wishes(z,+new Date(2027,2,1)).month,0);A.equal(go('wbuy',now).ops.length,0);
A.equal(C.summary(z,now).spent,0);const e=C.blank();C.importText(e,C.toJSON(z,now),now).ops.forEach(o=>C.apply(e,o));A.equal(C.wishes(e,now).saved,59000);A.equal(C.merge([z,e]).wishes[w.id].status,'skip');A.equal(C.importText(e,C.toJSON(z,now),now).ops.length,0);A.equal(C.act(C.merge([{entries:{}}]),{act:'wskip',id:'x'},now).ops.length,0)}
// KB Pay (모두 지어낸 예시)
{const N=+new Date(2027,2,15,12,31),K='KB Pay\n[KB Pay] KB국민은행 1*2* 03/15 12:30 5,000원 네이버파이낸셜(주) 승인';const z=C.blank(),put=(t,n=N)=>{const r=C.ingest(z,t,n);if(r.rec)z.entries[r.rec.id]=r.rec;return r};
let r=put(K);A.deepEqual([r.rec.amount,r.rec.merchant,r.rec.card,r.rec.status,r.rec.kind,C.hm(r.rec.at)],[5000,'네이버파이낸셜','KB국민은행','pending','pay','12:30']);A(!r.rec.raw);
r=put('출금 5,000원\n홍*동님 03/15 12:30 123456-**-***000 네이버파이낸 KB페이 5,000 잔액1,234,567');A(!r.rec);A(!/\*000|1,234|홍\*|123456/.test(r.log.text),r.log.text);
r=put('5,000원 결제\n토스뱅크 체크카드 | 네이버 파이낸셜 잔액 5원',N+6e4);A.equal(r.rec.status,'dup');
const kb=(x,n=N)=>C.ingest(C.blank(),'KB Pay\n[KB Pay] '+x,n).rec,h='KB국민카드 1*2* 03/15 09:01 12,500원 ';
A.deepEqual((x=>[x.merchant,x.cat,x.status,x.amount])(kb(h+'일시불 우아한형제들 승인')),['우아한형제들','배달','ok',12500]);
A.equal(kb(h+'3개월 쿠팡 승인').cat,'쇼핑');A.equal(kb(h+'쿠팡 승인취소').kind,'cancel');A.equal(kb(h+'쿠팡 취소').kind,'cancel');A.equal(kb(h+'쿠팡 승인거절'),undefined);A.equal(kb(h+'(주)할인마트 승인 누적 50,000원').merchant,'할인마트');
A.equal(C.ymd(kb('KB국민카드 1*2* 12/31 23:59 500원 쿠팡 승인',+new Date(2027,0,1,0,1)).at),'2026-12-31');A.equal(kb('KB국민카드 1*2* 01/01 10:00 500원 쿠팡 승인').at,N);A.equal(kb('이벤트 최대 5,000원 할인 결제하고 받아가세요'),undefined);
const o=C.blank();let q=C.ingest(o,'[KB Pay] '+h+'쿠팡 승인',N);o.entries[q.rec.id]=q.rec;q=C.ingest(o,'[KB Pay] KB국민카드 1*2* 03/15 11:00 12,500원 쿠팡 승인취소',N);A.equal(q.rec.status,'pending');A.equal(C.original(o,q.rec).amount,12500)}
// 결제수단 구분
{const f=(x)=>C.source({method:'카드',card:'',...x});A.deepEqual([f({card:'토스뱅크 체크카드'}),f({card:'KB국민은행'}),f({}),f({card:'KB국민은행',method:'토스'}),f({method:''}),f({method:'현금'})],['토스','국민','카드','토스','','현금']);
for(const [k,v] of [['점심 9500원 국민','점심|9500|국민'],['점심 9500원 토스','점심|9500|토스'],['커피 4500 국민카드로','커피|4500|국민'],['토스 체크카드 택시 9000원','택시|9000|토스'],['kb카드 빵 3000원','빵|3000|국민'],['점심 9500원 카드','점심|9500|카드'],['국민연금 9000원','국민연금|9000|'],['신발 9000원 토스페이','신발|9000|페이']]){const x=C.say(k,now,{})[0];A.equal([x.memo,x.amount,x.method].join('|'),v,k)}
const z=C.blank();z.entries.srcaaa={id:'srcaaa',at:now,updatedAt:1,kind:'pay',amount:10,merchant:'가게',memo:'',card:'KB국민은행',method:'카드',cat:'쇼핑',status:'ok',auto:true};const e=C.blank();C.importText(e,C.toCSV(z),now).ops.forEach(o=>C.apply(e,o));A.equal(C.source(e.entries.srcaaa),'국민')}
// 지난달 비교(같은 날까지)
const dec=(id,d,a,c)=>{s.entries[id]={id,at:+new Date(2026,11,d,12),updatedAt:1,kind:'pay',amount:a,merchant:'',memo:'',cat:c,status:'ok'}};dec('d1',10,30000,'배달');dec('d2',20,5000,'의료');dec('d3',21,9000,'배달');
let r=C.report(s,now,0);A.equal(r.same.total,35000);A.equal(r.last.total,44000);A.equal(r.now.total,92000);A.equal(Math.round(r.cats.reduce((a,c)=>a+c.share,0)),100);A(r.cats.some(c=>c.cat==='의료'&&c.prev===5000));A.equal(C.report(s,now,-1).now.total,44000);
console.log(C.scenarios(s,now));
// 내보내기 → 가져오기 왕복
put('cccccc1',1,9,3000,'기타',{memo:'=SUM(A1), "따옴표"\n줄'});put('cccccc2',1,9,-3000,'기타',{memo:'취소'});
const csv=C.toCSV(s),js=C.toJSON(s,now);A(csv.includes("'=SUM"));
let i=C.importText(s,csv,now);A.deepEqual([i.added,i.bad],[0,0]);i=C.importText(s,js,now);A.equal(i.added,0);
for(const f of[csv,js]){const e=C.blank(),z=C.importText(e,f,now);z.ops.forEach(o=>C.apply(e,o));A.equal(z.bad,0);A.equal(C.report(e,now,0).now.total,C.report(s,now,0).now.total);A.equal(C.report(e,now,0).now.income,500000)}
{const e=C.blank();C.importText(e,js,now).ops.forEach(o=>C.apply(e,o));A.equal(e.settings.catBudgets.배달,20000);A.equal(Object.keys(e.fixed).length,2)}
i=C.importText(C.blank(),'날짜,금액,내용,카테고리\n2027.01.05,"12,000원",배민 1234-5678-9012-3456,\n이상한줄,,,\n2027-01-06,3000,모름,없는분류',now);A.deepEqual([i.added,i.bad,i.ops[0].rec.cat,i.ops[1].rec.cat],[2,1,'배달','기타']);A(!JSON.stringify(i.ops).includes('5678'));
for(const b of['{"a":1}','{깨짐','이름,값\n1,2'])A.throws(()=>C.importText(s,b,now));
i=C.importText(C.blank(),JSON.stringify({app:'sobi',entries:{a:{at:now,amount:5,memo:'<img onerror=1>',id:'__proto__'},b:null,c:{at:'x',amount:1}}}),now);A.deepEqual([i.added,i.bad],[1,2]);
const Q=(q)=>{const x=C.fromQuery(C.blank(),q,now);return x&&(x.error||[x.rec.amount,x.rec.memo,x.rec.cat,x.rec.status,x.rec.kind].join('|'))};
A.equal(Q({amount:'9500',title:'스타벅스',category:'카페'}),'9500|스타벅스|카페/간식|ok|pay');A.equal(Q({amount:'9,500원',title:'배민'}),'9500|배민|배달|ok|pay');A.equal(Q({amount:'500',title:'몰라'}),'500|몰라||pending|pay');A.equal(Q({amount:'100000',category:'수입'}),'100000||수입|ok|income');
A.equal(Q({text:'택시 12000 카드'}),'12000|택시|교통|ok|pay');A.equal(Q({amount:'abc'}),'금액을 읽지 못했어요');A.equal(Q({amount:'-5'}),'금액을 읽지 못했어요');A.equal(Q({}),null);A.equal(Q({open:'x'}),null);
A.equal(S('점심 9500'),'점심|9500|식비|||'+T);A.equal(S('택시 12000 카드'),'택시|12000|교통|카드||'+T);
const M={'점심9500원':'점심|9500','8천 김밥':'김밥|8000','9500 점심':'점심|9500','커피 4.5천원':'커피|4500','3만 5천원 신발':'신발|35000','아이폰17 케이스 15000원':'아이폰17 케이스|15000','이마트24 3200':'이마트24|3200','cu 1800':'cu|1800','1인분 12000원 삼겹살':'1인분 삼겹살|12000','7시 영화 14000':'7시 영화|14000','물 2L 1200원':'물 2L|1200','편의점 1+1 2500원':'편의점 1+1|2500','100만원 노트북':'노트북|1000000','2호선 지하철 1550':'2호선 지하철|1550','커피 2잔 9,000':'커피 2잔|9000'};
for(const k in M){const x=C.say(k,now,{})[0];A.equal(x.memo+'|'+x.amount,M[k],k);A.equal(x.kind,'pay',k)}
let seed=7;const R=(m)=>(seed=(seed*1103515245+12345)%2147483648)%m;
for(let q=0;q<400;q++){const z=C.blank();z.settings={budget:1000+R(300000),startDay:1+R(28),catBudgets:{배달:1+R(50000)},updatedAt:1};const k=R(40);for(let y=0;y<k;y++){const id='rnd'+1000*q+y+'aaa';z.entries[id]={id,at:now-R(90)*864e5-R(864e5),updatedAt:1+R(9),kind:R(9)?'pay':'income',amount:R(7)?1+R(30000):-R(3000)-1,merchant:R(2)?'가게, "'+R(5)+'"':'',memo:R(2)?'메모'+R(5):'',card:'',cat:C.CATS[R(9)],status:'ok',auto:false}}for(const e of Object.values(z.entries))if(e.kind==='income'){e.cat='수입';e.amount=Math.abs(e.amount)}
if(R(2))z.fixed.fixedx={id:'fixedx',name:'구독이름',amount:1+R(20000),day:1+R(31),cat:'구독',updatedAt:1};
const t=now+R(40)*864e5,m=C.summary(z,t),rp=C.report(z,t,0);A(m.p.left>=1&&m.p.left<=m.p.total&&m.p.total>=28&&m.p.total<=31);A(Number.isFinite(m.todayLeft)&&m.daily>=0);{const w=m.week;A(w.start>=m.p.start&&w.end<=m.p.end&&w.left>=1&&w.left<=w.len&&w.len<=7&&w.budget>=0&&w.perDay>=0);A(Number.isFinite(w.remain));A(w.budget<=Math.max(0,m.budget+30000*40))}A.equal(m.spent,Object.values(m.byCat).reduce((a,b)=>a+b,0));A.equal(rp.now.total,m.spent);const sh=rp.cats.reduce((a,c)=>a+c.share,0);A(Math.abs(sh-100)<1e-6||sh===0);A.equal(C.report(z,t,-1).p.end,rp.p.start);for(const c of rp.cats)A.equal(C.detail(z,rp.p,c.cat).reduce((a,g)=>a+g.amount,0),c.amount);
A.deepEqual(C.merge([z,z]).entries,z.entries);const e=C.blank();e.settings=z.settings;const im=C.importText(e,C.toCSV(z),now);im.ops.forEach(o=>C.apply(e,o));A.equal(im.bad,0);A.equal(im.added,k);A.equal(C.report(e,t,0).now.total,m.spent)}
console.log('CORE OK',n);
