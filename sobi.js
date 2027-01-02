// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: green; icon-glyph: wallet;
//
// 소비 — 이번 주 쓸 수 있는 돈
// · 그냥 실행하면 앱 화면이 열립니다.
// · 단축어에서 알림 글을 넘겨 실행하면 화면 없이 자동 기록합니다.
// · 지출 기록은 내 iCloud Drive/Scriptable/sobi-data 에만 저장됩니다.
// · 이 파일은 자동 업데이트됩니다. 원본은 저장소의 src 폴더에 있습니다.

const APP = '소비';
const VERSION = '1.8.0';
const UPDATE_URL = 'https://raw.githubusercontent.com/leesw491423-ui/sobi/main/sobi.js';
const UPDATE_API = 'https://api.github.com/repos/leesw491423-ui/sobi/contents/sobi.js?ref=main';

// ───────── 계산·해석 (앱 화면과 자동 입력이 같이 쓰는 부분) ─────────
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

// ───────── 앱 화면 ─────────
const PAGE = String.raw`<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>
:root{color-scheme:light dark;--bg:#f3f5ee;--card:#fff;--ink:#1b2016;--dim:#5f6755;--line:#dfe3d6;--track:#e3e7da;--go:#48741a;--goink:#fff;--soft:#e4edd5;--over:#b93f1d;--oversoft:#fbe5dd;--warn:#8a5a00;--warnsoft:#f8ebcd;--past:#a9b09c}
@media(prefers-color-scheme:dark){:root{--bg:#000;--card:#151812;--ink:#f0f3e9;--dim:#9ba390;--line:#2b3025;--track:#2b3025;--go:#b4dc5c;--goink:#161c08;--soft:#29331a;--over:#ff8f6b;--oversoft:#3a2018;--warn:#f0c265;--warnsoft:#352a12;--past:#6b7361}}
*{box-sizing:border-box;margin:0;-webkit-tap-highlight-color:transparent}
body{background:var(--bg);color:var(--ink);font:16px/1.45 -apple-system,"Apple SD Gothic Neo","Noto Sans CJK KR",sans-serif;padding:max(112px,calc(env(safe-area-inset-top) + 12px)) 20px calc(110px + env(safe-area-inset-bottom));word-break:keep-all;-webkit-user-select:none;user-select:none}
.wrap{max-width:560px;margin:0 auto}
button,input{font:inherit;color:inherit;border:0;background:none}
button{cursor:pointer;min-height:44px}
button:active{opacity:.6}
button:focus-visible,input:focus-visible{outline:2px solid var(--go);outline-offset:2px}
.n{font-variant-numeric:tabular-nums}
.top{display:flex;justify-content:space-between;align-items:center;min-height:44px}
.top h1{font-size:24px}
.top span{color:var(--dim)}
.top button{color:var(--dim);padding:0 0 0 20px}
.label{font-weight:600}
.big{font-size:60px;line-height:1.1;font-weight:800;letter-spacing:-.045em;color:var(--go)}
.big small{font-size:28px;letter-spacing:0;margin-left:3px}
.over .big{color:var(--over)}
.hint{color:var(--dim);margin-top:6px}
.sm{font-size:14px}
.bar{position:relative;height:14px;border-radius:7px;background:var(--track);margin-top:22px}
.bar i{position:absolute;inset:0 auto 0 0;border-radius:7px;background:var(--go)}
.bar.w i{background:var(--warn)}.bar.o i{background:var(--over)}
.bar b{position:absolute;top:-5px;bottom:-5px;width:3px;margin-left:-1px;border-radius:2px;background:var(--ink)}
.row{display:flex;justify-content:space-between;gap:12px;align-items:baseline}
.bar+.row{margin-top:12px}
.row span{color:var(--dim)}
.alert{display:flex;justify-content:space-between;gap:12px;border-radius:14px;padding:12px 16px;margin-top:8px;background:var(--warnsoft);color:var(--warn);font-weight:600}
.alert.o{background:var(--oversoft);color:var(--over)}
.alert span{font-weight:400;white-space:nowrap}
.alerts{margin-top:18px}
h2{font-size:18px;margin:30px 0 10px}
.card{background:var(--card);border-radius:18px;padding:16px;margin-bottom:10px}
.card .row strong{font-size:18px}
.card .row strong+strong{white-space:nowrap}
.card p{color:var(--dim);font-size:14px;margin-top:2px;overflow-wrap:anywhere}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.chips button{background:var(--soft);border-radius:12px;padding:0 14px;font-weight:600}
.chips .quiet{background:none;color:var(--dim);font-weight:400;padding:0 8px}
.chips button.sel{background:var(--go);color:var(--goink)}
.day{display:flex;justify-content:space-between;color:var(--dim);font-size:14px;margin:18px 0 2px}
.item{display:flex;width:100%;justify-content:space-between;align-items:center;gap:14px;text-align:left;padding:11px 0;border-bottom:1px solid var(--line)}
.swipe{position:relative;overflow:hidden}
.swipe .item{position:relative;background:var(--bg);touch-action:pan-y;transition:transform .18s}
.swipe .item.drag{transition:none}
.swipe .rm{position:absolute;right:0;top:0;bottom:1px;width:84px;background:var(--over);color:#1a0803;font-weight:700;visibility:hidden}
.swipe.on .rm{visibility:visible}
.item span{min-width:0}
.item em{display:block;font-style:normal;color:var(--dim);font-size:14px}
.pay{display:inline-block;border-radius:6px;padding:1px 7px;margin-right:7px;font-size:12px;font-weight:700}
.pay.ts{background:#0a5cff;color:#fff}.pay.kb{background:#ffcc00;color:#2b2200}
.item div{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.item strong{white-space:nowrap}
.item .in{color:var(--go)}
.link{color:var(--dim);width:100%;margin-top:6px}
.empty{color:var(--dim);padding:8px 0}
.nav{position:fixed;left:0;right:0;bottom:0;background:var(--card);border-top:1px solid var(--line);display:grid;grid-template-columns:1fr 1fr 84px 1fr 1fr;align-items:center;padding:8px 8px calc(8px + env(safe-area-inset-bottom))}
.nav button{color:var(--dim);font-size:15px;height:52px}
.nav button[aria-current]{color:var(--ink);font-weight:700}
.nav .plus{background:var(--go);color:var(--goink);border-radius:18px;font-size:30px;line-height:1;font-weight:500;height:56px}
.month{display:flex;align-items:center;justify-content:space-between}
.month button{width:48px;font-size:24px;color:var(--dim)}
.month button:disabled{opacity:.25}
.month strong{font-size:18px}
.total{font-size:38px;font-weight:800;letter-spacing:-.035em;line-height:1.2}
.cmp{display:grid;grid-template-columns:auto 1fr auto;gap:8px 12px;align-items:center;margin-top:14px;font-size:14px}
.cmp span{color:var(--dim)}
.cmp div{height:12px}
.cmp i{display:block;height:100%;border-radius:0 4px 4px 0;background:var(--past);min-width:2px}
.cmp i.c{background:var(--go)}
.cat{display:block;width:100%;text-align:left;padding:9px 0}
.cat .t{height:10px;margin-top:6px}
.cat .t i{display:block;height:100%;background:var(--go);border-radius:0 4px 4px 0;min-width:2px}
.cat em{font-style:normal;color:var(--dim);font-size:14px;font-weight:400}
.veil{position:fixed;top:0;left:0;right:0;height:100%;background:#0009;display:none;align-items:flex-end;justify-content:center;z-index:2}
.veil.on{display:flex}
.sheet{width:100%;max-width:600px;max-height:calc(100% - 20px);overflow:auto;background:var(--card);border-radius:24px 24px 0 0;padding:10px 20px calc(16px + env(safe-area-inset-bottom))}
.sheet .top strong{font-size:18px}
.sheet input{width:100%;height:48px;border-radius:12px;background:var(--bg);padding:0 14px;-webkit-user-select:text;user-select:text;-webkit-appearance:none;appearance:none}
.sheet input::placeholder{color:var(--dim)}
.sheet .chips{margin-top:10px}
.seg{display:flex;gap:4px}
.sheet .top{margin-bottom:8px}
.seg button{padding:0 14px;border-radius:12px;color:var(--dim)}
.seg .sel{background:var(--soft);color:var(--ink);font-weight:700}
.amt{font-size:42px;font-weight:800;letter-spacing:-.04em;text-align:center;line-height:1.3}
.amt.zero{color:var(--dim)}
.seen{color:var(--dim);font-size:14px;min-height:20px;margin-top:6px}
.pad{display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin-top:2px}
.pad button{height:42px;min-height:42px;font-size:23px;font-weight:600;border-radius:12px}
.plusrow{display:flex;gap:8px;margin-top:4px}.plusrow button{flex:1;background:var(--soft);border-radius:12px;font-weight:600}
.opts{display:flex;gap:6px;margin-top:6px}
.opts button{flex:1;border-radius:12px;color:var(--dim);font-size:15px;white-space:nowrap}
.opts button.sel{background:var(--soft);color:var(--ink);font-weight:600}
.opts input{flex:none;width:136px;height:44px;font-size:16px;padding:0 6px}
.sheet.typing .pad,.sheet.typing .plusrow,.sheet.typing .opts{display:none}
.two{display:flex;gap:10px;margin-top:14px}
.two button,.full{flex:1;height:52px;border-radius:14px;font-weight:700;background:var(--go);color:var(--goink)}
.two .del{background:var(--oversoft);color:var(--over)}
.full{width:100%;margin-top:12px}
.full.wait{background:var(--soft);color:var(--dim)}
label{display:block;margin-top:14px;color:var(--dim);font-size:14px}
label input{margin-top:4px;color:var(--ink);font-size:16px}
.file{display:flex;align-items:center;margin:0;min-height:44px;cursor:pointer}
.file input{position:absolute;width:1px;height:1px;opacity:0}
.log{font-size:14px;border-bottom:1px solid var(--line);padding:10px 0;overflow-wrap:anywhere}
.log b{display:block}.log span{color:var(--dim)}
.toast{position:fixed;left:20px;right:20px;top:max(112px,calc(env(safe-area-inset-top) + 12px));text-align:center;z-index:3;pointer-events:none;opacity:0;transition:opacity .2s}
.toast.on{opacity:1}.toast button{margin-left:12px;min-height:32px;font-weight:700;text-decoration:underline;pointer-events:auto;display:none}.toast.undo button{display:inline-block}
.toast>span{display:inline-block;background:var(--ink);color:var(--bg);padding:10px 16px;border-radius:12px}
@media(prefers-color-scheme:light){.swipe .rm{color:#fff}}
@media(prefers-reduced-motion:reduce){.toast,.swipe .item{transition:none}}
</style></head><body><main class="wrap" id="main"></main>
<nav class="nav" id="nav"><button data-tab="home">홈</button><button data-tab="list">내역</button><button class="plus" data-tab="add" aria-label="빠른 추가">+</button><button data-tab="report">리포트</button><button data-tab="set">설정</button></nav>
<div class="veil" id="veil"><div class="sheet" id="sheet" role="dialog" aria-modal="true"></div></div>
<div class="toast" id="toast" role="status"><span><span id="tmsg"></span><button id="undo">되돌리기</button></span></div>
<script>
window.onerror=function(m,u,l){window.__err=m+' ('+l+')'};
</script>
<script>
var Core=(/*CORE*/)();
var S=/*STATE*/;
// ── 앱(Scriptable)과 연결 ──
// 바뀐 내용은 작업(op)으로 모으고, sobi:// 주소로 신호를 보내면 앱이 가져가 저장합니다
var queue=[];
function signal(){if(window.SOBI_TEST)window.SOBI_TEST();else location.href='sobi://sync?'+Date.now()}
window.__take=function(){return JSON.stringify(queue.splice(0))};
window.__state=function(s){queue.forEach(function(o){Core.apply(s,o)});S=s;render();return 1};
window.__add=function(){entry(null);return 1};
window.__etc=function(id){var e=S.entries[id];if(e&&!e.deleted){ed=draft(e,'기타');other(e.memo)}return 1};
window.__fail=function(m){toast(m);return 1};
function send(ops){ops.forEach(function(o){Core.apply(S,o);queue.push(o)});render();signal()}
function ask(type,more){queue.push(Object.assign({type:type},more||{}));signal()}
document.addEventListener('visibilitychange',function(){if(!document.hidden)signal()});

// ── 화면 상태: 저장하지 않는 것만 ──
var ui={tab:'home',off:0,cat:null},ed=null,T;
var $=function(id){return document.getElementById(id)},won=Core.won;
function esc(t){return String(t==null?'':t).replace(/[&<>"']/g,function(c){return '&#'+c.charCodeAt(0)+';'})}
var undo=null;
function toast(m,back){undo=back||null;$('tmsg').textContent=m;$('toast').className='toast on'+(back?' undo':'');clearTimeout(T);T=setTimeout(function(){$('toast').className='toast';undo=null},back?5000:2400)}
$('undo').addEventListener('click',function(){var f=undo;$('toast').className='toast';undo=null;if(f)f()});
function md(t){var d=new Date(t);return (d.getMonth()+1)+'월 '+d.getDate()+'일'}
var hm=Core.hm;
function monthName(p){var a=new Date(p.start);return S.settings.startDay===1?a.getFullYear()+'년 '+(a.getMonth()+1)+'월':md(p.start)+' ~ '+md(p.end-1)}
function name(e){
  if(e.kind==='income')return e.memo||'수입';
  if(e.memo&&e.kind!=='cancel'&&e.amount>=0&&e.merchant&&Core.isPay(e.merchant))return e.memo;
  return e.merchant||e.memo||(e.kind==='cancel'?'결제 취소':e.cat)||'알 수 없는 가게';
}
function catBtns(sel){return Core.CATS.map(function(c){return '<button data-cat="'+c+'"'+(c===sel?' class="sel"':'')+'>'+c+'</button>'}).join('')}

// ── 조각 ──
function askCard(e){
  var h='<div class="card" data-id="'+e.id+'"><div class="row"><strong>'+esc(name(e))+'</strong><strong class="n">'+(e.amount?won(e.amount):'금액 입력 필요')+'</strong></div>',when=md(e.at)+' '+hm(e.at);
  if(e.kind==='cancel'){
    var o=Core.original(S,e);
    return h+'<p>'+when+' · 결제 취소 알림. '+(o?esc(name(o))+' '+md(o.at)+' 결제를 취소한 건가요?':'맞는 결제를 못 찾았어요.')+'</p><div class="chips">'+
      (o?'<button data-act="refund">맞아요, 빼기</button>':(e.amount?'<button data-act="refund">그래도 빼기</button>':''))+'<button class="quiet" data-act="del">무시</button></div></div>';
  }
  if(e.status==='dup')return h+'<p>'+when+' · 5분 안에 같은 금액이 또 들어왔어요. 아직 지출에 안 넣었어요.</p><div class="chips"><button data-act="del">같은 결제예요</button><button data-act="notdup">다른 결제예요</button></div></div>';
  return h+'<p>'+when+(e.card?' · '+esc(e.card):'')+(e.raw?'<br>'+esc(e.raw):'')+'</p><div class="chips">'+catBtns()+'<button class="quiet" data-act="edit">메모·수정</button><button class="quiet" data-act="del">무시</button></div></div>';
}
function fixCard(x){
  return '<div class="card" data-fix="'+x.f.id+'"><div class="row"><strong>'+esc(x.f.name)+'</strong><strong class="n">'+won(x.f.amount)+'</strong></div><p>'+md(x.due)+' 고정비예요. 결제됐나요?</p><div class="chips"><button data-act="paid">기록하기</button><button class="quiet" data-act="skip">이번 달은 건너뛰기</button></div></div>';
}
function itemRow(e){
  var src=Core.source(e),tag=src==='토스'||src==='국민'?'<b class="pay '+(src==='토스'?'ts':'kb')+'">'+src+'</b>':'';
  var sub=[e.cat||'',hm(e.at)];if(src&&!tag)sub.push(src);if(e.auto)sub.push('자동');
  if(e.memo&&e.merchant)sub.push(name(e)===e.memo?e.merchant:e.memo);
  return '<div class="swipe"><button class="rm" data-rm="'+e.id+'" tabindex="-1" aria-hidden="true">삭제</button><button class="item" data-id="'+e.id+'"><span><div>'+esc(name(e))+'</div><em>'+tag+esc(sub.join(' · '))+'</em></span><strong class="n'+(e.kind==='income'?' in">+':'">')+won(e.amount)+'</strong></button></div>';
}
function rows(list,sums){
  var h='',last='';
  list.forEach(function(e,i){
    var k=Core.ymd(e.at);
    if(k!==last){var t=sums?list.reduce(function(n,x){return n+(Core.ymd(x.at)===k&&Core.counts(x)?x.amount:0)},0):0;h+='<p class="day n"><span>'+md(e.at)+'</span>'+(sums?'<span>'+won(t)+'</span>':'')+'</p>';last=k}
    h+=itemRow(e);
  });
  return h;
}
function sorted(){return Object.values(S.entries).filter(function(e){return !e.deleted}).sort(function(a,b){return b.at-a.at})}
function monthBar(p){return '<div class="month"><button data-go="-1" aria-label="이전 달">‹</button><strong>'+monthName(p)+'</strong><button data-go="1" aria-label="다음 달"'+(ui.off>=0?' disabled':'')+'>›</button></div>'}

// ── 화면 ──
var V={};
function dow(t){return '일월화수목금토'.charAt(new Date(t).getDay())}
V.home=function(now){
  var s=Core.summary(S,now),p=s.p,w=s.week,over=w.remain<0,h='<div class="top"><span>'+md(now)+' '+dow(now)+'요일</span></div>';
  h+='<div class="'+(over?'over':'')+'"><p class="label">'+(over?'이번 주 더 쓴 돈':'이번 주 쓸 수 있는 돈')+'</p><p class="big n">'+won(Math.abs(w.remain)).slice(0,-1)+'<small>원</small></p>';
  var t=w.perDay-w.today;
  h+='<p class="hint n">'+(s.remain<0?'이번 달 예산을 '+won(-s.remain)+' 넘었어요.':over?(w.next==null?'이번 달 마지막 주예요.':'다음 주는 '+(w.nextLen<7?w.nextLen+'일 동안 ':'')+won(w.next)+' 쓸 수 있어요.'):
    w.left===1?(w.today>0?'오늘 '+won(w.today)+' 썼어요. 이번 주 마지막 날이에요.':'이번 주 마지막 날이에요.'):t>=0?'오늘 '+won(t)+'까지 쓰면 이번 주가 딱 맞아요.':'오늘 몫보다 '+won(-t)+' 더 썼어요. 남은 날에 나눠 줄이면 돼요.')+'</p></div>';
  var used=w.budget>0?Math.min(100,Math.max(0,w.used/w.budget*100)):100,pace=(w.len-w.left+1)/w.len*100;
  h+='<div class="bar'+(used>=100?' o':used>=80?' w':'')+'" role="img" aria-label="이번 주 예산의 '+Math.round(used)+'% 사용"><i style="width:'+used+'%"></i><b style="left:'+Math.min(99.5,pace)+'%"></b></div>'+
     '<div class="row n"><strong>'+won(w.used)+' 씀</strong><span>'+(w.len<7?w.len+'일치 ':'')+'예산 '+won(w.budget)+'</span></div>'+
     '<div class="row n" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)"><span>이번 달</span><strong>'+(s.remain<0?won(-s.remain)+' 초과':won(s.remain)+' 남음')+'</strong><span>'+p.left+'일 남음</span></div>';
  if(s.reserved)h+='<p class="hint sm n">아직 안 나간 고정비 '+won(s.reserved)+'은 주 예산에서 미리 뺐어요.</p>';
  var al=s.alerts.filter(function(a){return a.name!=='이번 주'});
  if(al.length)h+='<div class="alerts">'+al.map(function(a){return '<div class="alert n'+(a.over?' o':'')+'">'+esc(a.name)+' 예산 '+a.pct+'% 사용<span>'+(a.used>a.limit?won(a.used-a.limit)+' 초과':won(a.limit-a.used)+' 남음')+'</span></div>'}).join('')+'</div>';
  var all=sorted(),pend=all.filter(function(e){return e.status!=='ok'}),due=s.fixed.filter(function(x){return !x.paid&&!x.skipped&&x.due<=p.today});
  if(pend.length+due.length)h+='<h2>확인 필요 '+(pend.length+due.length)+'건</h2>'+pend.map(askCard).join('')+due.map(fixCard).join('');
  var ok=all.filter(function(e){return e.status==='ok'}).slice(0,6);
  var wl=Core.wishes(S,now);
  if(wl.due.length+wl.wait.length+wl.n){
    h+='<h2>살까 말까</h2>';
    if(wl.n)h+='<p class="hint n" style="margin:-4px 0 10px">안 사고 아낀 돈 <b style="color:var(--go)">'+won(wl.saved)+'</b>'+(wl.month!==wl.saved?' · 이번 달 '+won(wl.month):'')+'</p>';
    h+=wl.due.map(function(x){var r=w.remain-x.amount;return '<div class="card" data-wish="'+x.id+'"><div class="row"><strong>'+esc(x.name)+'</strong><strong class="n">'+won(x.amount)+'</strong></div><p class="n">하루가 지났어요. 아직도 사고 싶어요?<br>사면 이번 주 예산'+(r>=0?'이 '+won(r)+' 남아요.':'을 '+won(-r)+' 넘어요.')+'</p><div class="chips">'+Core.wishButtons(x).map(function(b){return '<button data-wact="'+b[1].act+'"'+(b[1].act==='wlater'?' class="quiet"':'')+'>'+b[0]+'</button>'}).join('')+'</div></div>'}).join('');
    h+=wl.wait.map(function(x){var m=Math.max(1,Math.ceil((x.due-now)/6e4));return '<button class="item" data-wid="'+x.id+'"><span><div>'+esc(x.name)+'</div><em>'+(m>=60?Math.floor(m/60)+'시간':m+'분')+' 뒤에 물어볼게요</em></span><strong class="n">'+won(x.amount)+'</strong></button>'}).join('');
  }
  h+='<h2>최근 내역</h2>'+(ok.length?rows(ok)+'<button class="link" data-tab="list">전체 내역 보기</button>':'<p class="empty">아직 기록이 없어요. + 를 누르고 "점심 9500원 토스"처럼 적어 보세요.</p>');
  return h;
};
V.list=function(now){
  var p=Core.period(now,S.settings.startDay,ui.off),all=sorted().filter(function(e){return e.status==='ok'&&e.at>=p.start&&(ui.off===0||e.at<p.end)});
  var cats=Core.CATS.concat(Core.INCOME).filter(function(c){return c===ui.cat||all.some(function(e){return e.cat===c})});
  var list=ui.cat?all.filter(function(e){return e.cat===ui.cat}):all;
  return '<div class="top"><h1>내역</h1></div>'+monthBar(p)+
    (cats.length?'<div class="chips"><button data-f=""'+(ui.cat?'':' class="sel"')+'>전체</button>'+cats.map(function(c){return '<button data-f="'+c+'"'+(c===ui.cat?' class="sel"':'')+'>'+c+'</button>'}).join('')+'</div>':'')+
    (list.length?rows(list,true):'<p class="empty">이 기간에는 기록이 없어요.</p>');
};
V.report=function(now){
  var r=Core.report(S,now,ui.off),h='<div class="top"><h1>리포트</h1></div>'+monthBar(r.p);
  var diff=r.now.total-r.same.total,max=Math.max(r.now.total,r.same.total,1),w=function(v){return Math.max(0,v/max*100)},span=r.cur&&r.elapsed<r.q.total?'지난달 '+r.elapsed+'일까지':r.cur?'지난달':'그 전달',mine=r.cur?'이번 달':'이 달';
  h+='<div class="card" style="margin-top:8px"><p>지출</p><div class="total n">'+won(r.now.total)+'</div>';
  if(r.hasLast)h+='<p class="n">'+(diff===0?span+'와 같아요.':span+'보다 '+won(Math.abs(diff))+(diff>0?' 더 썼어요.':' 덜 썼어요.'))+'</p><div class="cmp n"><span>'+mine+'</span><div><i class="c" style="width:'+w(r.now.total)+'%"></i></div><b>'+won(r.now.total)+'</b><span>'+span+'</span><div><i style="width:'+w(r.same.total)+'%"></i></div><b>'+won(r.same.total)+'</b></div>'+(r.cur&&r.last.total!==r.same.total?'<p class="n" style="margin-top:10px">지난달 전체는 '+won(r.last.total)+'이었어요.</p>':'');
  else h+='<p>'+(r.cur?'지난달':'그 전달')+' 기록이 없어서 비교할 수 없어요.</p>';
  if(r.now.income)h+='<p class="n" style="margin-top:10px">수입 '+won(r.now.income)+' · 수입에서 지출을 빼면 '+won(r.now.income-r.now.total)+'</p>';
  h+='</div>';
  var cats=r.cats.filter(function(c){return c.amount>0||c.prev>0}),top=cats.length?Math.max(cats[0].amount,1):1;
  h+='<h2>카테고리 비중</h2>';
  h+=cats.length?'<div class="card n">'+cats.map(function(c){var d=c.amount-c.prev;
    return '<button class="cat" data-detail="'+esc(c.cat)+'"><div class="row"><span style="color:inherit">'+esc(c.cat)+' <em>'+Math.round(c.share)+'%</em></span><strong style="font-size:16px">'+won(c.amount)+'</strong></div><div class="t"><i style="width:'+Math.max(0,c.amount/top*100)+'%"></i></div>'+(r.hasLast?'<em>'+(d===0?span+'와 같음':span+'보다 '+won(Math.abs(d))+(d>0?' 많음':' 적음'))+'</em>':'')+'</button>'}).join('')+'</div>':'<p class="empty">이 기간에는 지출이 없어요.</p>';
  var etc=Core.detail(S,r.p,'기타');
  if(etc.length)h+='<h2>기타 상세</h2><div class="card n">'+etc.slice(0,5).map(groupRow).join('')+(etc.length>5?'<button class="link" data-detail="기타">'+(etc.length-5)+'개 더 보기</button>':'')+'</div>';
  var fx=r.fixed.filter(function(x){return !x.skipped}),sum=function(a){return a.reduce(function(n,x){return n+x.f.amount},0)},subs=fx.filter(function(x){return x.f.cat==='구독'});
  var wl=Core.wishes(S,now);
  if(r.cur&&wl.n)h+='<h2>안 사고 아낀 돈</h2><div class="card n"><div class="total">'+won(wl.saved)+'</div><p>'+wl.n+'번 참았어요 · 이번 달 '+won(wl.month)+'</p></div>';
  h+='<h2>고정비·구독료</h2><div class="card n">'+(fx.length?'<div class="row"><strong>한 달 '+won(sum(fx))+'</strong><span class="sm">1년 '+won(sum(fx)*12)+'</span></div><p>구독 '+subs.length+'개 '+won(sum(subs))+' · 그 밖의 고정비 '+(fx.length-subs.length)+'개 '+won(sum(fx)-sum(subs))+'</p>'+fx.map(function(x){return '<div class="row" style="margin-top:10px"><span style="color:inherit">'+esc(x.f.name)+' <em class="sm" style="font-style:normal;color:var(--dim)">매달 '+x.f.day+'일'+(x.paid?' · 나감':'')+'</em></span><b>'+won(x.f.amount)+'</b></div>'}).join(''):'<p style="margin:0">등록한 고정비가 없어요.</p>')+'<div class="chips"><button data-x="fixed">'+(fx.length?'고정비 관리':'고정비 등록')+'</button></div></div>';
  if(r.cur){var sc=Core.scenarios(S,now);
    h+='<h2>절약 시나리오</h2>'+(sc.length?sc.map(function(x){return '<div class="card n"><strong>'+esc(x.t)+'</strong><p>'+esc(x.d)+'</p></div>'}).join(''):'<p class="empty">배달·카페·쇼핑을 두 번 이상 기록하거나 구독을 등록하면 계산해 드려요.</p>');}
  return h;
};
function groupRow(g){return '<div class="row" style="margin:8px 0"><span style="color:inherit;min-width:0;overflow-wrap:anywhere">'+esc(g.name)+(g.n>1?' <em class="sm" style="font-style:normal;color:var(--dim)">'+g.n+'번</em>':'')+'</span><b style="white-space:nowrap">'+won(g.amount)+'</b></div>'}
V.set=function(){
  var s=S.settings,cb=s.catBudgets||{},n=Core.CATS.filter(function(c){return cb[c]>0}).length,fx=Object.values(S.fixed).filter(function(f){return !f.deleted});
  var line=function(x,a,b){return '<button class="item" data-x="'+x+'"><span><div>'+a+'</div><em class="n">'+b+'</em></span><strong aria-hidden="true">›</strong></button>'};
  return '<div class="top"><h1>설정</h1></div><h2>예산</h2>'+line('budget','월 총예산','한 달 '+won(s.budget)+' · 매달 '+s.startDay+'일 시작')+line('cats','카테고리별 예산',n?n+'개 정함':'정하지 않음')+line('fixed','고정비·구독',fx.length?fx.length+'개 · 한 달 '+won(fx.reduce(function(a,f){return a+f.amount},0)):'등록하지 않음')+
    '<h2>데이터</h2>'+line('csv','CSV로 내보내기','엑셀에서 열어 볼 때')+line('json','JSON으로 내보내기','전체 백업과 복원용')+
    '<label class="item file"><span><div style="color:var(--ink);font-size:16px">가져오기</div><em>CSV 또는 JSON 파일</em></span><strong style="color:var(--ink);font-size:16px" aria-hidden="true">›</strong><input type="file" id="file" accept=".csv,.json,text/csv,application/json"></label>'+
    '<h2>앱</h2>'+line('log','받은 알림 기록','자동 입력이 안 될 때 확인')+line('update','지금 업데이트 확인','버전 /*VERSION*/')+
    '<p class="hint sm" style="margin-top:16px">기록은 내 iCloud Drive에만 저장돼요. 카드번호·계좌번호처럼 보이는 숫자는 자동으로 지우고 저장해요.</p>';
};
function render(){
  $('main').innerHTML=V[ui.tab](Date.now());
  [].forEach.call($('nav').children,function(b){if(b.dataset.tab===ui.tab)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
}
function go(tab){if(tab!==ui.tab){ui.tab=tab;ui.off=0;ui.cat=null}render();window.scrollTo(0,0)}

// ── 동작 ──
function touch(e,ch){return Object.assign({},e,ch,{updatedAt:Date.now()})}
function del(e){send([{type:'put',rec:{id:e.id,at:e.at,deleted:true,amount:0,updatedAt:Date.now()}}]);toast('지웠어요',function(){send([{type:'put',rec:touch(e,{updatedAt:0})}])})}
function learn(e,c){return Core.learn(S,e,c,Date.now())}
function setCat(e,c,ch){var rec=touch(e,Object.assign({cat:c,status:'ok'},ch||{})),r=learn(rec,c);send([{type:'put',rec:rec}].concat(r));return r.length>0}
$('nav').addEventListener('click',function(ev){var b=ev.target.closest('button');if(!b)return;if(b.dataset.tab==='add')entry(null);else go(b.dataset.tab)});
// ── 밀어서 삭제: 조금 밀면 삭제 버튼, 끝까지 밀면 바로 삭제 ──
var sw=null,moved=false;
function slide(el,x){el.style.transform=x?'translateX('+x+'px)':'';el.parentNode.classList.toggle('on',!!x)}
function shut(but){[].forEach.call(document.querySelectorAll('.swipe.on .item'),function(i){if(i!==but)slide(i,0)})}
$('main').addEventListener('pointerdown',function(ev){moved=false;sw=null;if(ev.target.closest('.rm'))return;var i=ev.target.closest('.swipe .item');shut(i);sw=i?{i:i,x:ev.clientX,y:ev.clientY,from:i.parentNode.classList.contains('on')?-84:0,lock:false,dx:0}:null});
$('main').addEventListener('pointermove',function(ev){
  if(!sw)return;var dx=ev.clientX-sw.x,dy=ev.clientY-sw.y;
  if(!sw.lock){if(Math.abs(dy)>10&&Math.abs(dy)>Math.abs(dx)){sw=null;return}if(Math.abs(dx)<10)return;sw.lock=moved=true;sw.i.classList.add('drag');try{sw.i.setPointerCapture(ev.pointerId)}catch(e){}}
  sw.dx=Math.min(0,sw.from+dx);slide(sw.i,sw.dx);
});
function drop(ok){
  if(!sw)return;var s=sw;sw=null;s.i.classList.remove('drag');if(!s.lock)return;
  if(ok&&s.dx<-Math.min(240,s.i.offsetWidth*.6))return del(S.entries[s.i.dataset.id]);
  slide(s.i,ok&&s.dx<-42?-84:0);
}
$('main').addEventListener('pointerup',function(){drop(true)});$('main').addEventListener('pointercancel',function(){drop(false)});
$('main').addEventListener('click',function(ev){
  if(moved){moved=false;return}
  var b=ev.target.closest('button');if(!b)return;var d=b.dataset;
  if(d.rm)return del(S.entries[d.rm]);
  if(b.classList.contains('item')&&b.parentNode.classList.contains('on'))return slide(b,0);
  if(d.tab)return go(d.tab);
  if(d.go){ui.off=Math.min(0,ui.off+Number(d.go));return render()}
  if(d.f!=null){ui.cat=d.f||null;return render()}
  if(d.detail)return detail(d.detail);
  if(d.x)return sheetX[d.x]();
  if(d.wid)return wishSheet(S.wishes[d.wid]);
  if(d.wact)return decide(b.closest('[data-wish]').dataset.wish,d.wact);
  if(b.classList.contains('item'))return entry(S.entries[d.id]);
  var box=b.closest('.card');if(!box)return;
  if(box.dataset.fix){
    var x=Core.summary(S,Date.now()).fixed.filter(function(y){return y.f.id===box.dataset.fix})[0];if(!x)return;
    if(d.act==='skip'){send([{type:'fixed',rec:touch(x.f,{skip:Core.period(Date.now(),S.settings.startDay).start})}]);return toast('이번 달은 계산에서 뺐어요')}
    var n=Date.now();send([{type:'put',rec:{id:Core.newId(n),at:x.due+12*36e5>n?n:x.due+12*36e5,updatedAt:n,kind:'pay',amount:x.f.amount,merchant:'',card:'',memo:x.f.name,method:'',cat:x.f.cat,status:'ok',auto:false,fixedId:x.f.id}}]);return toast(x.f.name+' 기록했어요');
  }
  var e=S.entries[box.dataset.id],a=d.act;if(!e)return;
  if(d.cat){
    if(!e.amount)return entry(e,d.cat);
    if(d.cat==='기타'){ed=draft(e,'기타');return other(e.memo)}
    toast(setCat(e,d.cat)&&e.merchant?'다음부터 '+e.merchant+'은(는) '+d.cat+'(으)로 기록해요':d.cat+'에 기록했어요');
  }else if(a==='edit')entry(e);
  else if(a==='del')del(e);
  else if(a==='notdup')send([{type:'put',rec:touch(e,{status:e.cat?'ok':'pending'})}]);
  else if(a==='refund'){var z=Core.act(S,{act:'refund',id:e.id},Date.now());send(z.ops);toast(z.msg)}
});

// ── 입력 창 ──
function open(h){$('sheet').className='sheet';$('sheet').innerHTML=h;$('sheet').scrollTop=0;$('veil').classList.add('on')}
function close(){$('veil').classList.remove('on');ed=null;if(document.activeElement)document.activeElement.blur()}
function head(t,back){return '<div class="top"><strong>'+t+'</strong><button data-x="'+(back||'close')+'">'+(back?'뒤로':'닫기')+'</button></div>'}
// 입력 칸을 누를 때 창 높이가 바뀌어도 닫히지 않게, 바깥에서 누르기 시작한 경우에만 닫기
var out=false;$('veil').addEventListener('pointerdown',function(e){out=e.target===$('veil')});
$('veil').addEventListener('click',function(e){if(out&&e.target===$('veil'))close()});
function draft(e,cat){return {e:e,v:e?Math.abs(e.amount):0,cat:cat||(e&&e.cat)||null,neg:!!e&&e.amount<0,inc:!!e&&e.kind==='income',method:e?Core.source(e):'',at:e?e.at:0,pad:!!e,said:null}}
function entry(e,cat){
  ed=draft(e,cat);
  open('<div class="top"><div class="seg"><button data-k2="pay">지출</button><button data-k2="income">수입</button>'+(e?'':'<button data-k2="wish">살까 말까</button>')+'</div><button data-x="close">닫기</button></div>'+
    '<input id="memo" maxlength="120" autocomplete="off" enterkeyhint="done" aria-label="내용" placeholder="'+(e?(e.merchant?esc(e.merchant)+' — 메모':'메모'):'점심 9500원 토스')+'" value="'+esc(e?e.memo:'')+'"><p class="seen n" id="seen"></p>'+
    '<p class="amt n" id="amt"></p>'+
    '<div class="plusrow n">'+[1000,5000,10000].map(function(v){return '<button data-add="'+v+'">+'+won(v).slice(0,-1)+'</button>'}).join('')+'</div>'+
    '<div class="pad">'+['1','2','3','4','5','6','7','8','9','00','0','←'].map(function(k){return '<button data-k="'+k+'"'+(k==='←'?' aria-label="지우기"':'')+'>'+k+'</button>'}).join('')+'</div>'+
    '<div class="opts">'+Core.PICKS.map(function(m){return '<button data-m2="'+m+'">'+m+'</button>'}).join('')+'<input type="date" id="date" aria-label="날짜" max="'+Core.ymd(Date.now())+'" value="'+Core.ymd(ed.at||Date.now())+'"></div>'+
    '<div class="chips cats" id="cats"></div>'+
    (e?'<div class="two"><button class="del" data-x="del">삭제</button><button data-x="save">저장</button></div>':'<button class="full" id="reg" data-x="save">등록</button>'));
  draw();
}
function draw(){
  if(!$('amt'))return;
  $('amt').textContent=(ed.neg&&ed.v?'-':'')+won(ed.v);$('amt').className='amt n'+(ed.v?'':' zero');
  [].forEach.call($('sheet').querySelectorAll('[data-k2]'),function(b){b.classList.toggle('sel',b.dataset.k2===(ed.wish?'wish':ed.inc?'income':'pay'))});
  $('sheet').querySelector('.opts').style.display=ed.wish?'none':'';if(!ed.e)$('memo').placeholder=ed.wish?'운동화 59000원':ed.inc?'용돈 10만원':'점심 9500원 토스';
  [].forEach.call($('sheet').querySelectorAll('[data-m2]'),function(b){b.classList.toggle('sel',b.dataset.m2===ed.method)});
  $('cats').innerHTML=ed.wish?'<p class="hint sm">적어 두면 24시간 뒤에 다시 물어봐요. 지출에는 넣지 않아요.</p>':ed.inc?'':catBtns(ed.cat);
  if($('reg')){var can=ed.v&&(ed.wish||ed.inc||ed.cat||(ed.said&&ed.said.length>1));$('reg').classList.toggle('wait',!can);$('reg').textContent=ed.wish?'하루 고민하기':ed.v?won(ed.v)+' 등록':'등록'}
  var s=ed.said;
  $('seen').textContent=!s||ed.wish?'':s.length>1?s.length+'건 · 합계 '+won(s.reduce(function(n,x){return n+x.amount},0))+' — 등록을 누르면 모두 저장':[s[0].memo,s[0].cat||'분류를 골라 주세요',s[0].method,Core.ymd(s[0].at)!==Core.ymd(Date.now())?md(s[0].at):''].filter(Boolean).join(' · ')+(s[0].cat?'':'');
}
// 적는 동안 금액·분류·결제수단·날짜를 읽습니다. 숫자판으로 금액을 넣었으면 글은 메모로만 씁니다.
function typed(){
  if(!ed||!$('amt'))return;
  if(ed.pad)return;
  var s=Core.say($('memo').value,Date.now(),S.rules).filter(function(x){return x.amount>0});
  ed.said=s.length?s:null;
  var one=s.length===1?s[0]:null;
  ed.v=s.reduce(function(n,x){return n+x.amount},0);
  if(!ed.picked)ed.cat=one&&one.cat!==Core.INCOME?one.cat:null;
  ed.inc=!ed.wish&&(!!one&&one.kind==='income'||!!ed.forceInc);
  if(one){if(one.method)ed.method=one.method;$('date').value=Core.ymd(one.at)}
  draw();
}
$('sheet').addEventListener('input',function(ev){if(ev.target.id==='memo')typed()});
$('sheet').addEventListener('focusin',function(ev){if(ev.target.id==='memo'&&$('amt'))$('sheet').classList.add('typing')});
$('sheet').addEventListener('focusout',function(ev){if(ev.target.id==='memo')setTimeout(function(){if(document.activeElement!==$('memo'))$('sheet').classList.remove('typing')},150)});
$('sheet').addEventListener('keydown',function(ev){if(ev.key!=='Enter'||ev.isComposing||ev.target.id!=='memo'||!ed)return;ev.preventDefault();if(!$('amt')||ed.said||ed.e)save();else ev.target.blur()});
// 기타: 어디에 썼는지 직접 적기. 전에 적은 말은 버튼으로 다시 고를 수 있습니다.
function other(memo){
  var seen={},old=sorted().filter(function(e){return e.cat==='기타'&&e.memo&&e.kind==='pay'&&e.amount>0}).map(function(e){return e.memo}).filter(function(m){return seen[m]?false:(seen[m]=true)}).slice(0,6);
  open(head('기타 '+won(ed.v))+'<label for="memo">어디에 썼어요?</label><input id="memo" maxlength="40" enterkeyhint="done" autocomplete="off" placeholder="예: 친구 생일 선물" value="'+esc(memo||'')+'">'+
    (old.length?'<div class="chips">'+old.map(function(m){return '<button data-old="'+esc(m)+'">'+esc(m)+'</button>'}).join('')+'</div>':'')+'<button class="full" data-x="save">저장</button>');
  $('memo').focus();
}
function save(){
  var n=Date.now(),text=Core.scrub($('memo').value).trim().slice(0,40),made=function(x,i){return {id:Core.newId(n+i),at:x.at,updatedAt:n,kind:x.kind,amount:x.amount,merchant:'',card:'',memo:x.memo,method:x.method,cat:x.cat,status:'ok',auto:false}};
  if(ed.wish){
    if(!ed.v)return toast('가격을 입력해 주세요');
    var list=ed.said?ed.said.map(function(x){return [x.memo,x.amount]}):[[text,ed.v]];
    if(list.some(function(x){return !x[0]}))return toast('뭘 사고 싶은지 적어 주세요');
    send(list.map(function(x,i){return {type:'wish',rec:Core.newWish(x[0],x[1],n+i)}}));toast('적어 뒀어요. 내일 이 시간에 물어볼게요');return close();
  }
  if(ed.said&&ed.said.length>1){
    var miss=0,ops=ed.said.map(function(x,i){if(!x.cat)miss++;return {type:'put',rec:made(Object.assign({},x,{cat:x.cat||'기타'}),i)}});
    send(ops);toast(ops.length+'건 저장했어요'+(miss?' · '+miss+'건은 기타로 넣었어요':''));return close();
  }
  if(!ed.v)return toast('금액을 먼저 입력해 주세요');
  if(!ed.inc&&(!ed.cat||ed.cat===Core.INCOME))return toast('분류를 골라 주세요');
  // 기타인데 내용이 없으면 어디에 썼는지 한 번 묻기
  if(!ed.e&&$('amt')&&!ed.inc&&ed.cat==='기타'&&!(ed.said?ed.said[0].memo:text)){ed.day=$('date').value;ed.said=null;return other('')}
  var day=$('date')?$('date').value:ed.day,at=ed.e?ed.e.at:n;
  if(day&&day!==Core.ymd(at)){var q=day.split('-'),b=new Date(at);at=+new Date(+q[0],q[1]-1,+q[2],b.getHours(),b.getMinutes())}
  // 금액을 글에서 읽었으면 남은 말만 메모로
  var memo=ed.said&&$('amt')?ed.said[0].memo:text,cat=ed.inc?Core.INCOME:ed.cat;
  var ch={at:at,amount:ed.neg&&!ed.inc?-ed.v:ed.v,memo:memo,method:ed.method,cat:cat,kind:ed.inc?'income':ed.e&&ed.e.kind!=='income'?ed.e.kind:'pay',status:'ok'};
  var rec=ed.e?touch(S.entries[ed.e.id]||ed.e,ch):Object.assign(made({at:at,kind:ch.kind,amount:0,memo:'',method:'',cat:cat},0),ch);
  send([{type:'put',rec:rec}].concat(ed.inc||(ed.e&&ed.e.cat===cat&&ed.e.status==='ok')?[]:learn(rec,cat)));
  toast((cat==='기타'&&memo||cat)+' '+won(ed.v)+' 저장했어요');close();
}
$('sheet').addEventListener('click',function(ev){
  var b=ev.target.closest('button');if(!b)return;var d=b.dataset;
  if(d.add){
    // 글로 적은 내용이 있으면 그 금액에 더하고 말은 메모로 남기기
    if(ed.said){if(ed.said.length>1)return toast('여러 건일 때는 글에서 금액을 고쳐 주세요');$('memo').value=ed.said[0].memo;ed.said=null}
    ed.pad=true;ed.v=Math.min(99999999,ed.v+Number(d.add));draw();
  }else if(d.k){
    var s=ed.said?'0':String(ed.v);
    if(ed.said){$('memo').value=ed.said.length===1?ed.said[0].memo:'';ed.said=null}
    ed.pad=true;s=d.k==='←'?s.slice(0,-1):s+d.k;ed.v=Math.min(99999999,parseInt(s||'0',10));draw();
  }else if(d.k2){ed.wish=d.k2==='wish';ed.inc=ed.forceInc=d.k2==='income';draw()}
  else if(d.m2){ed.method=ed.method===d.m2?'':d.m2;draw()}
  else if(d.cat){
    if(ed.fix){ed.cat=d.cat;[].forEach.call($('cats').children,function(c){c.classList.toggle('sel',c===b)});return}
    ed.cat=d.cat;ed.picked=true;
    if(ed.said&&ed.said.length>1)return toast('여러 건은 등록을 누르면 알아서 나눠 저장해요');
    draw();
  }else if(d.old){$('memo').value=d.old;save()}
  else if(d.wdo){
    var wid=$('sheet').dataset.w,w=S.wishes[wid];close();
    if(d.wdo==='del'){send([{type:'wish',rec:touch(w,{deleted:true})}]);toast('지웠어요',function(){send([{type:'wish',rec:touch(w,{})}])})}else decide(wid,d.wdo);
  }
  else if(d.fix)fixEdit(S.fixed[d.fix]);
  else if(d.x)sheetX[d.x]();
});
// ── 살까 말까 ──
function decide(id,act){
  var w=S.wishes[id],r=Core.act(S,{act:act,id:id},Date.now());if(!r)return;send(r.ops);
  toast(r.msg,r.ops.length?function(){send([{type:'wish',rec:touch(w,{})}])}:null);
}
function wishSheet(w){
  if(!w)return;
  open(head(esc(w.name))+'<p class="total n">'+won(w.amount)+'</p><p class="hint">'+md(w.due)+' '+hm(w.due)+'에 다시 물어볼게요.</p><div class="two"><button data-wdo="wskip">안 살래요</button><button data-wdo="wbuy" style="background:var(--soft);color:var(--ink)">살래요</button></div><button class="link" data-wdo="del">목록에서 지우기</button>');
  $('sheet').dataset.w=w.id;
}
// ── 상세·설정 창 ──
function detail(c){
  var p=Core.period(Date.now(),S.settings.startDay,ui.off),g=Core.detail(S,p,c);
  open(head(esc(c)+' 상세')+'<p class="hint sm" style="margin:0 0 8px">'+monthName(p)+'</p><div class="n">'+(g.length?g.map(groupRow).join(''):'<p class="empty">이 기간에는 지출이 없어요.</p>')+'</div>'+(Core.CATS.indexOf(c)>=0?'<button class="full" data-x="seeList">내역에서 보기</button>':''));
  $('sheet').dataset.c=c;
}
function money(id){return parseInt($(id).value.replace(/\D/g,'')||'0',10)}
function setSave(ch){send([{type:'settings',value:Object.assign({},S.settings,ch,{updatedAt:Date.now()})}]);toast('저장했어요');close()}
function fixEdit(f){
  ed={fix:f||true,cat:f&&f.cat||'구독'};
  open(head(f?'고정비 수정':'고정비 추가','fixed')+'<label>이름<input id="fname" maxlength="30" autocomplete="off" placeholder="예: 넷플릭스" value="'+esc(f?f.name:'')+'"></label><label>금액 (원)<input id="famt" inputmode="numeric" value="'+(f?f.amount:'')+'"></label><label>매달 나가는 날 (1~31일)<input id="fday" inputmode="numeric" value="'+(f?f.day:'')+'"></label><div class="chips" id="cats">'+catBtns(ed.cat)+'</div><div class="two">'+(f?'<button class="del" data-x="fixDel">삭제</button>':'')+'<button data-x="fixSave">저장</button></div>');
}
var sheetX={
  close:close,save:save,
  del:function(){del(ed.e);close()},
  seeList:function(){var c=$('sheet').dataset.c,o=ui.off;close();ui.tab='list';ui.off=o;ui.cat=c;render();window.scrollTo(0,0)},
  budget:function(){open(head('월 총예산')+'<label>한 달 예산 (원)<input id="bud" inputmode="numeric" value="'+S.settings.budget+'"></label><label>시작일 (1~28일)<input id="sday" inputmode="numeric" value="'+S.settings.startDay+'"></label><button class="full" data-x="budSave">저장</button>')},
  budSave:function(){var b=money('bud'),d=money('sday');if(!b)return toast('한 달 예산을 입력해 주세요');if(d<1||d>28)return toast('시작일은 1~28 사이로 적어 주세요');setSave({budget:b,startDay:d})},
  cats:function(){var cb=S.settings.catBudgets||{};open(head('카테고리별 예산')+'<p class="hint sm">비워 두면 예산을 정하지 않아요. 80%와 100%에서 홈에 표시돼요.</p>'+Core.CATS.map(function(c,i){return '<label>'+c+'<input id="cb'+i+'" inputmode="numeric" placeholder="정하지 않음" value="'+(cb[c]||'')+'"></label>'}).join('')+'<button class="full" data-x="catSave">저장</button>')},
  catSave:function(){var cb={},t=0;Core.CATS.forEach(function(c,i){var v=money('cb'+i);if(v){cb[c]=v;t+=v}});setSave({catBudgets:cb});if(t>S.settings.budget)toast('저장했어요. 합계가 월 총예산보다 '+won(t-S.settings.budget)+' 많아요')},
  fixed:function(){ed=null;var fx=Object.values(S.fixed).filter(function(f){return !f.deleted}).sort(function(a,b){return a.day-b.day});
    open(head('고정비·구독')+'<p class="hint sm">월 예산에서 나가는 것만 넣으세요. 이번 주 쓸 수 있는 돈에서 미리 빼 둬요.</p><div class="n">'+fx.map(function(f){return '<button class="item" data-fix="'+f.id+'"><span><div>'+esc(f.name)+'</div><em>매달 '+f.day+'일 · '+f.cat+'</em></span><strong>'+won(f.amount)+'</strong></button>'}).join('')+'</div><button class="full" data-x="fixAdd">고정비 추가</button>')},
  fixAdd:function(){fixEdit(null)},
  fixSave:function(){var f=ed.fix===true?null:ed.fix,nm=Core.scrub($('fname').value).trim(),a=money('famt'),d=money('fday'),n=Date.now();if(!nm)return toast('이름을 적어 주세요');if(!a)return toast('금액을 입력해 주세요');if(d<1||d>31)return toast('날짜는 1~31 사이로 적어 주세요');send([{type:'fixed',rec:Object.assign({},f||{id:Core.newId(n)},{name:nm,amount:a,day:d,cat:ed.cat,updatedAt:n})}]);toast('저장했어요');sheetX.fixed()},
  fixDel:function(){send([{type:'fixed',rec:touch(ed.fix,{deleted:true})}]);toast('지웠어요');sheetX.fixed()},
  csv:function(){ask('export',{fmt:'csv'})},
  json:function(){ask('export',{fmt:'json'})},
  log:function(){open(head('받은 알림 기록')+(S.log.length?S.log.slice(0,40).map(function(l){return '<div class="log"><b>'+esc(l.result)+'</b><span>'+md(l.at)+' '+hm(l.at)+'<br>'+esc(l.text)+'</span></div>'}).join(''):'<p class="empty">아직 받은 알림이 없어요. 단축어를 연결하면 여기에 쌓여요.</p>'))},
  update:function(){toast('확인하고 있어요');ask('update')},
  doImport:function(){var r=ed&&ed.imp;if(!r)return;close();send(r.ops);toast(r.added+'건 가져왔어요')}
};
document.addEventListener('change',function(ev){
  if(ev.target.id!=='file'||!ev.target.files[0])return;
  var f=ev.target.files[0],rd=new FileReader();ev.target.value='';
  if(f.size>2e7)return toast('파일이 너무 커요');
  rd.onload=function(){
    var r;try{r=Core.importText(S,rd.result,Date.now())}catch(e){return toast(e instanceof SyntaxError?'파일을 읽지 못했어요. 깨진 JSON이에요':e.message)}
    open(head('가져오기')+'<div class="total n">'+r.added+'건</div><p class="hint">새로 추가해요. 지금 있는 기록은 지우지 않아요.</p><p class="hint sm n">이미 있어서 건너뜀 '+r.same+'건 · 읽지 못함 '+r.bad+'건'+(r.settings?' · 예산 설정도 가져와요':'')+'</p>'+(r.ops.length?'<button class="full" data-x="doImport">가져오기</button>':''));
    ed={imp:r};
  };
  rd.onerror=function(){toast('파일을 읽지 못했어요')};
  rd.readAsText(f);
});
// 키보드가 올라오면 입력 창도 그 위로
if(window.visualViewport){var fit=function(){var v=window.visualViewport;$('veil').style.height=v.height+'px';$('veil').style.top=v.offsetTop+'px'};visualViewport.addEventListener('resize',fit);visualViewport.addEventListener('scroll',fit)}
render();window.__ready=1;
requestAnimationFrame(function(){requestAnimationFrame(function(){window.__painted=1})});
</script></body></html>`;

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
