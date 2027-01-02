const CORE = function () {
  // 카드 알림·직접 입력에서 쓰는 분류. 배달은 따로 관리하려고 식비와 나눠 둡니다.
  const CATS = ['식비', '카페/간식', '배달', '쇼핑', '구독', '교통', '주거/공과금', '의료', '기타'];
  const INCOME = '수입';
  const PICKS = ['토스', '국민', '현금', '이체']; // 입력 창에서 고르는 결제수단
  const METHODS = PICKS.concat('카드', '페이'); // 예전 기록에 남은 값까지
  const DEFAULTS = { budget: 100000, startDay: 1, catBudgets: {}, updatedAt: 0 };
  const DUP_MS = 5 * 60 * 1000;
  const BOOKS = ['entries', 'rules', 'fixed', 'wishes'];
  const WAIT_MS = 24 * 36e5; // 살까 말까: 하루 뒤에 다시 묻기

  const blank = () => ({ v: 2, entries: {}, rules: {}, fixed: {}, wishes: {}, settings: { ...DEFAULTS }, log: [] });
  const fixCat = (c) => (c === '카페·간식' ? '카페/간식' : c); // 1.0 기록 호환

  // 기기마다 파일이 따로라서, 같은 기록은 더 최근에 고친 쪽을 씁니다.
  function merge(list) {
    const out = blank();
    for (const s of list) {
      if (!s) continue;
      for (const k of BOOKS)
        for (const id in s[k] || {}) {
          const a = out[k][id], b = s[k][id];
          if (!a || b.updatedAt > a.updatedAt) out[k][id] = b.cat === '카페·간식' ? { ...b, cat: fixCat(b.cat) } : b;
        }
      if (s.settings && s.settings.updatedAt > out.settings.updatedAt) out.settings = { ...DEFAULTS, ...s.settings };
      out.log = out.log.concat(s.log || []);
    }
    out.log.sort((a, b) => b.at - a.at);
    return out;
  }

  function apply(s, op) {
    const into = (k, id) => { if (!s[k]) s[k] = {}; s[k][id] = op.rec; };
    if (op.type === 'put') into('entries', op.rec.id);
    else if (op.type === 'fixed') into('fixed', op.rec.id);
    else if (op.type === 'wish') into('wishes', op.rec.id);
    else if (op.type === 'rule') into('rules', op.key);
    else if (op.type === 'settings') s.settings = op.value;
    return s;
  }

  const newId = (now) => now.toString(36) + Math.random().toString(36).slice(2, 7);
  const won = (n) => (n < 0 ? '-' : '') + Math.abs(Math.round(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '원';
  const norm = (m) => String(m || '').toLowerCase().replace(/\(주\)|주식회사|㈜|\s/g, '');
  const num = (x) => parseInt(String(x).replace(/,/g, ''), 10);

  // 카드·계좌·전화번호처럼 생긴 숫자는 어디에도 저장하지 않습니다. (날짜와 금액은 그대로)
  function scrub(t) {
    return String(t == null ? '' : t)
      .replace(/\d{4}[- *]+[\d*]{4}[- *]+[\d*]{4}[- *]+\d{3,4}/g, '[번호 삭제]')
      .replace(/(?<![\d,])(?!\d{4}-\d{1,2}-\d{1,2}(?!\d))\d{2,6}-\d{2,6}-\d{2,8}(?:-\d{1,6})?/g, '[번호 삭제]')
      .replace(/(?<![\d,])\d{10,19}(?![\d,])/g, '[번호 삭제]');
  }

  // 무엇으로 냈는지: 직접 고른 값이 먼저, 없으면 카드 알림에 적힌 이름으로 구분
  function source(e) {
    if (PICKS.includes(e.method)) return e.method;
    if (/토스/.test(e.card || '')) return '토스';
    if (/KB|국민/i.test(e.card || '')) return '국민';
    return e.method || '';
  }

  // ── 기간과 예산 ──
  function period(now, startDay, offset) {
    const d = new Date(now), o = offset || 0;
    const shift = (d.getDate() < startDay ? -1 : 0) + o;
    const start = new Date(d.getFullYear(), d.getMonth() + shift, startDay);
    const end = new Date(d.getFullYear(), d.getMonth() + shift + 1, startDay);
    const today = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const days = (a, b) => Math.round((b - a) / 864e5);
    return { start: +start, end: +end, today: +today, total: days(start, end), left: days(today, end) };
  }

  // 지출로 세는 기록인지 (수입·중복 의심·확인 전 취소는 제외)
  const counts = (e) => !e.deleted && e.kind !== 'income' && e.status !== 'dup' && !(e.kind === 'cancel' && e.status === 'pending');
  const within = (s, a, b) => Object.values(s.entries).filter((e) => !e.deleted && e.at >= a && e.at < b);

  // 고정비가 이 기간에 이미 나갔는지: 직접 연결된 기록, 이름이 같은 기록, 분류·금액이 같은 기록 순으로 확인
  function fixedState(s, p) {
    const pool = within(s, p.start, p.end).filter((e) => counts(e) && e.amount > 0), used = {};
    const items = Object.values(s.fixed).filter((f) => !f.deleted).sort((a, b) => a.day - b.day);
    const hit = {};
    const tests = [
      (f, e) => e.fixedId === f.id,
      (f, e) => !e.fixedId && norm(f.name).length > 1 && norm((e.merchant || '') + (e.memo || '')).includes(norm(f.name)),
      (f, e) => !e.fixedId && e.cat === f.cat && e.amount === f.amount,
    ];
    for (const t of tests) for (const f of items) if (!hit[f.id]) { const e = pool.find((x) => !used[x.id] && t(f, x)); if (e) { hit[f.id] = e; used[e.id] = 1; } }
    return items.map((f) => {
      const a = new Date(p.start), last = new Date(a.getFullYear(), a.getMonth() + 1, 0).getDate();
      let due = +new Date(a.getFullYear(), a.getMonth(), Math.min(f.day, last));
      if (due < p.start) due = +new Date(a.getFullYear(), a.getMonth() + 1, f.day);
      return { f, due, paid: hit[f.id] || null, skipped: f.skip === p.start };
    });
  }

  function summary(s, now) {
    const p = period(now, s.settings.startDay);
    let before = 0, today = 0;
    const byCat = {};
    for (const e of within(s, p.start, p.end)) {
      if (!counts(e)) continue;
      if (e.at >= p.today) today += e.amount; else before += e.amount;
      const c = e.cat || '미분류';
      byCat[c] = (byCat[c] || 0) + e.amount;
    }
    const fixed = fixedState(s, p);
    const reserved = fixed.reduce((n, x) => n + (x.paid || x.skipped ? 0 : x.f.amount), 0);
    const budget = s.settings.budget;
    const daily = Math.max(0, Math.floor((budget - before - reserved) / p.left));
    const remain = budget - before - today;
    const free = remain - reserved;
    const week = weekOf(s, now, p, fixed, reserved);
    return {
      p, budget, daily, today, remain, reserved, free, byCat, fixed, week,
      spent: before + today,
      todayLeft: daily - today,
      tomorrow: p.left > 1 ? Math.max(0, Math.floor(free / (p.left - 1))) : null,
      alerts: alerts(s.settings, before + today, byCat, week),
    };
  }

  // 이번 주(월~일) 예산. 달이 바뀌는 주는 이 기간에 속한 날만 셉니다.
  // 등록한 고정비는 처음부터 빼 두므로, 실제로 나가도 그 주 예산을 깎지 않습니다.
  function weekOf(s, now, p, fixed, reserved) {
    const day = (t, n) => { const d = new Date(t); return +new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); };
    const days = (a, b) => Math.round((b - a) / 864e5);
    const mon = day(p.today, -((new Date(p.today).getDay() + 6) % 7));
    const start = Math.max(mon, p.start), end = Math.min(day(mon, 7), p.end);
    const paid = {}; let fixedSum = reserved;
    for (const x of fixed) if (x.paid) { paid[x.paid.id] = 1; fixedSum += x.paid.amount; }
    let past = 0, used = 0, today = 0;
    for (const e of within(s, p.start, p.end)) {
      if (!counts(e) || paid[e.id]) continue;
      if (e.at < start) past += e.amount; else used += e.amount;
      if (e.at >= p.today) today += e.amount;
    }
    const pool = s.settings.budget - fixedSum, len = days(start, end), left = days(p.today, end);
    const budget = Math.max(0, Math.floor((pool - past) / days(start, p.end) * len));
    const nextLen = Math.min(7, days(end, p.end));
    return {
      start, end, len, left, budget, used, today, remain: budget - used,
      perDay: Math.max(0, Math.floor((budget - used + today) / left)), // 오늘 아침 기준, 남은 날에 고르게 나눈 하루치
      next: nextLen > 0 ? Math.max(0, Math.floor((pool - past - used) / days(end, p.end) * nextLen)) : null, nextLen,
    };
  }

  // 80% / 100% 도달 경고
  function alerts(set, spent, byCat, week) {
    const out = [];
    const add = (name, used, limit) => {
      if (!(limit > 0) || used < limit * 0.8) return;
      out.push({ name, used, limit, pct: Math.floor(used / limit * 100), over: used >= limit });
    };
    if (week) add('이번 주', week.used, week.budget);
    add('이번 달 전체', spent, set.budget);
    for (const c of CATS) add(c, byCat[c] || 0, (set.catBudgets || {})[c]);
    return out;
  }

  // ── 리포트 ──
  const label = (e) => e.memo && (!e.merchant || isPay(e.merchant)) ? e.memo : e.merchant || e.memo || '내용 없음';
  function report(s, now, offset) {
    const d0 = s.settings.startDay, p = period(now, d0, offset), q = period(now, d0, offset - 1);
    const cur = offset === 0;
    const elapsed = cur ? p.total - p.left + 1 : p.total;
    const qEnd = new Date(q.start); qEnd.setDate(qEnd.getDate() + elapsed);
    const cut = cur ? Math.min(+qEnd, q.end) : q.end;
    const tally = (a, b) => {
      const r = { total: 0, income: 0, n: 0, cat: {}, cnt: {} };
      for (const e of within(s, a, b)) {
        if (e.kind === 'income') { r.income += e.amount; continue; }
        if (!counts(e)) continue;
        const c = e.cat || '미분류';
        r.total += e.amount; r.cat[c] = (r.cat[c] || 0) + e.amount;
        if (e.amount > 0) { r.n++; r.cnt[c] = (r.cnt[c] || 0) + 1; }
      }
      return r;
    };
    const now_ = tally(p.start, p.end), last = tally(q.start, q.end), same = tally(q.start, cut);
    const names = Object.keys({ ...now_.cat, ...same.cat });
    const plus = names.reduce((n, c) => n + Math.max(0, now_.cat[c] || 0), 0);
    const cats = names.map((c) => ({ cat: c, amount: now_.cat[c] || 0, n: now_.cnt[c] || 0, prev: same.cat[c] || 0, share: plus ? Math.max(0, now_.cat[c] || 0) / plus * 100 : 0 }))
      .sort((a, b) => b.amount - a.amount);
    return { p, q, cur, elapsed, now: now_, last, same, cats, fixed: fixedState(s, p), hasLast: last.n > 0 };
  }

  function detail(s, p, cat) {
    const g = {};
    for (const e of within(s, p.start, p.end)) {
      if (!counts(e) || (e.cat || '미분류') !== cat) continue;
      const k = norm(label(e));
      if (!g[k]) g[k] = { name: label(e), amount: 0, n: 0 };
      g[k].amount += e.amount; g[k].n += e.amount > 0 ? 1 : 0;
    }
    return Object.values(g).sort((a, b) => b.amount - a.amount);
  }

  // 절약 시나리오: 실제 기록에서 계산된 것만
  function scenarios(s, now) {
    const r = report(s, now, 0), m = summary(s, now), out = [];
    const day = r.elapsed;
    if (day >= 5 && m.p.left > 1) {
      const variable = m.spent - m.fixed.reduce((n, x) => n + (x.paid ? x.paid.amount : 0), 0);
      const end = Math.round(m.spent + m.reserved + variable / day * (m.p.left - 1));
      if (end > m.budget && m.tomorrow != null)
        out.push({ t: '지금 속도면 월말에 ' + won(end), d: '예산보다 ' + won(end - m.budget) + ' 많아요. ' + (m.tomorrow > 0 ? '내일부터 하루 ' + won(m.tomorrow) + '이면 예산 안에 들어와요.' : '남은 예산은 없어요.') });
    }
    for (const c of ['배달', '카페/간식', '쇼핑']) {
      const n = r.now.cnt[c] || 0, sum = r.now.cat[c] || 0;
      if (n < 2 || sum <= 0) continue;
      const avg = Math.round(sum / n), cutN = Math.max(1, Math.round(n / 4));
      out.push({ t: c + ' ' + cutN + '번 줄이면 ' + won(avg * cutN), d: '이번 달 ' + n + '번, 한 번에 평균 ' + won(avg) + ' 썼어요.', save: avg * cutN });
    }
    const subs = r.fixed.filter((x) => x.f.cat === '구독' && !x.skipped).sort((a, b) => b.f.amount - a.f.amount);
    if (subs.length) out.push({ t: subs[0].f.name + ' 해지하면 1년에 ' + won(subs[0].f.amount * 12), d: (subs.length > 1 ? '구독 ' + subs.length + '개 중 가장 비싸요. ' : '') + '한 달 ' + won(subs[0].f.amount) + '이에요.', save: subs[0].f.amount });
    return out;
  }

  // ── 분류 ──
  const PAY = ['네이버파이낸셜', '네이버페이', 'naverpay', '카카오페이', 'kakaopay', '토스페이', '토스페이먼츠', '페이코', 'payco',
    '이니시스', '나이스페이', '나이스정보', 'kcp', '다날', '갤럭시아', '스마일페이', '헥토파이낸셜', 'ksnet'];
  const WORDS = [
    ['구독', ['구독', '멤버십', '넷플릭스', 'netflix', '유튜브', 'youtube', 'google', '구글', 'apple.com', '애플', '스포티파이', 'spotify', '멜론', '티빙', '웨이브', '디즈니', 'openai', 'chatgpt', '챗gpt', 'anthropic', 'claude', '클로드', '쿠팡와우', '밀리의서재', '왓챠']],
    ['배달', ['배달', '우아한형제들', '배민', '쿠팡이츠', '요기요', '위대한상상', '땡겨요']],
    ['의료', ['병원', '약국', '치과', '의원', '한의원', '안과', '피부과', '정형외과', '내과', '감기약', '약값', '진료', '건강검진']],
    ['주거/공과금', ['월세', '관리비', '전기세', '전기요금', '가스비', '가스요금', '도시가스', '수도세', '수도요금', '통신비', '핸드폰요금', '휴대폰요금', '인터넷요금', '한국전력', '공과금', '보증금']],
    ['카페/간식', ['스타벅스', '메가커피', '메가엠지씨', '컴포즈', '빽다방', '이디야', '투썸', '할리스', '폴바셋', '배스킨', '파리바게뜨', '뚜레쥬르', '던킨', '카페', '커피', '라떼', '아메리카노', '간식', '디저트', '아이스크림', '과자', '음료', '케이크', '빵', '도넛', '버블티']],
    ['교통', ['티머니', '코레일', 'ktx', '카카오t', '카카오모빌리티', '택시', '버스', '지하철', 'srt', '주유', '기차', '교통카드', '교통비', '톨비', '주차', '따릉이', '비행기']],
    ['쇼핑', ['쿠팡', '11번가', '지마켓', 'g마켓', '옥션', '무신사', '올리브영', '다이소', '에이블리', '지그재그', '알리익스프레스', 'aliexpress', '테무', 'temu', '오늘의집', '버킷플레이스', '29cm', '유니클로', '크림(kream)', 'kream', '스마트스토어', '쇼핑', '옷', '신발', '바지', '티셔츠', '화장품', '택배']],
    ['식비', ['gs25', '지에스25', '씨유', '세븐일레븐', '이마트24', '편의점', '맥도날드', '버거킹', '롯데리아', '맘스터치', '서브웨이', '김밥', '식당', '국밥', '이마트', '홈플러스', '롯데마트', '마트', '장보기', '점심', '저녁', '아침', '밥', '라면', '치킨', '피자', '햄버거', '고기', '돈까스', '떡볶이', '회식', '식비', '술']],
  ];
  const isPay = (m) => { const k = norm(m); return PAY.some((w) => k.includes(w)); };
  function guess(text, rules) {
    const k = norm(text);
    if (!k || isPay(text)) return null;
    if (rules[k]) return fixCat(rules[k].cat);
    for (const c of CATS) if (k === norm(c)) return c;
    if (/^cu(?![a-z])/.test(k)) return '식비';
    for (const [cat, words] of WORDS) if (words.some((w) => k.includes(w))) return cat;
    return null;
  }

  // ── 자연어 입력: "점심 9500원 카드", "어제 택시 1만2천원", "용돈 10만원" ──
  const UNIT = '(?!\\s*(?:개|잔|명|인분|시|분|일|월|년|번|층|호|박|회|cm|g|kg|ml|호선))';
  const MONEY = [
    [/(\d+(?:\.\d+)?)\s*만\s*(?:(\d)\s*천\s*(\d{1,3}(?!\d))?|(\d{3,4}))?\s*원?/, (m) => parseFloat(m[1]) * 1e4 + (m[2] ? m[2] * 1000 : 0) + (+m[3] || 0) + (+m[4] || 0)],
    [/(\d+(?:\.\d+)?)\s*천\s*(\d{1,3}(?!\d))?\s*원?/, (m) => parseFloat(m[1]) * 1000 + (+m[2] || 0)],
    [/(\d[\d,]*)\s*원/, (m) => num(m[1])],
    [/(?:^|\s)만\s?원/, () => 10000],
    [/(?:^|\s)천\s?원/, () => 1000],
    [new RegExp('(?:^|\\s)(\\d{1,3}(?:,\\d{3})+|\\d{3,8})(?![\\d,])' + UNIT + '(?=\\s|$)'), (m) => num(m[1])],
    [new RegExp('[가-힣a-zA-Z](\\d{3,8})(?=\\s|$)'), (m) => num(m[1]), 1],
  ];
  function sayOne(raw, now, rules) {
    let t = ' ' + scrub(raw).replace(/\s+/g, ' ').trim() + ' ', at = now;
    const today = new Date(now);
    const setDay = (y, m, d) => {
      const x = new Date(y, m, d, today.getHours(), today.getMinutes());
      if (x.getMonth() !== ((m % 12) + 12) % 12) return false;
      if (+x > now + 864e5) x.setFullYear(x.getFullYear() - 1); // "12월 31일"을 1월에 적으면 작년
      at = +x; return true;
    };
    const Y = today.getFullYear(), M = today.getMonth(), D = today.getDate();
    const cut = (re, f) => { const m = t.match(re); if (m && f(m) !== false) t = t.replace(m[0], ' '); };
    cut(/\s(오늘|어제|그저께|그제)(?=\s)/, (m) => { const b = { 오늘: 0, 어제: 1 }[m[1]]; at = +new Date(Y, M, D - (b == null ? 2 : b), today.getHours(), today.getMinutes()); });
    cut(/\s(\d{1,2})일\s?전(?=\s)/, (m) => { at = +new Date(Y, M, D - m[1], today.getHours(), today.getMinutes()); });
    cut(/\s(\d{1,2})월\s?(\d{1,2})일(?=\s)/, (m) => setDay(Y, m[1] - 1, +m[2]));
    cut(/\s(\d{1,2})\/(\d{1,2})(?=\s)/, (m) => setDay(Y, m[1] - 1, +m[2]));

    let amount = 0;
    for (const [re, f, keep] of MONEY) {
      const m = t.match(re);
      if (!m) continue;
      amount = Math.round(f(m));
      t = t.replace(m[0], keep ? m[0][0] + ' ' : ' ');
      break;
    }
    let method = '';
    cut(/\s(토스뱅크|토스|국민은행|국민|KB)\s?(?:체크|신용)?(?:카드)?(?:로|으로)?(?=\s)/i, (m) => { method = /토스/.test(m[1]) ? '토스' : '국민'; });
    if (!method) cut(/\s(체크카드|신용카드|카드|현금|계좌이체|이체|네이버페이|카카오페이|토스페이|삼성페이|애플페이|페이)(?:로|으로)?(?=\s)/, (m) => {
      method = /카드/.test(m[1]) ? '카드' : /현금/.test(m[1]) ? '현금' : /이체/.test(m[1]) ? '이체' : '페이';
    });
    const memo = t.replace(/\s+/g, ' ').replace(/^[\s,+·-]+|[\s,+·-]+$/g, '').slice(0, 40);
    const income = /(^|\s)\+/.test(raw) || (/(월급|급여|용돈|수입|입금|환급|보너스|알바비|판매)/.test(memo) && !/(드림|드렸|보냄|보냈|줌|줬|드리)/.test(memo));
    return { amount, memo, method, at, kind: income ? 'income' : 'pay', cat: income ? INCOME : guess(memo, rules) };
  }
  // 쉼표나 줄바꿈으로 여러 건을 한 번에
  const say = (raw, now, rules) => String(raw || '').split(/\n|,(?!\d{3}(?!\d))/).map((x) => x.trim()).filter(Boolean).map((x) => sayOne(x, now, rules));

  // 단축어 주소로 받은 값: ?amount=9500&title=스타벅스&category=카페 또는 ?text=점심 9500원
  function fromQuery(s, q, now) {
    if (!q || (q.amount == null && !q.text)) return null;
    let r;
    if (q.amount != null) {
      const amount = Math.round(Number(String(q.amount).replace(/[,원₩\s]/g, '')));
      const memo = scrub(q.title || '').trim().slice(0, 40), w = norm(q.category);
      const cat = w ? CATS.find((c) => norm(c) === w || c.split('/').includes(w)) || guess(q.category, {}) : null;
      const income = w === INCOME || q.type === 'income' || q.type === INCOME;
      r = { amount, memo, method: METHODS.includes(q.method) ? q.method : '', at: now, kind: income ? 'income' : 'pay', cat: income ? INCOME : cat || guess(memo, s.rules) };
    } else r = sayOne(q.text, now, s.rules);
    if (!(r.amount > 0) || r.amount > 1e9) return { error: '금액을 읽지 못했어요' };
    return { rec: { id: newId(now), at: r.at, updatedAt: now, kind: r.kind, amount: r.amount, merchant: '', card: '', memo: r.memo, method: r.method, cat: r.cat, status: r.cat ? 'ok' : 'pending', auto: false } };
  }

  // ── 카드 알림 해석 ──
  // 알림에서 잔액, 별표로 일부 가린 계좌번호와 이름까지 지웁니다.
  const mask = (t) => scrub(String(t).replace(/(잔액|누적(?:금액)?)\s*:?\s*-?[\d,]+\s*원?/g, '$1 ***')
    .replace(/\d{2,6}-[\d*]{2,6}-[\d*]{2,8}/g, (m) => (m.includes('*') ? '[번호 삭제]' : m)).replace(/[가-힣]\*[가-힣]*님/g, '[이름]'));
  function parse(raw, now) {
    const text = String(raw || '').replace(/\u00a0/g, ' ').trim();
    const clean = mask(text);
    if (!clean) return { skip: '내용이 비어 있음', clean };
    const flat = clean.replace(/\s+/g, ' ');
    if (/결제\s*(가|를|이)?\s*(실패|거절|예정|오류|안\s)/.test(flat)) return { skip: '실제 결제가 아님', clean };

    // 토스: "1,000원 결제" / "토스뱅크 체크카드 | 네이버 파이낸셜 잔액 12,345원"
    const toss = flat.match(/^([\d,]+)\s*원\s*결제\s*(취소(?:\s*완료)?)?\s+([^|]{1,30}?)\s*\|\s*(.+)$/);
    if (toss) {
      const merchant = toss[4].replace(/\s*잔액\s*\*\*\*.*$/, '').trim();
      return { kind: /취소/.test(flat) ? 'cancel' : 'pay', amount: num(toss[1]), card: toss[3], merchant, sure: true, clean };
    }
    // KB Pay: "[KB Pay] KB국민카드 1*2* 03/15 12:30 5,000원 가게이름 승인"
    const kb = flat.match(/\[KB ?Pay\]\s*(.{1,30}?)\s+[\d*]{4}\s+(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})\s+([\d,]+)\s*원\s*(.+)$/i);
    if (kb) {
      if (/거절|실패|불가/.test(kb[7])) return { skip: '실제 결제가 아님', clean };
      const end = kb[7].match(/^(?:(?:일시불|할부|\d{1,2}개월)\s+)?(.+?)\s*(승인\s*취소|취소\s*승인|매출\s*취소|취소|승인)(?![가-힣])/);
      if (end && num(kb[6]) > 0) {
        // 알림이 늦게 와도 결제한 시각으로 기록 (3일 안쪽일 때만)
        const d = new Date(now), at = +new Date(d.getFullYear() - (+kb[2] > d.getMonth() + 1 ? 1 : 0), kb[2] - 1, +kb[3], +kb[4], +kb[5]);
        return {
          kind: /취소/.test(end[2]) ? 'cancel' : 'pay', amount: num(kb[6]), card: kb[1], sure: true, clean,
          merchant: end[1].replace(/\(주\)|㈜|주식회사/g, '').trim(), at: at <= now + 12e4 && now - at < 3 * 864e5 ? Math.min(at, now) : now,
        };
      }
    }
    // 은행 입출금 알림은 카드 알림과 같은 결제가 두 번 들어오므로 기록하지 않기
    if (/^(출금|입금)\s*[\d,]+\s*원/.test(flat)) return { skip: '은행 입출금 알림', clean };

    // 그 밖의 카드 알림: 형식을 아직 모르므로 금액만 읽고 반드시 확인받기
    if (/예정|청구|실패|거절|한도|이벤트|혜택|할인|쿠폰|적립|복권|응모|최대/.test(flat)) return { skip: '결제 알림이 아님', clean };
    const cancel = /취소|환불/.test(flat);
    if (!cancel && !/결제|승인|사용/.test(flat)) return { skip: '결제 알림이 아님', clean };
    const krw = flat.match(/([\d,]*\d)\s*원/);
    if (krw && num(krw[1]) > 0) return { kind: cancel ? 'cancel' : 'pay', amount: num(krw[1]), card: '', merchant: '', sure: false, clean };
    if (/(\$|USD|EUR|JPY)\s*[\d.,]+|[\d.,]+\s*(USD|EUR|JPY|달러|엔)/i.test(flat))
      return { kind: cancel ? 'cancel' : 'pay', amount: 0, card: '', merchant: '', sure: false, clean };
    return { skip: '금액을 못 찾음', clean };
  }

  // 알림 하나를 기록으로. { rec?, log } 를 돌려줍니다.
  function ingest(s, raw, now) {
    const r = parse(raw, now), at = r.at || now;
    const log = { at: now, text: r.clean.slice(0, 200) };
    if (r.skip) return { log: { ...log, result: '무시: ' + r.skip } };
    const rec = {
      id: newId(now), at, updatedAt: now, kind: r.kind, amount: r.amount, method: '카드',
      merchant: r.merchant, card: r.card, memo: '', cat: null, status: 'pending', auto: true,
    };
    if (!r.sure) rec.raw = r.clean.slice(0, 200);
    if (r.kind === 'pay') {
      const twin = r.amount > 0 && Object.values(s.entries).some((e) =>
        !e.deleted && e.auto && e.kind === 'pay' && e.status !== 'dup' && e.amount === r.amount && Math.abs(at - e.at) < DUP_MS);
      const cat = r.sure ? guess(r.merchant, s.rules) : null;
      if (cat) rec.cat = cat;
      rec.status = twin ? 'dup' : cat ? 'ok' : 'pending';
    }
    const word = rec.status === 'dup' ? '중복인지 확인 필요' : rec.kind === 'cancel' ? '취소 확인 필요' : rec.status === 'ok' ? '기록: ' + rec.cat : '확인 필요';
    return { rec, log: { ...log, result: word } };
  }

  // 취소 알림의 원래 결제 찾기
  function original(s, c) {
    return Object.values(s.entries)
      .filter((e) => !e.deleted && e.kind === 'pay' && e.status !== 'dup' && !e.refunded && e.amount === c.amount && e.at <= c.at && c.at - e.at < 60 * 864e5
        && (!c.merchant || !e.merchant || norm(c.merchant) === norm(e.merchant)))
      .sort((a, b) => b.at - a.at)[0] || null;
  }

  // ── 알림에서 바로 처리하기 ──
  // 직접 고른 분류는 기억했다가 같은 가게·같은 내용에 다시 씁니다. 네이버페이 같은 간편결제는 가게를 모르므로 기억하지 않습니다.
  function learn(s, e, cat, now) {
    const k = e.merchant && !isPay(e.merchant) ? e.merchant : !e.merchant ? e.memo : '';
    return k && guess(k, s.rules) !== cat ? [{ type: 'rule', key: norm(k), rec: { cat, updatedAt: now } }] : [];
  }
  // ── 살까 말까 ── status: wait(고민 중) → skip(안 삼) / buy(사기로 함)
  const newWish = (name, amount, now) => ({ id: newId(now), name: scrub(name).trim().slice(0, 40), amount, at: now, due: now + WAIT_MS, status: 'wait', updatedAt: now });
  function wishes(s, now) {
    const all = Object.values(s.wishes || {}).filter((w) => !w.deleted), p = period(now, s.settings.startDay);
    const wait = all.filter((w) => w.status === 'wait').sort((a, b) => a.due - b.due), skip = all.filter((w) => w.status === 'skip');
    const sum = (a) => a.reduce((n, w) => n + w.amount, 0);
    return { due: wait.filter((w) => w.due <= now), wait: wait.filter((w) => w.due > now), saved: sum(skip), n: skip.length, month: sum(skip.filter((w) => w.doneAt >= p.start && w.doneAt < p.end)) };
  }
  const wishButtons = (w) => [['안 살래요', { act: 'wskip', id: w.id }], ['살래요', { act: 'wbuy', id: w.id }], ['하루 더 고민', { act: 'wlater', id: w.id }]];
  function wishAct(s, q, now) {
    const w = (s.wishes || {})[q.id];
    if (!w || w.deleted) return { ops: [], msg: '이미 지운 항목이에요' };
    if (w.status !== 'wait') return { ops: [], msg: '이미 정한 항목이에요' };
    const set = (ch, msg) => ({ ops: [{ type: 'wish', rec: { ...w, ...ch, updatedAt: Math.max(now, w.updatedAt + 1) } }], msg });
    if (q.act === 'wskip') return set({ status: 'skip', doneAt: now }, won(w.amount) + ' 아꼈어요');
    if (q.act === 'wbuy') return set({ status: 'buy', doneAt: now }, '알겠어요. 결제하면 지출로 기록돼요');
    return set({ due: now + WAIT_MS }, '내일 이 시간에 다시 물어볼게요');
  }

  // 알림에 붙일 버튼. 같은 가게에서 자주 고른 분류가 앞에 옵니다.
  function buttons(s, e) {
    if (e.status === 'dup') return [['같은 결제예요', { act: 'same', id: e.id }], ['다른 결제예요', { act: 'diff', id: e.id }]];
    if (e.kind === 'cancel' && e.status === 'pending' && e.amount > 0) return [['맞아요, 지출에서 빼기', { act: 'refund', id: e.id }], ['무시', { act: 'same', id: e.id }]];
    if (e.status !== 'pending' || !(e.amount > 0)) return [];
    const used = {};
    if (e.merchant) for (const x of Object.values(s.entries)) if (!x.deleted && x.status === 'ok' && norm(x.merchant) === norm(e.merchant)) used[x.cat] = (used[x.cat] || 0) + 1;
    return ['쇼핑', '배달', '구독', '식비', '카페/간식', '교통', '의료', '주거/공과금', '기타']
      .map((c, i) => [c, i]).sort((a, b) => (used[b[0]] || 0) - (used[a[0]] || 0) || a[1] - b[1])
      .map(([c]) => [c === '기타' ? '기타 (직접 적기)' : c, { act: 'cat', cat: c, id: e.id }]);
  }
  // 버튼을 눌렀을 때 할 일: { ops, msg, etc? }
  function act(s, q, now) {
    if (q && ['wskip', 'wbuy', 'wlater'].includes(q.act)) return wishAct(s, q, now);
    if (!q || !['cat', 'same', 'diff', 'refund'].includes(q.act)) return null;
    const e = s.entries[q.id];
    if (!e || e.deleted) return { ops: [], msg: '이미 지운 기록이에요' };
    const put = (x, ch) => ({ type: 'put', rec: { ...x, ...ch, updatedAt: Math.max(now, x.updatedAt + 1) } });
    const title = e.merchant || e.memo || '결제';
    if (q.act === 'cat') {
      if (!CATS.includes(q.cat) || e.kind !== 'pay') return { ops: [], msg: '분류하지 못했어요' };
      if (q.cat === '기타' && e.status !== 'ok') return { ops: [], msg: '', etc: e.id };
      const rec = put(e, { cat: q.cat, status: 'ok' });
      return { ops: [rec].concat(learn(s, rec.rec, q.cat, now)), msg: title + ' ' + won(e.amount) + ' · ' + q.cat + '에 기록했어요' };
    }
    if (q.act === 'same') {
      if (e.status === 'ok') return { ops: [], msg: '이미 확인한 기록이에요' };
      return { ops: [{ type: 'put', rec: { id: e.id, at: e.at, deleted: true, amount: 0, updatedAt: Math.max(now, e.updatedAt + 1) } }], msg: '지출에 넣지 않았어요' };
    }
    if (q.act === 'diff') return e.status !== 'dup' ? { ops: [], msg: '이미 확인한 기록이에요' } : { ops: [put(e, { status: e.cat ? 'ok' : 'pending' })], msg: e.cat ? e.cat + '에 기록했어요' : '분류를 골라 주세요' };
    if (e.kind !== 'cancel' || e.status !== 'pending') return { ops: [], msg: '이미 확인한 기록이에요' };
    const o = original(s, e);
    const ops = [put(e, { amount: -Math.abs(e.amount), cat: (o && o.cat) || '기타', merchant: e.merchant || (o ? o.merchant : ''), memo: '취소', status: 'ok' })];
    if (o) ops.push(put(o, { refunded: true }));
    return { ops, msg: won(Math.abs(e.amount)) + '을 지출에서 뺐어요' };
  }

  // ── 내보내기·가져오기 ──
  const two = (n) => ('0' + n).slice(-2);
  const ymd = (t) => { const d = new Date(t); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); };
  const hm = (t) => { const d = new Date(t); return two(d.getHours()) + ':' + two(d.getMinutes()); };
  const HEAD = ['날짜', '시간', '구분', '금액', '분류', '내용', '메모', '결제수단', 'ID'];
  const live = (s) => Object.values(s.entries).filter((e) => !e.deleted && e.status === 'ok').sort((a, b) => a.at - b.at);
  function toCSV(s) {
    const cell = (v) => {
      let x = String(v == null ? '' : v);
      if (/^[=+@-]/.test(x) && !/^-?\d+$/.test(x)) x = "'" + x; // 엑셀에서 수식으로 실행되지 않게
      return /[",\n\r]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x;
    };
    const rows = live(s).map((e) => [ymd(e.at), hm(e.at), e.kind === 'income' ? '수입' : e.amount < 0 ? '취소' : '지출', e.amount, e.cat, e.merchant, e.memo, source(e), e.id]);
    return '\ufeff' + [HEAD].concat(rows).map((r) => r.map(cell).join(',')).join('\r\n');
  }
  function toJSON(s, now) {
    const entries = {};
    for (const id in s.entries) if (!s.entries[id].deleted) { const { raw, ...e } = s.entries[id]; entries[id] = e; }
    const fixed = {};
    for (const id in s.fixed) if (!s.fixed[id].deleted) fixed[id] = s.fixed[id];
    return JSON.stringify({ app: 'sobi', v: 2, exportedAt: new Date(now).toISOString(), settings: s.settings, entries, fixed, wishes: Object.fromEntries(Object.entries(s.wishes || {}).filter(([, w]) => !w.deleted)), rules: s.rules }, null, 1);
  }
  function csvRows(t) {
    const out = []; let row = [], c = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(c); c = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(c); out.push(row); row = []; c = ''; }
      else c += ch;
    }
    if (c || row.length) { row.push(c); out.push(row); }
    return out.filter((r) => r.some((x) => x.trim()));
  }
  const str = (x, n) => scrub(x).trim().slice(0, n);
  function cleanEntry(e, now) {
    const at = Number(e.at), amount = Math.round(Number(e.amount));
    if (!isFinite(at) || at < 9e11 || at > now + 400 * 864e5 || !isFinite(amount) || Math.abs(amount) > 1e10) return null;
    const kind = ['pay', 'cancel', 'income'].includes(e.kind) ? e.kind : 'pay';
    const cat = kind === 'income' ? INCOME : CATS.includes(fixCat(e.cat)) ? fixCat(e.cat) : null;
    const r = {
      id: /^[a-z0-9]{6,24}$/.test(e.id) ? e.id : newId(at), at, updatedAt: Math.min(now, Number(e.updatedAt) || now), kind, amount,
      merchant: str(e.merchant, 40), memo: str(e.memo, 40), card: str(e.card, 30), method: METHODS.includes(e.method) ? e.method : '',
      cat, status: ['pending', 'dup'].includes(e.status) ? e.status : cat ? 'ok' : 'pending', auto: !!e.auto,
    };
    if (e.refunded) r.refunded = true;
    if (/^[a-z0-9]{6,24}$/.test(e.fixedId)) r.fixedId = e.fixedId;
    return r;
  }
  // 파일 글자를 받아 { ops, added, same, bad } 를 돌려줍니다. 실제 저장은 사용자가 확인한 뒤에.
  function importText(s, text, now) {
    const res = { ops: [], added: 0, same: 0, bad: 0, settings: false };
    const t = String(text).replace(/^\ufeff/, '').trim();
    const key = (e) => [ymd(e.at), e.kind === 'income' ? 1 : 0, e.amount, norm(e.merchant), norm(e.memo)].join('|');
    const have = {}; for (const e of Object.values(s.entries)) if (!e.deleted) have[key(e)] = 1;
    const take = (raw) => {
      const e = raw && typeof raw === 'object' ? cleanEntry(raw, now) : null;
      if (!e) { res.bad++; return; }
      const old = s.entries[e.id];
      if ((old && !old.deleted) || (!old && have[key(e)])) { res.same++; return; }
      if (old) e.updatedAt = now; // 지웠던 기록을 백업에서 되살리기
      res.ops.push({ type: 'put', rec: e }); res.added++;
    };
    if (t[0] === '{') {
      const j = JSON.parse(t);
      if (j.app !== 'sobi' || !j.entries || typeof j.entries !== 'object') throw new Error('소비 앱에서 내보낸 JSON이 아니에요');
      Object.values(j.entries).forEach(take);
      for (const f of Object.values(j.fixed || {})) {
        const old = s.fixed[f && f.id];
        if (f && /^[a-z0-9]{6,24}$/.test(f.id) && !(old && !old.deleted) && f.amount > 0 && f.day >= 1 && f.day <= 31 && CATS.includes(fixCat(f.cat)))
          res.ops.push({ type: 'fixed', rec: { id: f.id, name: str(f.name, 30), amount: Math.round(f.amount), day: Math.round(f.day), cat: fixCat(f.cat), updatedAt: now } });
      }
      for (const w of Object.values(j.wishes || {})) {
        const old = w && (s.wishes || {})[w.id], t = (x) => Number.isFinite(x) && x > 9e11;
        if (w && /^[a-z0-9]{6,24}$/.test(w.id) && !(old && !old.deleted) && w.amount > 0 && w.amount <= 1e10 && t(w.at) && t(w.due) && ['wait', 'skip', 'buy'].includes(w.status) && (w.status === 'wait' || t(w.doneAt)))
          res.ops.push({ type: 'wish', rec: { id: w.id, name: str(w.name, 40) || '이름 없음', amount: Math.round(w.amount), at: w.at, due: w.due, status: w.status, updatedAt: now, ...(w.status === 'wait' ? {} : { doneAt: w.doneAt }) } });
      }
      for (const k in j.rules || {}) if (!s.rules[k] && j.rules[k] && CATS.includes(fixCat(j.rules[k].cat)) && scrub(k) === k) res.ops.push({ type: 'rule', key: k.slice(0, 60), rec: { cat: fixCat(j.rules[k].cat), updatedAt: now } });
      const g = j.settings;
      if (g && g.budget > 0 && !s.settings.updatedAt && g.updatedAt) {
        const cb = {}; for (const c of CATS) if ((g.catBudgets || {})[c] > 0) cb[c] = Math.round(g.catBudgets[c]);
        res.ops.push({ type: 'settings', value: { budget: Math.round(g.budget), startDay: g.startDay >= 1 && g.startDay <= 28 ? Math.round(g.startDay) : 1, catBudgets: cb, updatedAt: now } }); res.settings = true;
      }
      return res;
    }
    const rows = csvRows(t), head = (rows.shift() || []).map((x) => x.trim());
    const col = (...names) => head.findIndex((h) => names.includes(h));
    const c = { d: col('날짜', '일자', '거래일', 'date'), t: col('시간', 'time'), k: col('구분', '유형', 'type'), a: col('금액', 'amount'), g: col('분류', '카테고리', 'category'), n: col('내용', '가맹점', '사용처', 'merchant'), m: col('메모', 'memo'), w: col('결제수단', 'method'), i: col('ID') };
    if (c.d < 0 || c.a < 0) throw new Error('첫 줄에 "날짜"와 "금액" 칸이 있어야 해요');
    for (const r of rows) {
      const v = (i) => (i < 0 ? '' : (r[i] || '').trim().replace(/^'(?=[=+@-])/, ''));
      const m = v(c.d).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/), h = v(c.t).match(/(\d{1,2}):(\d{2})/);
      const a = Number(v(c.a).replace(/[,원\s]/g, ''));
      if (!m || !v(c.a) || !isFinite(a) || a === 0) { res.bad++; continue; }
      const inc = /수입|입금|income/i.test(v(c.k)), merchant = v(c.n), memo = v(c.m);
      const g = fixCat(v(c.g));
      take({ id: v(c.i), at: +new Date(+m[1], m[2] - 1, +m[3], h ? +h[1] : 12, h ? +h[2] : 0), amount: a, kind: inc ? 'income' : 'pay', merchant, memo, method: v(c.w), cat: CATS.includes(g) ? g : guess(merchant || memo, s.rules) || '기타' });
    }
    return res;
  }

  return { CATS, INCOME, METHODS, DEFAULTS, blank, merge, apply, newId, won, norm, scrub, period, counts, summary, alerts, fixedState, report, detail, scenarios, label, isPay, guess, say, fromQuery, mask, parse, ingest, original, source, PICKS, learn, buttons, act, newWish, wishes, wishButtons, ymd, hm, toCSV, toJSON, importText };
};
