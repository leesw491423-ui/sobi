// ───────── 저장소 ─────────
function makeStore(core) {
  let fm;
  try { fm = FileManager.iCloud(); fm.documentsDirectory(); } catch (e) { fm = FileManager.local(); }
  const dir = fm.joinPath(fm.documentsDirectory(), 'sobi-data');
  if (!fm.fileExists(dir)) fm.createDirectory(dir, true);
  // 기기마다 자기 파일에만 쓰므로 아이폰·아이패드가 서로 덮어쓰지 않습니다.
  const me = Device.isPad() ? 'iPad' : 'iPhone';
  const path = (d) => fm.joinPath(dir, 'sobi-' + d + '.json');

  function parse(p) {
    const t = fm.readString(p);
    // 아직 iCloud에서 안 내려온 파일을 빈 기록으로 착각하면 덮어써 버리므로 여기서 멈춥니다.
    const j = t ? JSON.parse(t) : null;
    if (!j || typeof j !== 'object' || !j.entries) throw new Error('기록 파일을 아직 읽을 수 없어요. 인터넷에 연결하고 다시 열어 주세요.');
    return j;
  }
  async function read(d) {
    const p = path(d);
    if (!fm.fileExists(p)) return null;
    try { await fm.downloadFileFromiCloud(p); } catch (e) { /* 로컬 저장이면 필요 없음 */ }
    return parse(p);
  }
  async function readAll() {
    const own = { ...core.blank(), ...((await read(me)) || {}) };
    let other = null;
    try { other = await read(me === 'iPad' ? 'iPhone' : 'iPad'); } catch (e) { /* 다른 기기 파일은 다음에 다시 */ }
    return { own, all: core.merge([own, other]) };
  }
  // 바꾸기 직전에 파일을 다시 읽습니다. 토스 알림 두 개가 동시에 와도 서로 덮어쓰지 않게.
  function edit(change) {
    const own = { ...core.blank(), ...(fm.fileExists(path(me)) ? parse(path(me)) : {}) };
    change(own);
    write(own);
    return own;
  }
  function write(own) {
    const p = path(me), bak = fm.joinPath(dir, 'backup-' + me + '.json');
    const stale = !fm.fileExists(bak) || Date.now() - fm.modificationDate(bak).getTime() > 864e5;
    if (stale && fm.fileExists(p)) fm.writeString(bak, fm.readString(p)); // 하루 한 번 백업
    fm.writeString(p, JSON.stringify(own));
  }
  return { readAll, edit };
}

// ───────── 자동 업데이트 ─────────
function newer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
// 새 버전을 받아 이 파일을 바꿉니다. 지출 기록은 건드리지 않고, 다음에 열 때 적용됩니다.
async function update() {
  try {
    // 첫 주소는 올리자마자 반영되고, 막히면(1시간 60번 제한) 최대 5분 늦는 두 번째 주소를 씁니다.
    let code = null;
    for (const [url, headers] of [[UPDATE_API + '&t=' + Date.now(), { Accept: 'application/vnd.github.raw+json' }], [UPDATE_URL + '?t=' + Date.now(), {}]]) {
      try {
        const req = new Request(url);
        req.headers = headers; req.timeoutInterval = 8;
        const got = await req.loadString();
        if (req.response.statusCode === 200) { code = got; break; }
      } catch (e) { /* 다음 주소로 */ }
    }
    if (code == null) return { msg: '업데이트를 확인하지 못했어요. 인터넷 연결을 봐 주세요' };
    const m = code.match(/const VERSION = '([\d.]+)'/);
    if (!m || !code.includes("const APP = '소비'") || !code.trim().endsWith('await main();')) return { msg: '받은 파일이 올바르지 않아 건너뛰었어요' };
    if (!newer(m[1], VERSION)) return { msg: '이미 최신 버전이에요 (' + VERSION + ')' };
    // 문법이 깨진 파일이면 바꾸지 않기
    try { new (Object.getPrototypeOf(async function () {}).constructor)(code); } catch (e) { if (e instanceof SyntaxError) return { msg: '받은 파일에 오류가 있어 건너뛰었어요' }; }
    let fm = FileManager.local();
    try { if (FileManager.iCloud().fileExists(module.filename)) fm = FileManager.iCloud(); } catch (e) { /* iCloud 꺼짐 */ }
    fm.writeString(module.filename, code);
    return { msg: '새 버전 ' + m[1] + '을 받았어요. 닫았다 다시 열면 적용돼요', done: true, code };
  } catch (e) {
    return { msg: '업데이트를 확인하지 못했어요. 인터넷 연결을 봐 주세요' };
  }
}

const sleep = (ms) => new Promise((res) => Timer.schedule(ms, false, () => res('시간 초과')));

// 이 스크립트를 여는 주소. 값을 붙이면 args.queryParameters 로 들어옵니다.
function runURL(q) {
  const u = URLScheme.forRunningScript(), t = Object.entries(q || {}).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  return t ? u + (u.includes('?') ? '&' : '?') + t : u;
}

// 살까 말까: 하루 뒤 물어볼 알림을 예약하거나, 정해졌으면 취소합니다.
async function wishAlarm(core, ops) {
  for (const o of ops) {
    if (o.type !== 'wish') continue;
    const w = o.rec, id = 'sobi-wish-' + w.id;
    try {
      await Notification.removePending([id]);
      if (w.deleted || w.status !== 'wait' || w.due <= Date.now()) continue;
      const n = new Notification();
      n.identifier = id; n.threadIdentifier = 'sobi';
      n.title = '아직도 ' + w.name + ' 사고 싶어요?';
      n.body = '안 사면 ' + core.won(w.amount) + ' 아껴요. 길게 눌러서 골라 주세요.';
      n.openURL = runURL();
      for (const [title, q] of core.wishButtons(w)) n.addAction(title, runURL(q));
      n.setTriggerDate(new Date(w.due));
      await n.schedule();
    } catch (e) { console.error(e); /* 알림이 안 돼도 홈에서 물어봅니다 */ }
  }
}

function toText(x) {
  if (x == null) return '';
  if (Array.isArray(x)) return x.map(toText).join('\n');
  if (typeof x === 'object') return Object.values(x).map(toText).join('\n');
  return String(x);
}

async function autoInput(core, store, text) {
  const now = Date.now();
  const { all } = await store.readAll();
  const r = core.ingest(all, text, now);
  const put = (own) => {
    own.log = [r.log].concat(own.log || []).slice(0, 40);
    if (r.rec) own.entries[r.rec.id] = r.rec;
  };
  let own = store.edit(put);
  // 거의 동시에 실행된 다른 알림이 덮어썼는지 잠시 뒤 한 번 더 확인
  if (r.rec) {
    await sleep(400);
    const again = (await store.readAll()).own;
    own = again.entries[r.rec.id] ? again : store.edit(put);
  }
  if (!r.rec) return r.log.result;
  const s = core.summary(core.merge([all, own]), now);
  // 이번 결제로 80%·100%를 새로 넘었을 때만 경고
  const was = core.summary(all, now).alerts;
  const crossed = s.alerts.filter((a) => { const b = was.find((x) => x.name === a.name); return !b || (a.over && !b.over); });
  const n = new Notification();
  n.title = s.week.remain >= 0 ? '이번 주 ' + core.won(s.week.remain) + ' 남았어요' : '이번 주 ' + core.won(-s.week.remain) + ' 더 썼어요';
  n.body = [r.rec.merchant, r.rec.amount ? core.won(r.rec.amount) : '', r.log.result].filter(Boolean).join(' · ');
  for (const a of crossed) n.body += '\n' + a.name + ' 예산 ' + a.pct + '% 사용';
  n.threadIdentifier = 'sobi';
  n.openURL = runURL();
  // 알림을 길게 누르면 나오는 버튼
  try { for (const [title, q] of core.buttons(core.merge([all, own]), r.rec)) n.addAction(title, runURL(q), q.act === 'same'); } catch (e) { console.error(e); }
  await n.schedule();
  return n.title + '\n' + n.body;
}

// 내보낼 파일을 만들어 공유 창을 엽니다.
async function exportFile(core, all, fmt) {
  const fm = FileManager.local(), now = Date.now();
  const p = fm.joinPath(fm.temporaryDirectory(), 'sobi-' + core.ymd(now) + (fmt === 'csv' ? '.csv' : '.json'));
  fm.writeString(p, fmt === 'csv' ? core.toCSV(all) : core.toJSON(all, now));
  await ShareSheet.present([p]);
  try { fm.remove(p); } catch (e) { /* 임시 파일이라 iOS가 정리 */ }
}

async function openApp(core, store) {
  const safe = (o) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' ');
  // 새 버전이 금방(1.2초 안에) 받아지면 예전 화면을 띄우지 않고 바로 새 버전으로 엽니다.
  const checking = update();
  const quick = await Promise.race([checking, sleep(1200)]);
  if (quick && quick.code) {
    try {
      const Run = Object.getPrototypeOf(async function () {}).constructor;
      return await new Run('module', 'args', 'config', quick.code)(module, args, config);
    } catch (e) { console.error(e); /* 못 열면 지금 버전으로 계속 */ }
  }
  let first = await store.readAll(), note = '';
  // 결제 알림의 버튼을 눌러 열린 경우 먼저 처리
  let etc = null;
  const did = core.act(first.all, args.queryParameters, Date.now());
  if (did) {
    if (did.ops.length) { store.edit((o) => { for (const x of did.ops) core.apply(o, x); }); first = await store.readAll(); await wishAlarm(core, did.ops); }
    note = did.msg; etc = did.etc || null;
  }
  // 단축어의 'URL 열기'로 금액을 넘겨받은 경우 먼저 저장
  const given = did ? null : core.fromQuery(first.all, args.queryParameters, Date.now());
  if (given && given.error) note = given.error;
  else if (given) {
    const own = store.edit((o) => { o.entries[given.rec.id] = given.rec; });
    first = { own, all: core.merge([first.all, own]) };
    note = [given.rec.memo, core.won(given.rec.amount), given.rec.cat ? given.rec.cat + '에 저장했어요' : '저장했어요. 분류를 골라 주세요'].filter(Boolean).join(' · ');
  }
  const html = (state) => PAGE.replace('/*CORE*/', () => CORE.toString()).replace('/*STATE*/', () => safe(state)).replace('/*VERSION*/', VERSION);
  const wv = new WebView();
  let closed = false, wake = null;
  const jobs = [];
  const next = () => jobs.length ? Promise.resolve(jobs.shift()) : closed ? Promise.resolve(null) : new Promise((res) => { wake = res; });
  const give = (job) => { if (wake) { const w = wake; wake = null; w(job); } else if (job) jobs.push(job); };
  // 응답이 없으면 멈추지 않고 넘어가는 화면 호출
  const ask = (code, ms) => Promise.race([
    wv.evaluateJavaScript(code),
    new Promise((_, rej) => Timer.schedule(ms, false, () => rej(new Error('화면 응답 없음')))),
  ]);
  wv.shouldAllowRequest = (req) => {
    if (!String(req.url || '').startsWith('sobi://')) return true;
    // 신호가 오는 순간 바로 받아 둬서, 직후에 화면을 닫아도 저장됩니다.
    give({ ops: ask('window.__take()', 4000).then((t) => JSON.parse(t)).catch((e) => e) });
    return false;
  };
  const say = async (msg) => { if (!closed) try { await ask('window.__fail(' + safe(msg) + ')', 3000); } catch (e) { /* 닫힌 화면 */ } };
  const warn = async (msg) => { const a = new Alert(); a.title = '화면을 그리지 못했어요'; a.message = '기록은 안전해요. X로 닫고 다시 열어 주세요.\n\n' + msg; a.addAction('확인'); await a.present(); };

  // 화면을 띄우기 전에는 말을 걸지 않습니다. 안 보이는 화면은 iOS가 멈추거나 비워 버려 까맣게 뜰 수 있습니다.
  await Promise.race([wv.loadHTML(html(first.all)), sleep(6000)]);
  wv.present(true).then(() => { closed = true; give(null); });

  // 띄운 뒤 실제로 그려졌는지 계속 확인하고, 비어 있으면 저절로 다시 그립니다.
  (async () => {
    let fine = false, greeted = false, bad = 0, tries = 0;
    while (!closed) {
      await sleep(fine ? 3000 : 600);
      if (closed) return;
      let p;
      try { p = String(await ask("window.__ready?(window.__painted?'ok':'wait'):'오류: '+(window.__err||'화면이 비어 있음')", 2500)); } catch (e) { p = '응답 없음'; }
      if (closed) return;
      if (p === 'ok' || (fine && p === 'wait')) {
        fine = true; bad = tries = 0;
        if (!greeted) {
          greeted = true;
          if ((args.queryParameters || {}).add) ask('window.__add()', 3000).catch(() => {}); // 위젯의 지출 입력 버튼
          if (etc) ask('window.__etc(' + safe(etc) + ')', 3000).catch(() => {}); // 기타: 어디에 썼는지 적는 창
          if (note) say(note);
        }
        continue;
      }
      if (++bad < (fine || p === 'wait' ? 3 : 2)) continue;
      bad = 0; fine = false;
      if (++tries > 3) return warn(p);
      try { await Promise.race([wv.loadHTML(html((await store.readAll()).all)), sleep(35000)]); } catch (e) { console.error(e); }
    }
  })().catch((e) => console.error(e));
  const told = checking.then((u) => (u.done && u !== quick ? say(u.msg) : null)); // 늦게 받았으면 알려 주기
  while (true) {
    const job = await next();
    if (!job) break;
    let reply;
    try {
      const got = await job.ops;
      if (got instanceof Error) throw got;
      if (got.some((o) => o.type === 'update')) { await say((await update()).msg); }
      const ops = got.filter((o) => !['update', 'export'].includes(o.type));
      if (ops.length) store.edit((own) => { for (const o of ops) core.apply(own, o); });
      wishAlarm(core, ops); // 화면을 기다리게 하지 않고 뒤에서
      const { all } = await store.readAll();
      for (const o of got) if (o.type === 'export') {
        try { await exportFile(core, all, o.fmt); } catch (e) { console.error(e); await say('파일을 내보내지 못했어요'); }
      }
      reply = 'window.__state(' + safe(all) + ')';
    } catch (e) {
      console.error(e);
      reply = 'window.__fail("저장하지 못했어요. 앱을 닫고 다시 열어 주세요.")';
    }
    if (!closed) try { await ask(reply, 3000); } catch (e) { /* 이미 닫힌 화면 */ }
  }
  await told; // 받는 도중에 닫아도 끝까지
}

// ───────── 위젯 ─────────
// 홈 화면(작은·중간·큰)과 잠금 화면(직사각형·원형·한 줄)을 지원합니다.
function buildWidget(core, all, now) {
  const s = core.summary(all, now), fam = config.widgetFamily || 'small';
  const k = s.week, over = k.remain < 0, left = core.won(Math.abs(k.remain));
  const ask = Object.values(all.entries).filter((e) => !e.deleted && e.status !== 'ok').length + s.fixed.filter((x) => !x.paid && !x.skipped && x.due <= s.p.today).length;
  const month = s.remain < 0 ? core.won(-s.remain) + ' 초과' : core.won(s.remain) + ' 남음';
  const w = new ListWidget();
  w.url = URLScheme.forRunningScript();
  // 15분마다, 그리고 날짜가 바뀌면 바로 새로 고쳐 달라고 요청 (실제 시각은 iOS가 정함)
  const d = new Date(now), midnight = +new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 1);
  w.refreshAfterDate = new Date(Math.min(now + 15 * 6e4, midnight));
  const text = (box, t, font, color, scale) => {
    const x = box.addText(t); x.font = font; x.lineLimit = 1; x.minimumScaleFactor = scale || 0.7;
    if (color) x.textColor = color;
    return x;
  };

  if (fam === 'accessoryInline') { text(w, over ? '이번 주 ' + left + ' 더 씀' : '이번 주 ' + left + ' 남음', Font.systemFont(14)); return w; }
  if (fam === 'accessoryCircular') {
    w.addAccessoryWidgetBackground = true;
    const v = Math.abs(k.remain), short = v >= 1e4 ? (Math.floor(v / 1000) / 10) + '만' : core.won(v).slice(0, -1);
    for (const [t, f] of [[over ? '초과' : '이번 주', Font.systemFont(11)], [short, Font.boldSystemFont(16)]]) text(w, t, f, null, 0.5).centerAlignText();
    return w;
  }
  if (fam === 'accessoryRectangular') {
    text(w, over ? '이번 주 더 쓴 돈' : '이번 주 쓸 수 있는 돈', Font.systemFont(13));
    text(w, left, Font.boldSystemFont(24), null, 0.5);
    text(w, '이번 달 ' + month, Font.systemFont(12));
    return w;
  }

  const c = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
  const ink = c('#1b2016', '#f0f3e9'), dim = c('#5f6755', '#9ba390'), go = c('#48741a', '#b4dc5c'), red = c('#b93f1d', '#ff8f6b'), warn = c('#8a5a00', '#f0c265'), track = c('#dfe3d6', '#2b3025');
  w.backgroundColor = c('#f3f5ee', '#000000');
  w.setPadding(16, 16, 14, 16);
  const bar = (box, pct, width, h) => {
    const t = box.addStack(); t.size = new Size(width, h); t.backgroundColor = track; t.cornerRadius = h / 2; t.layoutHorizontally();
    const f = Math.round(width * Math.min(100, Math.max(0, pct)) / 100);
    if (f > 0) { const b = t.addStack(); b.size = new Size(Math.max(h, f), h); b.cornerRadius = h / 2; b.backgroundColor = pct >= 100 ? red : pct >= 80 ? warn : go; }
    t.addSpacer();
  };
  const unit = Device.isPad() ? 108 : 124;
  const used = k.budget > 0 ? k.used / k.budget * 100 : 100;
  const main = (box) => {
    text(box, over ? '이번 주 더 쓴 돈' : '이번 주 쓸 수 있는 돈', Font.semiboldSystemFont(13), ink);
    box.addSpacer(2);
    text(box, left, Font.heavySystemFont(30), over ? red : go, 0.5);
    box.addSpacer();
    bar(box, used, unit, 8);
    box.addSpacer(6);
    text(box, '이번 달 ' + month, Font.semiboldSystemFont(12), ink);
    text(box, ask ? '확인 필요 ' + ask + '건' : (k.left > 1 ? '이번 주 ' + k.left + '일 남음' : '이번 주 마지막 날') + ' · ' + core.hm(now), Font.systemFont(11), ask ? warn : dim);
  };
  if (fam === 'small') { main(w); return w; }

  const row = w.addStack(); row.layoutHorizontally();
  const a = row.addStack(); a.layoutVertically(); main(a);
  row.addSpacer(18);
  const b = row.addStack(); b.layoutVertically();
  // 예산을 정한 분류를 먼저, 나머지는 많이 쓴 순서로
  const cb = all.settings.catBudgets || {}, lead = ['배달', '쇼핑', '구독'];
  const cats = core.CATS.slice().sort((x, y) => (cb[y] > 0) - (cb[x] > 0) || (s.byCat[y] || 0) - (s.byCat[x] || 0) || lead.includes(y) - lead.includes(x)).slice(0, fam === 'large' || fam === 'extraLarge' ? 7 : 3);
  for (const c1 of cats) {
    const v = s.byCat[c1] || 0, line = b.addStack(); line.layoutHorizontally(); line.centerAlignContent();
    text(line, c1, Font.systemFont(13), dim); line.addSpacer();
    text(line, core.won(v), Font.semiboldSystemFont(13), cb[c1] > 0 && v >= cb[c1] ? red : cb[c1] > 0 && v >= cb[c1] * 0.8 ? warn : ink);
    b.addSpacer(7);
  }
  b.addSpacer();
  const add = b.addStack(); add.layoutHorizontally(); add.centerAlignContent(); add.backgroundColor = go; add.cornerRadius = 12; add.setPadding(8, 0, 8, 0);
  add.url = runURL({ add: 1 });
  add.addSpacer(); text(add, '+ 지출 입력', Font.boldSystemFont(13), c('#ffffff', '#161c08')); add.addSpacer();
  return w;
}

async function main() {
  const core = CORE();
  const given = args.shortcutParameter != null ? toText(args.shortcutParameter) : (args.plainTexts || []).join('\n');
  const inWidget = config.runsInWidget || config.runsInAccessoryWidget;
  const fromShortcut = !inWidget && (args.shortcutParameter != null || (args.plainTexts || []).length > 0 || (config.runsWithSiri && !config.runsInApp));
  try {
    const store = makeStore(core);
    if (fromShortcut) Script.setShortcutOutput(await autoInput(core, store, given));
    else if (inWidget) {
      const { all } = await store.readAll();
      Script.setWidget(buildWidget(core, all, Date.now()));
    } else await openApp(core, store);
  } catch (e) {
    console.error(e);
    if (fromShortcut) {
      const n = new Notification();
      n.title = '지출을 자동 기록하지 못했어요'; n.body = '소비 앱을 열어 직접 입력해 주세요.';
      await n.schedule();
      Script.setShortcutOutput('실패: ' + e.message);
    } else if (inWidget) {
      const w = new ListWidget();
      w.addText('기록을 읽지 못했어요. 눌러서 앱을 열어 주세요.').font = Font.systemFont(12);
      w.url = URLScheme.forRunningScript();
      w.refreshAfterDate = new Date(Date.now() + 5 * 6e4);
      Script.setWidget(w);
    } else {
      const a = new Alert();
      a.title = '앱을 열지 못했어요';
      a.message = '기록은 그대로 두었어요. 이 화면을 캡처해서 보내 주세요.\n\n' + e.message;
      a.addAction('확인'); await a.present();
    }
  }
  Script.complete();
}

await main();
